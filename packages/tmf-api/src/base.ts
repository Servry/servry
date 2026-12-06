// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared basis for every TM Forum Open API in Servry: routes under /tmf-api/<api>/v<version>/..., the TMF Error
// resource, fields= selection, offset/limit paging with X-Total-Count and X-Result-Count, and attribute filters.
// Every API here is a translation of Servry records; all access goes through RecordService with the signed-in user.

import { STATUS_CODES } from 'node:http';
import type { Platform, Route, RouteContext, Row, Subject } from '@servry/core';
import { ForbiddenError, NotFoundError, ServryError, UnauthorizedError, ValidationError, sendJson } from '@servry/core';

export const TMF_ROOT = '/tmf-api';

/** Base path of one API, for example apiBase('troubleTicket', 5) = '/tmf-api/troubleTicket/v5'. */
export function apiBase(api: string, version: number): string {
  return `${TMF_ROOT}/${api}/v${version}`;
}

/** The TM Forum Error resource. `message` is the Servry message; internal details are never included. */
export interface TmfError {
  code: string;
  reason: string;
  message: string;
  status: string;
  '@type': 'Error';
}

export function tmfError(status: number, message: string): TmfError {
  const reason = STATUS_CODES[status] ?? 'Error';
  return { code: String(status), reason, message: status >= 500 ? reason : message, status: String(status), '@type': 'Error' };
}

export type TmfContext = RouteContext & { subject: Subject };

/**
 * A route of a TM Forum API. A signed-in user is required, as for the REST API (same tokens, same permissions),
 * but the 401 and every other error use the TMF Error format.
 */
export function tmfRoute(method: Route['method'], path: string, handler: (ctx: TmfContext) => unknown): Route {
  return {
    method,
    path,
    // The check happens below, so that a missing or invalid login also gets a TMF Error body.
    auth: 'none',
    formatError: (status, message) => tmfError(status, message),
    handler: (ctx) => {
      if (!ctx.subject) throw new UnauthorizedError();
      return handler(ctx as TmfContext);
    },
  };
}

/** Query parameters with a fixed meaning in every TMF API; everything else is an attribute filter. */
export const RESERVED_PARAMS = new Set(['fields', 'offset', 'limit', 'sort']);

export interface Paging {
  offset: number;
  limit: number;
}

const MAX_LIMIT = 200;

function nonNegativeInt(query: URLSearchParams, name: string): number | undefined {
  const raw = query.get(name);
  if (raw === null) return undefined;
  if (!/^\d{1,9}$/.test(raw)) throw new ValidationError(`'${name}' must be a non-negative integer`);
  return Number(raw);
}

/** offset and limit; limit defaults to 50 and is capped at 200, as in the REST API. */
export function parsePaging(query: URLSearchParams): Paging {
  const offset = nonNegativeInt(query, 'offset') ?? 0;
  const limit = nonNegativeInt(query, 'limit') ?? 50;
  if (limit < 1) throw new ValidationError(`'limit' must be at least 1`);
  return { offset, limit: Math.min(limit, MAX_LIMIT) };
}

/** Attributes that are always returned, whatever fields= asks for. */
const ALWAYS = ['id', 'href', '@type', '@baseType', '@schemaLocation'];

/**
 * The attribute names asked for with fields= (first-level names; 'a.b' selects 'a'), or null for all attributes.
 * fields=none returns only the identifying attributes.
 */
export function parseFields(query: URLSearchParams): Set<string> | null {
  const raw = query.get('fields');
  if (raw === null || raw.trim() === '') return null;
  const names = new Set<string>();
  for (const part of raw.split(',')) {
    const name = part.trim().split('.')[0];
    if (name && name !== 'none') names.add(name);
  }
  return names;
}

export function selectFields<T extends Record<string, unknown>>(resource: T, fields: Set<string> | null): Partial<T> {
  if (!fields) return resource;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resource)) if (ALWAYS.includes(k) || fields.has(k)) out[k] = v;
  return out as Partial<T>;
}

/** Whether a (possibly expensive) attribute is part of the response. */
export function wants(fields: Set<string> | null, name: string): boolean {
  return !fields || fields.has(name);
}

/** Sends a list with the TMF paging headers: X-Total-Count (all matches) and X-Result-Count (this page). */
export function sendList(ctx: RouteContext, items: unknown[], total: number): void {
  sendJson(ctx.res, 200, items, { 'x-total-count': String(total), 'x-result-count': String(items.length) });
}

/** One filterable TMF attribute and how it maps to a Servry field. */
export interface FilterSpec {
  field: string;
  /** Translates one TMF value to the stored Servry value; throw a ValidationError for an unknown value. */
  value?: (v: string) => unknown;
  /** Allows the comparison operators .gt, .gte, .lt and .lte (for dates). */
  ordered?: boolean;
}

const OPERATORS: Record<string, string> = { gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte' };

/**
 * Builds a Servry filter condition (the policy syntax that RecordService.list accepts) from TMF attribute filters:
 * `attr=value`, `attr=a,b` (any of), and `attr.gt=`, `.gte=`, `.lt=`, `.lte=` for ordered attributes.
 * RecordService still checks that the user may filter on each field.
 */
export function parseFilters(query: URLSearchParams, specs: Record<string, FilterSpec>): Record<string, unknown> | undefined {
  const parts: Record<string, unknown>[] = [];
  for (const [key, raw] of query) {
    if (RESERVED_PARAMS.has(key)) continue;
    let name = key;
    let op: string | undefined;
    const dot = key.lastIndexOf('.');
    if (dot > 0 && OPERATORS[key.slice(dot + 1)]) {
      name = key.slice(0, dot);
      op = OPERATORS[key.slice(dot + 1)];
    }
    const spec = specs[name];
    if (!spec) throw new ValidationError(`Filtering on '${name}' is not supported`);
    const convert = (v: string) => (spec.value ? spec.value(v) : v);
    if (op) {
      if (!spec.ordered) throw new ValidationError(`'${name}' does not support '${key.slice(dot + 1)}'`);
      parts.push({ [spec.field]: { [op]: convert(raw) } });
    } else {
      const values = raw.split(',').map((v) => convert(v.trim()));
      parts.push({ [spec.field]: values.length === 1 ? values[0] : { $in: values } });
    }
  }
  if (!parts.length) return undefined;
  return parts.length === 1 ? parts[0] : { $and: parts };
}

/** sort=attr or sort=-attr (descending), limited to the given attributes. */
export function parseSort(query: URLSearchParams, sortable: Record<string, string>): { sort?: string; order?: 'asc' | 'desc' } {
  const raw = query.get('sort');
  if (raw === null || raw === '') return {};
  const desc = raw.startsWith('-');
  const name = raw.replace(/^[-+]/, '');
  const field = sortable[name];
  if (!field) throw new ValidationError(`Sorting on '${name}' is not supported`);
  return { sort: field, order: desc ? 'desc' : 'asc' };
}

/** The request body of a POST or PATCH must be a JSON object. */
export function bodyObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Expected a JSON object');
  return body as Record<string, unknown>;
}

/**
 * PATCH uses JSON Merge Patch (RFC 7396). application/json is accepted as well; JSON Patch is not supported.
 */
export function requireMergePatch(ctx: RouteContext): void {
  const type = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type && type !== 'application/merge-patch+json' && type !== 'application/json') {
    throw new ServryError(415, 'Use application/merge-patch+json (JSON Merge Patch)');
  }
}

/** Whether a presented row has a readable, non-empty value for a field. */
export const has = (row: Row, field: string): boolean => field in row && row[field] !== null && row[field] !== undefined;

/** Display names of referenced records, as RecordService resolved them for this user (null when not visible). */
export const refName = (row: Row, field: string): string | null =>
  ((row._refs ?? {}) as Record<string, string | null>)[field] ?? null;

/** A string attribute of a request body, or null; anything else is a 400. */
export function stringIn(v: unknown, name: string): string | null {
  if (v === null) return null;
  if (typeof v !== 'string') throw new ValidationError(`'${name}' must be a string`);
  return v;
}

/** Attributes the server sets; a client may send them back (for example in a merge patch), they are ignored. */
export const READ_ONLY_COMMON = ['id', 'href', '@type', '@baseType', '@schemaLocation'];

/** One TMF resource on one Servry table, served with the shared list, read, create and update behaviour. */
export interface ResourceDef {
  /** Collection path, for example '/tmf-api/partyManagement/v5/organization'. */
  path: string;
  table: string;
  /** The field that holds the TMF id, when it is not the record id (for example the case number). */
  idField?: string;
  filters: Record<string, FilterSpec>;
  sortable: Record<string, string>;
  /** Translates a row as RecordService presented it (hidden fields already removed). */
  toResource: (ctx: TmfContext, row: Row, fields: Set<string> | null) => Promise<Record<string, unknown>>;
  /** Translates a create or merge-patch body to Servry fields. Leave out for a read-only resource. */
  fromInput?: (body: Record<string, unknown>, mode: 'create' | 'update') => Record<string, unknown>;
}

/** Reads a record by id as the user sees it; unknown and invisible records are both 404. */
async function readRow(ctx: TmfContext, table: string, id: string, idField?: string): Promise<Row> {
  if (!idField) return ctx.platform.records.get(ctx.subject, table, id);
  let rows: Row[];
  try {
    rows = (await ctx.platform.records.list(ctx.subject, table, { filter: { [idField]: id }, limit: 1 })).rows;
  } catch (err) {
    if (err instanceof ForbiddenError) throw new NotFoundError();
    throw err;
  }
  if (!rows.length) throw new NotFoundError();
  return rows[0];
}

/** GET list and GET one, plus POST and PATCH when the resource can be written. All through RecordService. */
export function resourceRoutes(def: ResourceDef): Route[] {
  const routes: Route[] = [
    tmfRoute('GET', def.path, async (ctx) => {
      const { platform: p, subject: s, query } = ctx;
      const fields = parseFields(query);
      const { offset, limit } = parsePaging(query);
      const result = await p.records.list(s, def.table, {
        filter: parseFilters(query, def.filters),
        ...parseSort(query, def.sortable),
        offset,
        limit,
      });
      const items: Record<string, unknown>[] = [];
      for (const row of result.rows) items.push(selectFields(await def.toResource(ctx, row, fields), fields));
      sendList(ctx, items, result.total);
    }),
    tmfRoute('GET', `${def.path}/:id`, async (ctx) => {
      const fields = parseFields(ctx.query);
      return selectFields(await def.toResource(ctx, await readRow(ctx, def.table, ctx.params.id, def.idField), fields), fields);
    }),
  ];
  const fromInput = def.fromInput;
  if (fromInput) {
    // After a write the record may fall outside what the user may read; then only the id is returned.
    const answer = async (ctx: TmfContext, row: Row) =>
      Object.keys(row).length > 1 ? def.toResource(ctx, row, null) : { id: String(row.id), href: `${def.path}/${encodeURIComponent(String(row.id))}` };
    routes.push(
      tmfRoute('POST', def.path, async (ctx) => {
        const row = await ctx.platform.records.create(ctx.subject, def.table, fromInput(bodyObject(ctx.body), 'create'));
        const resource = await answer(ctx, row);
        sendJson(ctx.res, 201, resource, typeof resource.href === 'string' ? { location: resource.href } : {});
      }),
      tmfRoute('PATCH', `${def.path}/:id`, async (ctx) => {
        requireMergePatch(ctx);
        const data = fromInput(bodyObject(ctx.body), 'update');
        const current = await readRow(ctx, def.table, ctx.params.id, def.idField);
        const row = Object.keys(data).length ? await ctx.platform.records.update(ctx.subject, def.table, String(current.id), data) : current;
        return answer(ctx, row);
      }),
    );
  }
  return routes;
}

const PAGE = 200;

/**
 * All records matching a filter that the user may read, oldest first, paging through RecordService (200 per call).
 * Returns an empty list when the user may not filter on the field (for example a hidden reference).
 */
export async function listAll(p: Platform, s: Subject, table: string, filter: Record<string, unknown>): Promise<Row[]> {
  const rows: Row[] = [];
  try {
    for (;;) {
      // No explicit sort: RecordService sorts on created_at when the user may read it, otherwise on id.
      const page = await p.records.list(s, table, { filter, order: 'asc', limit: PAGE, offset: rows.length });
      rows.push(...page.rows);
      if (page.rows.length < PAGE || rows.length >= page.total) break;
    }
  } catch (err) {
    if (err instanceof ForbiddenError) return [];
    throw err;
  }
  return rows;
}

/** One part of a collection that is made of several Servry lists (see listParts). */
export interface ListPart<T> {
  fetch: (offset: number, limit: number) => Promise<{ rows: Row[]; total: number }>;
  map: (row: Row) => T;
}

/**
 * Pages over several lists as if they were one, in the given order: offset and limit run over the first list, then
 * the next. Every list is still asked for its total, so X-Total-Count is exact. A list the user may not read at all
 * (ForbiddenError) counts as empty.
 */
export async function listParts<T>(parts: ListPart<T>[], offset: number, limit: number): Promise<{ items: T[]; total: number }> {
  const items: T[] = [];
  let total = 0;
  for (const part of parts) {
    const room = limit - items.length;
    let page: { rows: Row[]; total: number };
    try {
      page = await part.fetch(Math.max(0, offset - total), Math.max(room, 1));
    } catch (err) {
      if (err instanceof ForbiddenError) continue;
      throw err;
    }
    // Rows count only when this list reaches into the requested window.
    if (room > 0 && offset < total + page.total) for (const row of page.rows) items.push(part.map(row));
    total += page.total;
  }
  return { items: items.slice(0, limit), total };
}
