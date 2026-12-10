// SPDX-License-Identifier: AGPL-3.0-or-later
// Events as CloudEvents 1.0 (a CNCF standard) through a transactional outbox.
//
// Every change to a record writes an event to "_outbox" in the same database transaction.
// A separate dispatcher delivers it to one receiver: an HTTP endpoint (Knative Eventing, Argo Events,
// Dapr, your own service) or Kafka through the Strimzi Kafka Bridge. This way no event is lost when
// the receiver is briefly unreachable, and no event is ever sent for a change that was
// rolled back. Fanning out to several receivers is the broker's job, not Servry's.
//
// Tracing: every event gets the CloudEvents Distributed Tracing extension (traceparent/tracestate) of the
// request that caused it. The delivery itself is a PRODUCER span with links to those traces.

import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage } from 'node:http';
import type { Platform } from './platform.ts';
import type { Row } from './schema.ts';
import type { MetricFamily } from './metrics.ts';
import { ValidationError } from './errors.ts';
import { parseTraceparent, tracedFetch, tracer, type SpanLink } from './otel/trace.ts';
import { log } from './otel/log.ts';
import { Lease } from './lease.ts';

export interface CloudEvent {
  specversion: '1.0';
  id: string;
  source: string;
  type: string;
  subject?: string;
  time?: string;
  datacontenttype?: string;
  data?: unknown;
  [extension: string]: unknown;
}

/** Prefix of all event types, in reverse-domain notation as CloudEvents recommends. */
export const EVENT_TYPE_PREFIX = 'io.servry';

export interface EventsOptions {
  /** Record events in the outbox. Only turn this on when there is also a receiver. */
  enabled?: boolean;
  /** CloudEvents 'source' attribute of this installation, e.g. 'urn:servry:production'. */
  source?: string;
}

export interface OutboxStats {
  pending: number;
  dead: number;
  delivered: number;
  oldestPendingAt: string | null;
}

const TYPE = /^[a-z0-9][a-z0-9._-]*$/;

export class EventBus {
  readonly enabled: boolean;
  readonly source: string;
  private p: Platform;
  /** Set inside withoutEvents(); follows the async call chain, so it never leaks to concurrent requests. */
  private suppressed = new AsyncLocalStorage<boolean>();

  constructor(p: Platform, opts: EventsOptions = {}) {
    this.p = p;
    this.enabled = !!opts.enabled;
    this.source = opts.source ?? 'urn:servry:default';
  }

  /** Runs fn without recording events (e.g. when loading sample data). */
  withoutEvents<T>(fn: () => T): T {
    return this.suppressed.run(true, fn);
  }

  private get muted(): boolean {
    return this.suppressed.getStore() === true;
  }

  /**
   * Records an event in the outbox. Call this inside the transaction of the change (e.g. in a
   * hook), so the event is only sent if the change is actually stored.
   */
  async emit(e: { type: string; subject?: string; data?: unknown; time?: string }): Promise<string | null> {
    if (!this.enabled || this.muted) return null;
    if (!TYPE.test(e.type)) throw new Error(`Invalid event type '${e.type}'`);
    const now = this.p.now().toISOString();
    const event: CloudEvent = {
      specversion: '1.0',
      id: randomUUID(),
      source: this.source,
      type: e.type,
      ...(e.subject ? { subject: e.subject } : {}),
      time: e.time ?? now,
      datacontenttype: 'application/json',
      data: e.data ?? {},
      // CloudEvents Distributed Tracing extension: the trace in which this event originated.
      ...(tracer.current() ?? {}),
    };
    await this.p.store.run(
      `INSERT INTO "_outbox" ("event_id", "type", "subject", "payload", "created_at", "next_attempt_at") VALUES (?, ?, ?, ?, ?, ?)`,
      [event.id, event.type, event.subject ?? null, JSON.stringify(event), now, now],
    );
    return event.id;
  }

  /** Standard event when a record is created, updated or deleted. Secret fields are never included. */
  async recordChanged(
    table: string,
    action: 'created' | 'updated' | 'deleted',
    row: Row,
    actor: string,
    changes?: Record<string, { from: unknown; to: unknown }>,
    actorType?: 'person' | 'agent',
  ): Promise<void> {
    if (!this.enabled || this.muted) return;
    const def = this.p.schema.get(table);
    if (def.events === false) return;
    const record: Row = {};
    for (const f of def.fields) if (!f.secret) record[f.name] = row[f.name] ?? null;
    await this.emit({
      type: `${EVENT_TYPE_PREFIX}.${table}.${action}`,
      subject: `${table}/${row.id}`,
      // actor_type (T30) is an addition: 'agent' for an AI agent's user, 'person' for a person, absent for system processes.
      data: { table, id: row.id, actor, ...(actorType ? { actor_type: actorType } : {}), record, ...(changes ? { changes } : {}) },
    });
  }

  async stats(): Promise<OutboxStats> {
    const counts = await this.p.store.all(`SELECT "status", COUNT(*) AS n FROM "_outbox" GROUP BY "status"`);
    const n = (s: string) => Number(counts.find((r) => r.status === s)?.n ?? 0);
    const oldest = await this.p.store.get(`SELECT MIN("created_at") AS at FROM "_outbox" WHERE "status" = 'pending'`);
    return { pending: n('pending'), dead: n('dead'), delivered: n('delivered'), oldestPendingAt: (oldest?.at as string | null) ?? null };
  }

  async metrics(): Promise<MetricFamily[]> {
    if (!this.enabled) return [];
    const s = await this.stats();
    const lag = s.oldestPendingAt ? Math.max(0, (this.p.now().getTime() - Date.parse(s.oldestPendingAt)) / 1000) : 0;
    return [
      {
        name: 'servry_outbox_events',
        help: 'Events in the outbox by status (pending = waiting for delivery, dead = given up)',
        type: 'gauge',
        samples: [
          { labels: { status: 'pending' }, value: s.pending },
          { labels: { status: 'dead' }, value: s.dead },
        ],
      },
      { name: 'servry_outbox_oldest_pending_age_seconds', help: 'Age of the oldest undelivered event', type: 'gauge', samples: [{ value: lag }] },
    ];
  }
}

// ---------------------------------------------------------------------------------------------------------
// Receivers

export interface SendResult {
  /** Number of events at the front of the list that were delivered. */
  delivered: number;
  error?: string;
}

export interface EventSink {
  readonly kind: string;
  readonly target: string;
  /** Name of the destination for tracing: the Kafka topic, or the host of the HTTP endpoint. */
  readonly destination?: string;
  send(events: CloudEvent[]): Promise<SendResult>;
}

export interface SinkOptions {
  /** Optional token; sent as 'Authorization: Bearer …'. */
  token?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function checkUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid sink URL: '${url}'`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('The sink must be an http or https URL');
  return u;
}

const authHeader = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

/**
 * HTTP receiver according to the CloudEvents HTTP binding (structured mode). Works with, among others, a Knative Broker,
 * an Argo Events webhook EventSource and the Dapr pub/sub API. One event per request, in order.
 */
export function httpSink(url: string, opts: SinkOptions = {}): EventSink {
  const u = checkUrl(url);
  const target = u.toString();
  const f = opts.fetch ?? fetch;
  return {
    kind: 'http',
    target,
    destination: u.host,
    async send(events) {
      let delivered = 0;
      for (const e of events) {
        try {
          const res = await tracedFetch(f, target, {
            method: 'POST',
            headers: { 'content-type': 'application/cloudevents+json; charset=utf-8', ...authHeader(opts.token) },
            body: JSON.stringify(e),
            redirect: 'error',
            signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
          });
          await res.arrayBuffer().catch(() => undefined);
          if (!res.ok) return { delivered, error: `HTTP ${res.status}` };
        } catch (err) {
          return { delivered, error: err instanceof Error ? err.message : String(err) };
        }
        delivered++;
      }
      return { delivered };
    },
  };
}

/**
 * Kafka through the Strimzi Kafka Bridge (HTTP). According to the CloudEvents Kafka binding (structured mode): the value
 * is the full event and the content-type header is application/cloudevents+json. The key is the
 * subject (e.g. 'case/123'), so all events of one record are in the same partition and in order.
 */
export function kafkaBridgeSink(baseUrl: string, topic: string, opts: SinkOptions = {}): EventSink {
  checkUrl(baseUrl);
  if (!/^[a-zA-Z0-9._-]{1,249}$/.test(topic)) throw new Error(`Invalid Kafka topic name '${topic}'`);
  const target = `${baseUrl.replace(/\/+$/, '')}/topics/${topic}`;
  const f = opts.fetch ?? fetch;
  const contentType = Buffer.from('application/cloudevents+json; charset=UTF-8').toString('base64');
  return {
    kind: 'kafka-bridge',
    target,
    destination: topic,
    async send(events) {
      let res: Response;
      try {
        res = await tracedFetch(f, target, {
          method: 'POST',
          headers: { 'content-type': 'application/vnd.kafka.json.v2+json', ...authHeader(opts.token) },
          body: JSON.stringify({
            records: events.map((e) => ({ key: e.subject ?? e.id, value: e, headers: [{ key: 'content-type', value: contentType }] })),
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
      } catch (err) {
        return { delivered: 0, error: err instanceof Error ? err.message : String(err) };
      }
      const body = (await res.json().catch(() => null)) as { offsets?: Array<{ error_code?: number; message?: string }> } | null;
      if (!res.ok) return { delivered: 0, error: `HTTP ${res.status}` };
      const offsets = body?.offsets ?? [];
      let delivered = 0;
      for (const o of offsets) {
        if (o.error_code !== undefined) return { delivered, error: `Kafka error ${o.error_code}: ${o.message ?? ''}`.trim() };
        delivered++;
      }
      if (delivered < events.length) return { delivered, error: 'The Kafka Bridge did not acknowledge all events' };
      return { delivered };
    },
  };
}

/**
 * Receiver from environment variables:
 *   SERVRY_EVENTS_SINK   URL of the receiver (without this variable events are off)
 *   SERVRY_EVENTS_KIND   http (default) or kafka-bridge
 *   SERVRY_EVENTS_TOPIC  Kafka topic for kafka-bridge (default servry.events)
 *   SERVRY_EVENTS_TOKEN  optional bearer token
 */
export function sinkFromEnv(env: Record<string, string | undefined> = process.env, f?: typeof fetch): EventSink | null {
  const url = env.SERVRY_EVENTS_SINK;
  if (!url) return null;
  const opts: SinkOptions = { token: env.SERVRY_EVENTS_TOKEN || undefined, fetch: f };
  const kind = env.SERVRY_EVENTS_KIND || 'http';
  if (kind === 'http') return httpSink(url, opts);
  if (kind === 'kafka-bridge') return kafkaBridgeSink(url, env.SERVRY_EVENTS_TOPIC || 'servry.events', opts);
  throw new Error(`Unknown SERVRY_EVENTS_KIND '${kind}'; choose http or kafka-bridge`);
}

// ---------------------------------------------------------------------------------------------------------
// Dispatcher

export interface DispatcherOptions {
  batchSize?: number;
  /** After this many failed attempts an event is given up (status 'dead'), so the rest continues. */
  maxAttempts?: number;
  intervalMs?: number;
  /** Delivered events are cleaned up after this many days. */
  retentionDays?: number;
  /**
   * With several Servry processes on one database, only the holder of the 'servry.outbox' lease delivers, so the
   * order is kept. How long the lease lasts without renewal; another process takes over after it expires.
   * Default 30 seconds.
   */
  leaseMs?: number;
  /** Id of this process for the lease; default processId(). */
  owner?: string;
}

export interface FlushResult {
  delivered: number;
  failed: number;
  dead: number;
}

/** Wait after the n-th failed attempt: 1, 2, 4, ... seconds, at most 5 minutes. */
export const backoffMs = (attempts: number): number => Math.min(1000 * 2 ** Math.max(0, attempts - 1), 300_000);

export class EventDispatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<FlushResult> | null = null;
  private lastCleanup = 0;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private p: Platform;
  private opts: DispatcherOptions;
  readonly sink: EventSink;
  readonly lease: Lease;

  constructor(p: Platform, sink: EventSink, opts: DispatcherOptions = {}) {
    this.p = p;
    this.sink = sink;
    this.opts = opts;
    if (!p.events.enabled) throw new Error('Enable events (events.enabled) before you start a dispatcher');
    this.batchSize = Math.max(1, Math.min(opts.batchSize ?? 100, 500));
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 20);
    this.lease = new Lease(p.store, 'servry.outbox', { durationMs: opts.leaseMs, owner: opts.owner, now: () => p.now() });
    const labels = ['sink'];
    p.metrics.counter('servry_events_delivered_total', 'Delivered events', labels);
    p.metrics.counter('servry_events_delivery_failures_total', 'Failed delivery attempts', labels);
    p.metrics.counter('servry_events_dead_total', 'Events given up (failed too often)', labels);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush().catch((err) => log.error('Delivering events failed', { error: err })), this.opts.intervalMs ?? 1000);
    this.timer.unref();
  }

  /**
   * Stops delivering. With finalFlushMs, first tries one last round for at most that long (what fails stays in
   * the outbox). Then gives up the lease, so another process takes over at once.
   */
  async stop(finalFlushMs = 0): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
    if (finalFlushMs > 0) {
      await Promise.race([this.flush(), new Promise((done) => setTimeout(done, finalFlushMs).unref())]).catch(() => undefined);
    }
    await this.lease.release().catch((err: unknown) => log.warn('Releasing the outbox lease failed', { error: err }));
  }

  /** Delivers all events that are due, when this process holds the outbox lease. Concurrent calls wait for the same round. */
  flush(): Promise<FlushResult> {
    if (!this.running) this.running = this.deliver().finally(() => (this.running = null));
    return this.running;
  }

  private async deliver(): Promise<FlushResult> {
    const result: FlushResult = { delivered: 0, failed: 0, dead: 0 };
    const sinkLabel = { sink: this.sink.kind };
    const store = this.p.store;
    for (;;) {
      // Take or renew the lease before every batch; another process delivers while it holds the lease.
      if (!(await this.lease.acquire())) return result;
      const now = this.p.now();
      const stamp = now.toISOString();
      const batch = await store.all(
        `SELECT "seq", "event_id", "payload", "attempts", "next_attempt_at" FROM "_outbox" WHERE "status" = 'pending' ORDER BY "seq" LIMIT ?`,
        [this.batchSize],
      );
      // Deliver in order: if the oldest is waiting for a retry, the rest waits too.
      const due = [];
      for (const r of batch) {
        if (String(r.next_attempt_at) > stamp) break;
        due.push(r);
      }
      if (!due.length) break;

      const sent = await this.send(due.map((r) => JSON.parse(String(r.payload)) as CloudEvent));
      const ok = due.slice(0, Math.min(sent.delivered, due.length));
      if (ok.length) {
        await store.run(
          `UPDATE "_outbox" SET "status" = 'delivered', "delivered_at" = ?, "last_error" = NULL WHERE "seq" IN (${ok.map(() => '?').join(', ')})`,
          [stamp, ...ok.map((r) => Number(r.seq))],
        );
        result.delivered += ok.length;
        this.p.metrics.counter('servry_events_delivered_total', '', ['sink']).inc(sinkLabel, ok.length);
      }
      if (ok.length === due.length) {
        if (due.length < batch.length || batch.length < this.batchSize) break;
        continue;
      }

      const head = due[ok.length];
      const attempts = Number(head.attempts) + 1;
      const error = (sent.error ?? 'Unknown error').slice(0, 500);
      this.p.metrics.counter('servry_events_delivery_failures_total', '', ['sink']).inc(sinkLabel);
      if (attempts >= this.maxAttempts) {
        await store.run(`UPDATE "_outbox" SET "status" = 'dead', "attempts" = ?, "last_error" = ? WHERE "seq" = ?`, [attempts, error, Number(head.seq)]);
        this.p.metrics.counter('servry_events_dead_total', '', ['sink']).inc(sinkLabel);
        log.error(`Gave up event ${head.event_id} after ${attempts} attempts: ${error}`, { 'cloudevents.event_id': String(head.event_id) });
        result.dead++;
        continue;
      }
      await store.run(`UPDATE "_outbox" SET "attempts" = ?, "next_attempt_at" = ?, "last_error" = ? WHERE "seq" = ?`, [
        attempts,
        new Date(now.getTime() + backoffMs(attempts)).toISOString(),
        error,
        Number(head.seq),
      ]);
      result.failed++;
      break;
    }
    await this.cleanup();
    return result;
  }

  /**
   * Delivers a batch in a PRODUCER span (OTel messaging semantics). The span starts its own trace and
   * links to the trace of each event, so from the request that caused the event you can find the delivery.
   */
  private send(events: CloudEvent[]): Promise<SendResult> {
    const destination = this.sink.destination ?? this.sink.kind;
    const links: SpanLink[] = [];
    for (const e of events) {
      const ctx = parseTraceparent(typeof e.traceparent === 'string' ? e.traceparent : null);
      if (ctx && links.length < 128) links.push({ context: ctx, attributes: { 'cloudevents.event_id': e.id, 'cloudevents.event_type': e.type } });
    }
    return tracer.inSpan(
      `send ${destination}`,
      {
        kind: 'producer',
        parent: null,
        links,
        attributes: {
          'messaging.system': this.sink.kind === 'kafka-bridge' ? 'kafka' : undefined,
          'messaging.destination.name': destination,
          'messaging.operation.type': 'send',
          'messaging.operation.name': 'send',
          'messaging.batch.message_count': events.length > 1 ? events.length : undefined,
          'cloudevents.event_id': events.length === 1 ? events[0].id : undefined,
          'cloudevents.event_type': events.length === 1 ? events[0].type : undefined,
          'servry.events.sink': this.sink.kind,
        },
      },
      async (span) => {
        const sent = await this.sink.send(events);
        if (sent.error) {
          span.setAttribute('error.type', 'delivery_failed');
          span.setStatus('error', sent.error);
        }
        return sent;
      },
    );
  }

  private async cleanup(): Promise<void> {
    const now = this.p.now().getTime();
    if (now - this.lastCleanup < 3_600_000) return;
    this.lastCleanup = now;
    const before = new Date(now - (this.opts.retentionDays ?? 7) * 86_400_000).toISOString();
    await this.p.store.run(`DELETE FROM "_outbox" WHERE "status" = 'delivered' AND "delivered_at" < ?`, [before]);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Receiving

export interface ReceivedEvent {
  /** The CloudEvents attributes, or null if the message was not a CloudEvent. */
  event: Partial<CloudEvent> | null;
  data: unknown;
}

/**
 * Unpacks an incoming message. Supports the CloudEvents HTTP binding in structured mode
 * (content-type application/cloudevents+json) and binary mode (ce-* headers, body = data), as
 * Knative, Argo Events and Dapr deliver them. A plain JSON message comes back unchanged.
 */
export function readCloudEvent(req: IncomingMessage, body: unknown): ReceivedEvent {
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (contentType.startsWith('application/cloudevents-batch+json')) {
    throw new ValidationError('CloudEvents in batched mode are not supported; send one event per request');
  }
  const structured = contentType.startsWith('application/cloudevents+json');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (structured || (b && b.specversion !== undefined && 'data' in b && typeof b.type === 'string')) {
    if (!b || b.specversion !== '1.0' || typeof b.type !== 'string' || typeof b.id !== 'string') {
      throw new ValidationError('Invalid CloudEvent: specversion 1.0, id and type are required');
    }
    const { data, data_base64: _ignored, ...attrs } = b;
    return { event: attrs as Partial<CloudEvent>, data };
  }
  const spec = req.headers['ce-specversion'];
  if (spec !== undefined) {
    if (spec !== '1.0' || !req.headers['ce-type'] || !req.headers['ce-id']) {
      throw new ValidationError('Invalid CloudEvent: ce-specversion 1.0, ce-id and ce-type are required');
    }
    const attrs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.startsWith('ce-') && typeof v === 'string') attrs[k.slice(3)] = v;
    }
    return { event: attrs as Partial<CloudEvent>, data: body };
  }
  return { event: null, data: body };
}
