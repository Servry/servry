// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF621 Trouble Ticket Management API v5 on Servry cases.
// A TroubleTicket is a translation of a `case`: notes come from `case_note`, the status history from the timeline,
// and related parties are the case's account and contact. Every read and write goes through RecordService with
// the signed-in user, so TMF621 shows and changes exactly what that user may see and change in Servry.

import type { Platform, Row, Subject } from '@servry/core';
import { ForbiddenError, NotFoundError, ValidationError, sendJson } from '@servry/core';
import {
  apiBase,
  bodyObject,
  parseFields,
  parseFilters,
  parsePaging,
  parseSort,
  requireMergePatch,
  selectFields,
  sendList,
  tmfRoute,
  wants,
  type FilterSpec,
  type TmfContext,
} from './base.ts';

export const TMF621_VERSION = 5;
export const TMF621_BASE = apiBase('troubleTicket', TMF621_VERSION);
const COLLECTION = `${TMF621_BASE}/troubleTicket`;

/** Servry case status → TMF621 TroubleTicketStatusType. TMF `rejected` and `held` have no Servry equivalent. */
export const STATUS_TO_TMF: Record<string, string> = {
  new: 'acknowledged',
  in_progress: 'inProgress',
  awaiting_customer: 'pending',
  resolved: 'resolved',
  closed: 'closed',
  cancelled: 'cancelled',
};
const STATUS_FROM_TMF = Object.fromEntries(Object.entries(STATUS_TO_TMF).map(([k, v]) => [v, k]));

/** Servry priority (1-4) → the priority names used in the TMF621 examples. Input accepts both forms. */
export const PRIORITY_TO_TMF: Record<string, string> = { '1': 'Critical', '2': 'High', '3': 'Medium', '4': 'Low' };
const PRIORITY_FROM_TMF: Record<string, string> = Object.fromEntries(
  Object.entries(PRIORITY_TO_TMF).flatMap(([k, v]) => [
    [v.toLowerCase(), k],
    [k, k],
  ]),
);

/** Roles of the related parties: the case's account and its contact person. */
export const ROLE_ACCOUNT = 'customer';
export const ROLE_CONTACT = 'reporter';

function statusIn(v: unknown): string {
  const s = typeof v === 'string' ? STATUS_FROM_TMF[v] : undefined;
  if (!s) throw new ValidationError(`Unsupported status; use one of: ${Object.keys(STATUS_FROM_TMF).join(', ')}`);
  return s;
}

function priorityIn(v: unknown): string {
  const p = typeof v === 'string' ? PRIORITY_FROM_TMF[v.trim().toLowerCase()] : undefined;
  if (!p) throw new ValidationError(`Unsupported priority; use one of: ${Object.values(PRIORITY_TO_TMF).join(', ')}`);
  return p;
}

function dateIn(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ValidationError('Expected a date-time (ISO 8601)');
  return d.toISOString();
}

const FILTERS: Record<string, FilterSpec> = {
  id: { field: 'number' },
  name: { field: 'subject' },
  status: { field: 'status', value: statusIn },
  priority: { field: 'priority', value: priorityIn },
  ticketType: { field: 'category' },
  'channel.id': { field: 'channel' },
  'channel.name': { field: 'channel' },
  creationDate: { field: 'created_at', value: dateIn, ordered: true },
  lastUpdate: { field: 'updated_at', value: dateIn, ordered: true },
  expectedResolutionDate: { field: 'resolution_due', value: dateIn, ordered: true },
  resolutionDate: { field: 'resolved_at', value: dateIn, ordered: true },
};

const SORTABLE: Record<string, string> = {
  id: 'number',
  creationDate: 'created_at',
  lastUpdate: 'updated_at',
  expectedResolutionDate: 'resolution_due',
  priority: 'priority',
  status: 'status',
};

const has = (row: Row, field: string): boolean => field in row && row[field] !== null && row[field] !== undefined;

function party(row: Row, field: string, role: string, referredType: string): Record<string, unknown> {
  const refs = (row._refs ?? {}) as Record<string, string | null>;
  const ref: Record<string, unknown> = { id: String(row[field]) };
  if (refs[field]) ref.name = refs[field];
  ref['@type'] = 'PartyRef';
  ref['@referredType'] = referredType;
  return { role, partyOrPartyRole: ref, '@type': 'RelatedPartyRefOrPartyRoleRef' };
}

const NOTE_PAGE = 200;

/** Notes the user may see, oldest first. Internal notes stay hidden from customers through the access policies. */
async function notesOf(p: Platform, s: Subject, caseId: string): Promise<Record<string, unknown>[]> {
  // RecordService returns at most 200 rows per call, so page through all of them: a long-running ticket keeps
  // every note it shows, and a PATCH recognizes every existing note id.
  const rows: Row[] = [];
  try {
    for (;;) {
      const page = await p.records.list(s, 'case_note', {
        filter: { case: caseId },
        sort: 'created_at',
        order: 'asc',
        limit: NOTE_PAGE,
        offset: rows.length,
      });
      rows.push(...page.rows);
      if (page.rows.length < NOTE_PAGE || rows.length >= page.total) break;
    }
  } catch (err) {
    if (err instanceof ForbiddenError) return [];
    throw err;
  }
  return rows.map((n) => {
    const note: Record<string, unknown> = { id: String(n.id) };
    const author = ((n._refs ?? {}) as Record<string, string | null>).created_by;
    if (author) note.author = author;
    if (has(n, 'created_at')) note.date = n.created_at;
    if (has(n, 'body')) note.text = n.body;
    note['@type'] = 'Note';
    return note;
  });
}

/** Status history from the timeline, limited to what the user may see (RecordService filters the fields). */
async function historyOf(p: Platform, s: Subject, caseId: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const e of await p.records.timeline(s, 'case', caseId)) {
    const data = e.data as { fields?: Record<string, unknown>; changes?: Record<string, { to: unknown }> };
    const status = e.kind === 'created' ? data.fields?.status : e.kind === 'updated' ? data.changes?.status?.to : undefined;
    if (typeof status !== 'string') continue;
    out.push({ status: STATUS_TO_TMF[status] ?? status, statusChangeDate: e.at, '@type': 'StatusChange' });
  }
  return out;
}

/** Translates a case as RecordService presents it to this user (hidden fields are already removed). */
async function toTicket(p: Platform, s: Subject, row: Row, fields: Set<string> | null): Promise<Record<string, unknown>> {
  const id = String(row.number);
  const t: Record<string, unknown> = { id, href: `${COLLECTION}/${encodeURIComponent(id)}` };
  if (has(row, 'subject')) t.name = row.subject;
  if (has(row, 'description')) t.description = row.description;
  if (has(row, 'priority')) t.priority = PRIORITY_TO_TMF[String(row.priority)] ?? row.priority;
  if (has(row, 'category')) t.ticketType = row.category;
  if (has(row, 'status')) t.status = STATUS_TO_TMF[String(row.status)] ?? row.status;
  if (has(row, 'channel')) t.channel = { id: row.channel, name: row.channel, '@type': 'ChannelRef' };
  if (has(row, 'created_at')) t.creationDate = row.created_at;
  if (has(row, 'updated_at')) t.lastUpdate = row.updated_at;
  if (has(row, 'resolution_due')) t.expectedResolutionDate = row.resolution_due;
  if (has(row, 'resolved_at')) t.resolutionDate = row.resolved_at;
  const parties: Record<string, unknown>[] = [];
  if (has(row, 'account')) parties.push(party(row, 'account', ROLE_ACCOUNT, 'Organization'));
  if (has(row, 'contact')) parties.push(party(row, 'contact', ROLE_CONTACT, 'Individual'));
  if (parties.length) t.relatedParty = parties;
  if (wants(fields, 'note')) t.note = await notesOf(p, s, String(row.id));
  if (wants(fields, 'statusChangeHistory') || wants(fields, 'statusChangeDate')) {
    const history = await historyOf(p, s, String(row.id));
    if (history.length) {
      t.statusChangeDate = history[history.length - 1].statusChangeDate;
      t.statusChangeHistory = history;
    }
  }
  t['@type'] = 'TroubleTicket';
  return selectFields(t, fields);
}

/** Finds a case by its TMF id (the case number), as the user sees it. Unknown and invisible cases are both 404. */
async function findCase(p: Platform, s: Subject, id: string): Promise<Row> {
  let rows: Row[];
  try {
    rows = (await p.records.list(s, 'case', { filter: { number: id }, limit: 1 })).rows;
  } catch (err) {
    if (err instanceof ForbiddenError) throw new NotFoundError();
    throw err;
  }
  if (!rows.length) throw new NotFoundError();
  return rows[0];
}

/** Attributes that the server sets; a client may send them back (for example in a merge patch), they are ignored. */
const READ_ONLY = new Set([
  'id',
  'href',
  'creationDate',
  'lastUpdate',
  'statusChangeDate',
  'statusChangeHistory',
  'expectedResolutionDate',
  'resolutionDate',
  '@type',
  '@baseType',
  '@schemaLocation',
]);

/**
 * Accepted but not stored: `severity` is mandatory in a TMF621 create request, but Servry has a single priority.
 * See the package README.
 */
const ACCEPTED_NOT_STORED = new Set(['severity']);

/** Mandatory attributes of a create request (TroubleTicket_FVO, TMF621 v5.0.0). */
const REQUIRED_ON_CREATE = ['description', 'severity', 'ticketType'];

interface Translated {
  data: Record<string, unknown>;
  notes: { id?: string; text: string }[];
}

function text(v: unknown, name: string): string | null {
  if (v === null) return null;
  if (typeof v !== 'string') throw new ValidationError(`'${name}' must be a string`);
  return v;
}

/** Translates a TroubleTicket (create) or a merge patch (update) to case fields, related parties and new notes. */
function fromTicket(body: Record<string, unknown>, mode: 'create' | 'update'): Translated {
  const data: Record<string, unknown> = {};
  const notes: Translated['notes'] = [];
  let reason: string | null = null;
  for (const [key, value] of Object.entries(body)) {
    if (READ_ONLY.has(key) || ACCEPTED_NOT_STORED.has(key)) continue;
    switch (key) {
      case 'name':
        data.subject = text(value, key);
        break;
      case 'description':
        data.description = text(value, key);
        break;
      case 'priority':
        data.priority = priorityIn(value);
        break;
      case 'ticketType':
        data.category = text(value, key);
        break;
      case 'status':
        data.status = statusIn(value);
        break;
      case 'statusChangeReason':
        reason = text(value, key);
        break;
      case 'channel': {
        if (value === null) {
          data.channel = null;
          break;
        }
        const ch = value as Record<string, unknown>;
        const id = ch && typeof ch === 'object' && !Array.isArray(ch) ? (ch.id ?? ch.name) : undefined;
        if (typeof id !== 'string') throw new ValidationError(`'channel' must be a ChannelRef with an id`);
        data.channel = id;
        break;
      }
      case 'relatedParty': {
        if (!Array.isArray(value)) throw new ValidationError(`'relatedParty' must be an array`);
        for (const item of value) {
          if (!item || typeof item !== 'object') throw new ValidationError(`Each related party must be an object`);
          const entry = item as Record<string, unknown>;
          // v5 nests the party in partyOrPartyRole; a v4-style flat reference is accepted as well.
          const ref = (entry.partyOrPartyRole && typeof entry.partyOrPartyRole === 'object' ? entry.partyOrPartyRole : entry) as Record<
            string,
            unknown
          >;
          if (typeof ref.id !== 'string' || !ref.id) throw new ValidationError('Each related party needs an id');
          const role = typeof entry.role === 'string' ? entry.role.toLowerCase() : '';
          const referred = ref['@referredType'];
          if (role === ROLE_ACCOUNT || (!role && referred === 'Organization')) data.account = ref.id;
          else if (role === ROLE_CONTACT || role === 'contact' || (!role && referred === 'Individual')) data.contact = ref.id;
          else throw new ValidationError(`Related party roles: '${ROLE_ACCOUNT}' (the account) or '${ROLE_CONTACT}' (the contact)`);
        }
        break;
      }
      case 'note': {
        if (!Array.isArray(value)) throw new ValidationError(`'note' must be an array`);
        for (const item of value) {
          const n = (item ?? {}) as Record<string, unknown>;
          if (typeof n.text !== 'string' || !n.text.trim()) throw new ValidationError('Each note needs a text');
          notes.push({ id: mode === 'update' && n.id !== undefined ? String(n.id) : undefined, text: n.text });
        }
        break;
      }
      default:
        throw new ValidationError(`'${key.slice(0, 64)}' is not supported by this TroubleTicket API`);
    }
  }
  // Resolving a case asks for a resolution; TMF clients give it as the reason for the status change.
  if (reason !== null && data.status === 'resolved' && data.resolution_notes === undefined) data.resolution_notes = reason;
  if (mode === 'create') {
    // TroubleTicket_FVO in TMF621 v5.0.0 requires description, severity and ticketType on create.
    // A PATCH is partial (JSON Merge Patch), so these checks apply to create only.
    const missing = REQUIRED_ON_CREATE.filter((k) => typeof body[k] !== 'string' || !(body[k] as string).trim());
    if (missing.length) throw new ValidationError(`Required to create a TroubleTicket: ${missing.join(', ')}`, { fields: missing });
  }
  // Servry requires a subject; a TMF client may send only the (mandatory) description.
  if (mode === 'create' && (data.subject === undefined || data.subject === null) && typeof data.description === 'string') {
    data.subject = data.description.split('\n')[0].trim().slice(0, 120) || null;
  }
  return { data, notes };
}

async function ticketById(p: Platform, s: Subject, caseId: string, fallback: Row): Promise<Record<string, unknown>> {
  let row: Row;
  try {
    row = await p.records.get(s, 'case', caseId);
  } catch (err) {
    // Created or changed, but no longer readable for this user: answer with what RecordService returned.
    if (!(err instanceof NotFoundError)) throw err;
    row = fallback;
  }
  if (!has(row, 'number')) return { '@type': 'TroubleTicket' };
  return toTicket(p, s, row, null);
}

export function tmf621Routes() {
  return [
    tmfRoute('GET', `${COLLECTION}`, async (ctx: TmfContext) => {
      const { platform: p, subject: s, query } = ctx;
      const fields = parseFields(query);
      const { offset, limit } = parsePaging(query);
      const result = await p.records.list(s, 'case', { filter: parseFilters(query, FILTERS), ...parseSort(query, SORTABLE), offset, limit });
      const items: Record<string, unknown>[] = [];
      for (const row of result.rows) if (has(row, 'number')) items.push(await toTicket(p, s, row, fields));
      sendList(ctx, items, result.total);
    }),

    tmfRoute('GET', `${COLLECTION}/:id`, async ({ platform: p, subject: s, params, query }: TmfContext) => {
      const row = await findCase(p, s, params.id);
      return toTicket(p, s, row, parseFields(query));
    }),

    tmfRoute('POST', `${COLLECTION}`, async (ctx: TmfContext) => {
      const { platform: p, subject: s } = ctx;
      const { data, notes } = fromTicket(bodyObject(ctx.body), 'create');
      const created = await p.store.transaction(async () => {
        const row = await p.records.create(s, 'case', data);
        for (const n of notes) await p.records.create(s, 'case_note', { case: row.id, body: n.text });
        return row;
      });
      const ticket = await ticketById(p, s, String(created.id), created);
      const headers: Record<string, string> = typeof ticket.href === 'string' ? { location: ticket.href } : {};
      sendJson(ctx.res, 201, ticket, headers);
    }),

    tmfRoute('PATCH', `${COLLECTION}/:id`, async (ctx: TmfContext) => {
      const { platform: p, subject: s, params } = ctx;
      requireMergePatch(ctx);
      const { data, notes } = fromTicket(bodyObject(ctx.body), 'update');
      const current = await findCase(p, s, params.id);
      const caseId = String(current.id);
      const known = new Set(notes.some((n) => n.id) ? (await notesOf(p, s, caseId)).map((n) => String(n.id)) : []);
      const updated = await p.store.transaction(async () => {
        const row = Object.keys(data).length ? await p.records.update(s, 'case', caseId, data) : current;
        // Notes cannot be changed or removed; a note with an id that already exists is left as it is.
        for (const n of notes) if (!n.id || !known.has(n.id)) await p.records.create(s, 'case_note', { case: caseId, body: n.text });
        return row;
      });
      return ticketById(p, s, caseId, updated);
    }),

    tmfRoute('DELETE', `${COLLECTION}/:id`, async (ctx: TmfContext) => {
      const { platform: p, subject: s, params } = ctx;
      const current = await findCase(p, s, params.id);
      await p.records.delete(s, 'case', String(current.id));
      sendJson(ctx.res, 204, undefined);
    }),
  ];
}
