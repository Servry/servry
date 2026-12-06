// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF621 event subscriptions (`/hub`) and notifications, following the TM Forum hub/listener pattern
// (TMF630 design guidelines; TMF688 event format: eventId, eventTime, eventType, event.troubleTicket).
//
// - A subscription is a record in `tmf_hub`, created by the signed-in user through RecordService; that user is the
//   subscriber. The callback URL is checked on create (https only, no private or loopback addresses unless
//   explicitly allowed) and again, after DNS resolution, on every delivery (against DNS rebinding).
// - Changes to cases enqueue notifications in `tmf_hub_delivery` inside the same database transaction as the
//   change (hooks), like the CloudEvents outbox: nothing is sent for a change that was rolled back.
// - The HubDispatcher delivers them with retries and backoff. At delivery time it checks, as the subscriber,
//   whether the ticket may be read now, and sends only the fields the subscriber may see.

import { randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { HookContext, Platform, Row, ServryModule, Subject, TableDef, TableHooks } from '@servry/core';
import { Lease, NotFoundError, SYSTEM_SUBJECT, ValidationError, backoffMs, log, sendJson } from '@servry/core';
import { bodyObject, tmfRoute, type TmfContext } from './base.ts';
import { TMF621_BASE, toTicket } from './tmf621.ts';

export const HUB_PATH = `${TMF621_BASE}/hub`;

/** Event types of TMF621 v5 that Servry sends. */
export const TT_EVENTS = [
  'TroubleTicketCreateEvent',
  'TroubleTicketAttributeValueChangeEvent',
  'TroubleTicketStatusChangeEvent',
  'TroubleTicketDeleteEvent',
] as const;
export type TroubleTicketEventType = (typeof TT_EVENTS)[number];

// ---------------------------------------------------------------------------------------------------------
// Callback security

export interface HubSecurity {
  /**
   * Allow http:// callbacks to this machine only (loopback addresses), for local development (SERVRY_DEV=1).
   * Never allows http to any other address, whatever else is set.
   */
  allowHttp: boolean;
  /** Allow private, loopback and link-local addresses. Only when set explicitly (SERVRY_TMF_HUB_ALLOW_PRIVATE=1). */
  allowPrivate: boolean;
}

export function hubSecurityFromEnv(env: Record<string, string | undefined> = process.env): HubSecurity {
  return { allowHttp: env.SERVRY_DEV === '1', allowPrivate: env.SERVRY_TMF_HUB_ALLOW_PRIVATE === '1' };
}

/** Addresses a callback may not reach unless allowPrivate is set (SSRF protection). */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['2001:db8::', 32],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6');
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return BLOCKED.check(address, 'ipv4');
  if (family === 6) {
    // IPv4-mapped IPv6 (::ffff:10.0.0.1) is checked as IPv4.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return BLOCKED.check(mapped[1], 'ipv4');
    return BLOCKED.check(address, 'ipv6');
  }
  return true;
}

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

export function isLoopbackAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return LOOPBACK.check(address, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    return mapped ? LOOPBACK.check(mapped[1], 'ipv4') : LOOPBACK.check(address, 'ipv6');
  }
  return false;
}

/** Whether a callback may reach this address: http only to loopback in development, https outside blocked ranges. */
function addressAllowed(address: string, sec: HubSecurity, http: boolean): boolean {
  if (http) return sec.allowHttp && isLoopbackAddress(address);
  return sec.allowPrivate || !isBlockedAddress(address);
}

const lookupAll = (host: string): Promise<string[]> =>
  new Promise((ok, fail) => dnsLookup(host, { all: true }, (err, list) => (err ? fail(err) : ok(list.map((a) => a.address)))));

/** Validates a callback URL. Throws a ValidationError that does not reveal what the host resolved to. */
export async function checkCallback(raw: unknown, sec: HubSecurity): Promise<string> {
  if (typeof raw !== 'string' || raw.length > 2000) throw new ValidationError(`'callback' must be a URL`);
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ValidationError(`'callback' must be a URL`);
  }
  const http = u.protocol === 'http:';
  if (u.protocol !== 'https:' && !(sec.allowHttp && http)) throw new ValidationError(`'callback' must be an https URL`);
  if (u.username || u.password) throw new ValidationError(`'callback' may not contain credentials`);
  if (u.hash) throw new ValidationError(`'callback' may not contain a fragment`);
  if (http || !sec.allowPrivate) {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    let addresses: string[];
    try {
      addresses = isIP(host) ? [host] : await lookupAll(host);
    } catch {
      throw new ValidationError(`The host of 'callback' cannot be resolved`);
    }
    if (!addresses.length || addresses.some((a) => !addressAllowed(a, sec, http))) {
      throw new ValidationError(
        http
          ? `'callback' must be an https URL; http is only allowed to this machine in development mode`
          : `'callback' may not point to a private, loopback or link-local address`,
      );
    }
  }
  return u.toString();
}

/** DNS lookup for deliveries that refuses blocked addresses, so a rebinding host cannot redirect to them. */
function guardedLookup(sec: HubSecurity, http: boolean): LookupFunction {
  return ((host: string, options: unknown, callback: (...args: unknown[]) => void) => {
    dnsLookup(host, { ...(options as object), all: true }, (err, list) => {
      if (err) return callback(err);
      const ok = list.filter((a) => addressAllowed(a.address, sec, http));
      if (!ok.length) return callback(new Error('callback resolves to a blocked address'));
      if ((options as { all?: boolean })?.all) return callback(null, ok);
      return callback(null, ok[0].address, ok[0].family);
    });
  }) as LookupFunction;
}

// ---------------------------------------------------------------------------------------------------------
// Tables and access

export const hubTables: TableDef[] = [
  {
    name: 'tmf_hub',
    label: 'TMF event subscriptions',
    display: 'callback',
    // A subscription's callback is private to the subscriber: it never goes into the shared CloudEvents stream.
    events: false,
    fields: [
      { name: 'api', type: 'string', label: 'API', required: true },
      { name: 'callback', type: 'string', label: 'Callback', required: true },
      { name: 'query', type: 'string', label: 'Query' },
    ],
  },
  {
    // Delivery queue; written by the hooks and the dispatcher (system processes) only.
    name: 'tmf_hub_delivery',
    label: 'TMF notification deliveries',
    events: false,
    fields: [
      { name: 'seq', type: 'integer', label: 'Sequence', required: true },
      { name: 'subscription', type: 'string', label: 'Subscription', required: true },
      { name: 'event_type', type: 'string', label: 'Event type', required: true },
      { name: 'record_id', type: 'string', label: 'Case', required: true },
      { name: 'snapshot', type: 'json', label: 'Case at deletion' },
      // What changed: case field names, or `note:<id>` for a new note. Delivery checks the subscriber may see it.
      { name: 'changed', type: 'json', label: 'Changed' },
      { name: 'status', type: 'string', label: 'Status', required: true },
      { name: 'attempts', type: 'integer', label: 'Attempts', default: 0 },
      { name: 'next_attempt_at', type: 'datetime', label: 'Next attempt', required: true },
      { name: 'delivered_at', type: 'datetime', label: 'Delivered at' },
      { name: 'last_error', type: 'string', label: 'Last error' },
    ],
  },
];

export const hubPolicies = [
  {
    id: 'tmf.hub.own',
    description: 'Every signed-in user may subscribe to TMF events, and sees and cancels only their own subscriptions.',
    table: 'tmf_hub',
    actions: ['read', 'delete'] as ('read' | 'delete')[],
    roles: ['staff', 'customer'],
    when: { created_by: '$user.id' },
  },
  {
    id: 'tmf.hub.create',
    description: 'Every signed-in user may create a subscription for themselves.',
    table: 'tmf_hub',
    actions: ['create'] as 'create'[],
    roles: ['staff', 'customer'],
    fields: { write: ['api', 'callback', 'query'] },
  },
];

/** Parses `query` of a subscription: only `eventType=A,B` is supported (empty: all events). */
export function parseHubQuery(raw: unknown): Set<string> | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw new ValidationError(`'query' must be a string`);
  const params = new URLSearchParams(raw.replace(/^\?/, ''));
  const types = new Set<string>();
  for (const [key, value] of params) {
    if (key !== 'eventType') throw new ValidationError(`'query' supports only eventType=...`);
    for (const t of value.split(',').map((v) => v.trim())) {
      if (!(TT_EVENTS as readonly string[]).includes(t)) throw new ValidationError(`Unknown event type in 'query'; use: ${TT_EVENTS.join(', ')}`);
      types.add(t);
    }
  }
  return types.size ? types : null;
}

let securityOverride: HubSecurity | null = null;
/** Overrides the callback security settings (for tests); null returns to the environment variables. */
export function setHubSecurity(sec: HubSecurity | null): void {
  securityOverride = sec;
}
const security = (): HubSecurity => securityOverride ?? hubSecurityFromEnv();

const subscriptionHooks: TableHooks = {
  // Also applies to subscriptions created through the REST API.
  beforeCreate: async ({ row }: HookContext) => {
    if (row.api !== 'troubleTicket') throw new ValidationError(`Unknown TMF API '${String(row.api).slice(0, 40)}'`);
    row.callback = await checkCallback(row.callback, security());
    parseHubQuery(row.query);
  },
  beforeUpdate: async () => {
    throw new ValidationError('A subscription cannot be changed; delete it and subscribe again');
  },
  afterDelete: async ({ platform: p, row }: HookContext) => {
    await p.store.run(`DELETE FROM "tmf_hub_delivery" WHERE "subscription" = ? AND "status" = 'pending'`, [String(row.id)]);
  },
};

// ---------------------------------------------------------------------------------------------------------
// Enqueue (inside the transaction of the change)

async function enqueue(p: Platform, type: TroubleTicketEventType, caseId: string, opts: { snapshot?: Row; changed?: string[] } = {}): Promise<void> {
  const { snapshot, changed } = opts;
  const subs = await p.store.all(`SELECT "id", "query" FROM "tmf_hub" WHERE "api" = ?`, ['troubleTicket']);
  if (!subs.length) return;
  const now = p.now().toISOString();
  for (const sub of subs) {
    let types: Set<string> | null;
    try {
      types = parseHubQuery(sub.query);
    } catch {
      continue;
    }
    if (types && !types.has(type)) continue;
    const seq = await p.store.nextSequence('tmf_hub_delivery');
    await p.store.run(
      `INSERT INTO "tmf_hub_delivery" ("id", "seq", "subscription", "event_type", "record_id", "snapshot", "changed", "status", "attempts", "next_attempt_at", "created_at", "updated_at", "created_by", "updated_by")
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, 'system', 'system')`,
      [randomUUID(), seq, String(sub.id), type, caseId, snapshot ? JSON.stringify(snapshot) : null, changed ? JSON.stringify(changed) : null, now, now, now],
    );
  }
}

/** Fields whose change is not an attribute change of the ticket on its own. */
const BOOKKEEPING = new Set(['status', 'updated_at', 'updated_by']);

const caseHooks: TableHooks = {
  afterCreate: async ({ platform: p, row }: HookContext) => enqueue(p, 'TroubleTicketCreateEvent', String(row.id)),
  afterUpdate: async ({ platform: p, row, prev }: HookContext) => {
    if (!prev) return;
    if (prev.status !== row.status) await enqueue(p, 'TroubleTicketStatusChangeEvent', String(row.id), { changed: ['status'] });
    const def = p.schema.get('case');
    // System-maintained fields (deadlines, response and resolution times) follow from other changes; they do not
    // count on their own, so a status change does not also send an attribute change.
    const other = def.fields
      .filter((f) => !f.system && !BOOKKEEPING.has(f.name) && JSON.stringify(prev[f.name] ?? null) !== JSON.stringify(row[f.name] ?? null))
      .map((f) => f.name);
    if (other.length) await enqueue(p, 'TroubleTicketAttributeValueChangeEvent', String(row.id), { changed: other });
  },
  afterDelete: async ({ platform: p, row }: HookContext) => enqueue(p, 'TroubleTicketDeleteEvent', String(row.id), { snapshot: row }),
};

const noteHooks: TableHooks = {
  // A new note changes the ticket's `note` attribute.
  afterCreate: async ({ platform: p, row }: HookContext) => enqueue(p, 'TroubleTicketAttributeValueChangeEvent', String(row.case), { changed: [`note:${String(row.id)}`] }),
};

export const hubHooks: Record<string, TableHooks> = { tmf_hub: subscriptionHooks, case: caseHooks, case_note: noteHooks };

// ---------------------------------------------------------------------------------------------------------
// Routes: POST /hub, GET /hub/{id}, DELETE /hub/{id}

function toHub(row: Row): Record<string, unknown> {
  const h: Record<string, unknown> = { id: String(row.id), href: `${HUB_PATH}/${encodeURIComponent(String(row.id))}`, callback: row.callback };
  if (row.query) h.query = row.query;
  h['@type'] = 'Hub';
  return h;
}

export function hubRoutes() {
  return [
    tmfRoute('POST', HUB_PATH, async (ctx: TmfContext) => {
      const body = bodyObject(ctx.body);
      for (const key of Object.keys(body)) {
        if (!['callback', 'query', '@type', '@baseType', '@schemaLocation'].includes(key)) {
          throw new ValidationError(`'${key.slice(0, 64)}' is not supported by the hub`);
        }
      }
      if (typeof body.callback !== 'string') throw new ValidationError('Required to create a Hub: callback', { fields: ['callback'] });
      const row = await ctx.platform.records.create(ctx.subject, 'tmf_hub', {
        api: 'troubleTicket',
        callback: body.callback,
        query: body.query ?? null,
      });
      const hub = toHub(row);
      sendJson(ctx.res, 201, hub, { location: String(hub.href) });
    }),
    tmfRoute('GET', `${HUB_PATH}/:id`, async (ctx: TmfContext) => {
      const row = await ctx.platform.records.get(ctx.subject, 'tmf_hub', ctx.params.id);
      if (row.api !== 'troubleTicket') throw new NotFoundError();
      return toHub(row);
    }),
    tmfRoute('DELETE', `${HUB_PATH}/:id`, async (ctx: TmfContext) => {
      const row = await ctx.platform.records.get(ctx.subject, 'tmf_hub', ctx.params.id);
      if (row.api !== 'troubleTicket') throw new NotFoundError();
      await ctx.platform.records.delete(ctx.subject, 'tmf_hub', String(row.id));
      sendJson(ctx.res, 204, undefined);
    }),
  ];
}

export const hubModulePart: Pick<ServryModule, 'tables' | 'policies' | 'hooks' | 'routes'> = {
  tables: hubTables,
  policies: hubPolicies,
  hooks: hubHooks,
  routes: hubRoutes(),
};

// ---------------------------------------------------------------------------------------------------------
// Delivery

/** Attributes of a deleted ticket: everything except what needs the (deleted) case's notes and timeline. */
const DELETED_FIELDS = new Set([
  'name',
  'description',
  'priority',
  'ticketType',
  'status',
  'channel',
  'creationDate',
  'lastUpdate',
  'expectedResolutionDate',
  'resolutionDate',
  'relatedParty',
]);

export interface HubDispatcherOptions {
  intervalMs?: number;
  /** After this many failed attempts a notification is given up (status 'dead'). */
  maxAttempts?: number;
  timeoutMs?: number;
  security?: HubSecurity;
  batchSize?: number;
  /** Delivered and skipped notifications are removed after this many days. */
  retentionDays?: number;
  /** With several Servry processes, only the holder of the 'tmf.hub' lease delivers; its duration (default 30 s). */
  leaseMs?: number;
  /** Id of this process for the lease; default processId(). */
  owner?: string;
}

export interface HubFlushResult {
  delivered: number;
  failed: number;
  dead: number;
  /** Not sent: the subscriber may not read the ticket, the subscriber is inactive, or the subscription is gone. */
  skipped: number;
}

/** lowerCamelCase listener path of an event type, for example listener/troubleTicketCreateEvent. */
export const listenerPath = (type: string): string => `listener/${type.charAt(0).toLowerCase()}${type.slice(1)}`;

export class HubDispatcher {
  /** Service name in logs (see ModuleService). */
  readonly name = 'tmf-hub';
  private p: Platform;
  private opts: HubDispatcherOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<HubFlushResult> | null = null;
  readonly lease: Lease;

  constructor(p: Platform, opts: HubDispatcherOptions = {}) {
    this.p = p;
    this.opts = opts;
    this.lease = new Lease(p.store, 'tmf.hub', { durationMs: opts.leaseMs, owner: opts.owner, now: () => p.now() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => void this.flush().catch((err) => log.error('Delivering TMF notifications failed', { error: err })),
      this.opts.intervalMs ?? 2000,
    );
    this.timer.unref();
  }

  /** Stops delivering and gives up the lease, so another process takes over at once. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
    await this.lease.release().catch((err: unknown) => log.warn('Releasing the TMF hub lease failed', { error: err }));
  }

  /** Delivers every notification that is due, when this process holds the lease. Concurrent calls wait for the same round. */
  flush(): Promise<HubFlushResult> {
    if (!this.running) this.running = this.deliver().finally(() => (this.running = null));
    return this.running;
  }

  private async deliver(): Promise<HubFlushResult> {
    const result: HubFlushResult = { delivered: 0, failed: 0, dead: 0, skipped: 0 };
    // One process at a time delivers, so notifications per subscription stay in order.
    if (!(await this.lease.acquire())) return result;
    const store = this.p.store;
    const now = this.p.now();
    const stamp = now.toISOString();
    // Subscriptions with a notification waiting for a retry are left out of the batch, so their backlog cannot
    // fill it and hold up other subscriptions.
    const rows = await store.all(
      `SELECT "id", "seq", "subscription", "event_type", "record_id", "snapshot", "changed", "attempts", "next_attempt_at", "created_at"
       FROM "tmf_hub_delivery" WHERE "status" = 'pending' AND "subscription" NOT IN (
         SELECT "subscription" FROM "tmf_hub_delivery" WHERE "status" = 'pending' AND "next_attempt_at" > ?
       ) ORDER BY "seq" LIMIT ?`,
      [stamp, Math.max(1, Math.min(this.opts.batchSize ?? 200, 1000))],
    );
    // Per subscription in order: once one notification fails, later ones for that subscription wait too.
    const blocked = new Set<string>();
    let renewed = Date.now();
    for (const r of rows) {
      const sub = String(r.subscription);
      if (blocked.has(sub)) continue;
      // A long round renews the lease on the way; when it was lost, the rest is left to the new holder.
      if (Date.now() - renewed > this.lease.durationMs / 3) {
        if (!(await this.lease.acquire())) break;
        renewed = Date.now();
      }
      const outcome = await this.deliverOne(r);
      if (outcome === 'skipped') {
        await store.run(`UPDATE "tmf_hub_delivery" SET "status" = 'skipped', "updated_at" = ? WHERE "id" = ?`, [stamp, String(r.id)]);
        result.skipped++;
      } else if (outcome === 'delivered') {
        await store.run(`UPDATE "tmf_hub_delivery" SET "status" = 'delivered', "delivered_at" = ?, "updated_at" = ?, "last_error" = NULL WHERE "id" = ?`, [
          stamp,
          stamp,
          String(r.id),
        ]);
        result.delivered++;
      } else {
        const attempts = Number(r.attempts ?? 0) + 1;
        const error = outcome.error.slice(0, 300);
        if (attempts >= (this.opts.maxAttempts ?? 20)) {
          await store.run(`UPDATE "tmf_hub_delivery" SET "status" = 'dead', "attempts" = ?, "last_error" = ?, "updated_at" = ? WHERE "id" = ?`, [
            attempts,
            error,
            stamp,
            String(r.id),
          ]);
          log.warn(`TMF notification ${String(r.id)} given up after ${attempts} attempts`);
          result.dead++;
        } else {
          await store.run(
            `UPDATE "tmf_hub_delivery" SET "attempts" = ?, "next_attempt_at" = ?, "last_error" = ?, "updated_at" = ? WHERE "id" = ?`,
            [attempts, new Date(now.getTime() + backoffMs(attempts)).toISOString(), error, stamp, String(r.id)],
          );
          result.failed++;
        }
        blocked.add(sub);
      }
    }
    await this.cleanup(now);
    return result;
  }

  private lastCleanup = 0;

  /** Removes delivered and skipped notifications after the retention period (default 7 days), once an hour. */
  private async cleanup(now: Date): Promise<void> {
    if (now.getTime() - this.lastCleanup < 3_600_000) return;
    this.lastCleanup = now.getTime();
    const before = new Date(now.getTime() - (this.opts.retentionDays ?? 7) * 86_400_000).toISOString();
    await this.p.store.run(`DELETE FROM "tmf_hub_delivery" WHERE "status" IN ('delivered', 'skipped') AND "updated_at" < ?`, [before]);
  }

  private async deliverOne(r: Row): Promise<'delivered' | 'skipped' | { error: string }> {
    const p = this.p;
    const sub = await p.records.load('tmf_hub', String(r.subscription));
    if (!sub) return 'skipped';
    const subject = await p.subjectFor(String(sub.created_by));
    if (!subject) return 'skipped';
    const type = String(r.event_type);
    let ticket: Record<string, unknown>;
    if (type === 'TroubleTicketDeleteEvent') {
      let snapshot: Row;
      try {
        snapshot = typeof r.snapshot === 'string' ? JSON.parse(r.snapshot) : (r.snapshot as Row);
      } catch {
        return 'skipped';
      }
      if (!snapshot || !(await p.access.canRow(subject, 'case', 'read', snapshot))) return 'skipped';
      ticket = await toTicket(p, subject, await p.records.present(subject, 'case', snapshot), DELETED_FIELDS);
    } else {
      // The ticket as it is now, as the subscriber may see it now.
      const row = await p.records.load('case', String(r.record_id));
      if (!row || !(await p.access.canRow(subject, 'case', 'read', row))) return 'skipped';
      // Only announce a change the subscriber may see: a change to fields or notes hidden from them sends nothing.
      if (type !== 'TroubleTicketCreateEvent' && !(await this.changeVisible(subject, row, r.changed))) return 'skipped';
      ticket = await toTicket(p, subject, await p.records.present(subject, 'case', row), null);
    }
    const event = {
      eventId: String(r.id),
      eventTime: String(r.created_at),
      eventType: type,
      timeOccurred: String(r.created_at),
      domain: 'troubleTicket',
      event: { troubleTicket: ticket },
      '@type': type,
    };
    const base = String(sub.callback).replace(/\/+$/, '');
    return this.post(`${base}/${listenerPath(type)}`, event);
  }

  /**
   * True only when the subscriber may see at least one of the recorded changes. Missing, malformed or empty change
   * information means visibility cannot be established, so the update is not announced. Creation is checked as a
   * whole ticket by the caller.
   */
  private async changeVisible(subject: Subject, row: Row, raw: unknown): Promise<boolean> {
    let changed: unknown;
    try {
      changed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return false;
    }
    if (!Array.isArray(changed) || !changed.length) return false;
    const fields = await this.p.access.readableFields(subject, 'case', row);
    for (const c of changed) {
      if (typeof c !== 'string') continue;
      if (c.startsWith('note:')) {
        const note = await this.p.records.load('case_note', c.slice(5));
        if (
          note &&
          (await this.p.access.canRow(subject, 'case_note', 'read', note)) &&
          (await this.p.access.readableFields(subject, 'case_note', note)).has('body')
        ) {
          return true;
        }
      } else if (fields.has(c)) {
        return true;
      }
    }
    return false;
  }

  /** POSTs one notification. No redirects; the address is checked after DNS resolution. */
  private post(url: string, body: unknown): Promise<'delivered' | { error: string }> {
    const sec = this.opts.security ?? security();
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return Promise.resolve({ error: 'invalid callback' });
    }
    const http = u.protocol === 'http:';
    if (u.protocol !== 'https:' && !(sec.allowHttp && http)) return Promise.resolve({ error: 'callback must be https' });
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !addressAllowed(host, sec, http)) return Promise.resolve({ error: 'callback address is blocked' });
    const payload = Buffer.from(JSON.stringify(body));
    const send = u.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((done) => {
      const req = send(
        u,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
          lookup: guardedLookup(sec, http),
          timeout: this.opts.timeoutMs ?? 10_000,
        },
        (res) => {
          res.resume();
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            done(status >= 200 && status < 300 ? 'delivered' : { error: `HTTP ${status}` });
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (err) => done({ error: err.message }));
      req.end(payload);
    });
  }
}
