// SPDX-License-Identifier: AGPL-3.0-or-later
// One policy rule, two translations: to a SQL filter (for lists) and to a JS predicate
// (for one record or a record not yet stored). Both follow exactly the same NULL semantics;
// the tests check that they always give the same answer.

import type { Action, Cond, CmpOp, Operand } from './policy.ts';
import { isUserRef } from './policy.ts';
import type { FieldDef, Row, SchemaRegistry } from '../schema.ts';
import { q, type SqlValue } from '../db.ts';

export interface Subject {
  id: string;
  name?: string;
  roles: string[];
  groups: string[];
  /** Extra properties, added by modules (e.g. account_ids for customers). */
  attrs: Record<string, unknown>;
  /** System processes (hooks, connectors) bypass the policies, but are logged. */
  system?: boolean;
  /** The channel the request came through when it is not the REST API or web interface, such as 'mcp'. Recorded in the timeline. */
  via?: string;
  /** 'agent' when an AI agent works under this user (T30); recorded in the timeline and in CloudEvents. */
  actorType?: 'person' | 'agent';
}

export const MAX_DEPTH = 4;

export interface CompileEnv {
  subject: Subject;
  schema: SchemaRegistry;
  depth: number;
  aliases: { n: number };
  /** SQL filter for another table (for $can). */
  refFilter: (table: string, action: Action, alias: string, params: SqlValue[], depth: number) => string;
  /** Record check for another table (for $can). */
  refCan: (table: string, action: Action, id: string, depth: number) => Promise<boolean>;
}

export function subjectValue(subject: Subject, path: string): unknown {
  if (path === 'id') return subject.id;
  if (path === 'roles') return subject.roles;
  if (path === 'groups') return subject.groups;
  return subject.attrs[path];
}

export function resolveOperand(v: Operand, subject: Subject): unknown {
  return isUserRef(v) ? subjectValue(subject, v.$user) : v;
}

/** Converts a value to the field's comparison type, so SQL and JS compare the same way. */
export function coerce(field: FieldDef, v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  switch (field.type) {
    case 'boolean':
      return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
    case 'integer':
    case 'number': {
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    }
    case 'datetime':
      return v instanceof Date ? v.toISOString() : String(v);
    default:
      return typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v);
  }
}

interface Normalized {
  op: CmpOp;
  value: unknown;
  invalid?: boolean;
}

function normalizeCmp(op: CmpOp, raw: unknown): Normalized {
  if (op === 'null') return { op, value: raw };
  if (Array.isArray(raw)) {
    if (op === 'eq') return { op: 'in', value: raw };
    if (op === 'ne') return { op: 'nin', value: raw };
    if (op === 'in' || op === 'nin') return { op, value: raw };
    return { op, value: null, invalid: true };
  }
  if (op === 'in' || op === 'nin') return { op, value: raw === null || raw === undefined ? [] : [raw] };
  return { op, value: raw };
}

const SQL_OPS: Record<string, string> = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

function cmpSql(field: FieldDef, alias: string, op0: CmpOp, operand: Operand, subject: Subject, params: SqlValue[]): string {
  const col = `${alias}.${q(field.name)}`;
  const { op, value, invalid } = normalizeCmp(op0, resolveOperand(operand, subject));
  if (invalid) return '1=0';
  if (op === 'null') return value ? `${col} IS NULL` : `${col} IS NOT NULL`;
  if (op === 'in' || op === 'nin') {
    // A fractional or infinite value never equals a stored integer, so it drops out of the list.
    const list = (value as unknown[]).map((x) => coerce(field, x)).filter((x) => !(field.type === 'integer' && typeof x === 'number' && !Number.isInteger(x)));
    const nonNull = list.filter((x) => x !== null);
    const hasNull = nonNull.length !== list.length;
    const ph = nonNull.map((x) => {
      params.push(x);
      return placeholder(field, x);
    });
    if (op === 'in') {
      const inPart = nonNull.length ? `(${col} IS NOT NULL AND ${col} IN (${ph.join(', ')}))` : '1=0';
      return hasNull ? `(${inPart} OR ${col} IS NULL)` : inPart;
    }
    if (!nonNull.length) return hasNull ? `${col} IS NOT NULL` : '1=1';
    return hasNull
      ? `(${col} IS NOT NULL AND ${col} NOT IN (${ph.join(', ')}))`
      : `(${col} IS NULL OR ${col} NOT IN (${ph.join(', ')}))`;
  }
  const v = coerce(field, value);
  if (v === null) {
    if (op === 'eq') return `${col} IS NULL`;
    if (op === 'ne') return `${col} IS NOT NULL`;
    return '1=0';
  }
  if (field.type === 'integer' && typeof v === 'number' && !Number.isFinite(v)) {
    // Infinity compares the same with every stored integer: greater than all, or smaller than all.
    if (op === 'eq') return '1=0';
    if (op === 'ne') return '1=1';
    return (op === 'gt' || op === 'gte') === v < 0 ? `${col} IS NOT NULL` : '1=0';
  }
  if (field.type === 'integer' && typeof v === 'number' && !Number.isInteger(v)) {
    // A fractional threshold becomes a whole one: for a stored integer c, c > 2.5 ⇔ c > 2, c >= 2.5 ⇔ c >= 3,
    // c < 2.5 ⇔ c < 3, c <= 2.5 ⇔ c <= 2; c = 2.5 never holds and c <> 2.5 always does. Comparing with 2.5 itself
    // is not reliable: PostgreSQL refuses it as a BIGINT parameter, and MySQL rounds it when it uses the index.
    if (op === 'eq') return '1=0';
    if (op === 'ne') return '1=1';
    const whole = op === 'gt' || op === 'lte' ? Math.floor(v) : Math.ceil(v);
    params.push(whole);
    return `(${col} IS NOT NULL AND ${col} ${SQL_OPS[op]} ?)`;
  }
  params.push(v);
  const ph = placeholder(field, v);
  if (op === 'ne') return `(${col} IS NULL OR ${col} <> ${ph})`;
  return `(${col} IS NOT NULL AND ${col} ${SQL_OPS[op]} ${ph})`;
}

/**
 * Integer fields hold whole numbers within ±MAX_INTEGER (see checkIntegerRange in db.ts); values stored before that
 * limit may lie outside it. A whole threshold outside the range, such as 1e20, is compared as a number, as in
 * JavaScript: `(? + 0e0)` makes the parameter numeric in every database, where PostgreSQL would otherwise refuse
 * it as a BIGINT parameter.
 */
function placeholder(field: FieldDef, v: SqlValue): string {
  return field.type === 'integer' && typeof v === 'number' && !Number.isSafeInteger(v) ? '(? + 0e0)' : '?';
}

export function toSql(c: Cond, table: string, alias: string, env: CompileEnv, params: SqlValue[]): string {
  switch (c.kind) {
    case 'true':
      return '1=1';
    case 'false':
      return '1=0';
    case 'and':
      return c.items.length ? `(${c.items.map((i) => toSql(i, table, alias, env, params)).join(' AND ')})` : '1=1';
    case 'or':
      return c.items.length ? `(${c.items.map((i) => toSql(i, table, alias, env, params)).join(' OR ')})` : '1=0';
    case 'not':
      return `(NOT ${toSql(c.item, table, alias, env, params)})`;
    case 'can': {
      if (env.depth >= MAX_DEPTH) return '1=0';
      const ref = env.schema.storedField(table, c.field)!.ref!;
      const inner = `t${++env.aliases.n}`;
      const col = `${alias}.${q(c.field)}`;
      const filter = env.refFilter(ref, c.action, inner, params, env.depth + 1);
      return `(${col} IS NOT NULL AND EXISTS (SELECT 1 FROM ${q(ref)} ${inner} WHERE ${inner}."id" = ${col} AND ${filter}))`;
    }
    case 'cmp':
      return cmpSql(env.schema.storedField(table, c.field)!, alias, c.op, c.value, env.subject, params);
  }
}

function cmpJs(field: FieldDef, raw: unknown, op0: CmpOp, operand: Operand, subject: Subject): boolean {
  const val = coerce(field, raw);
  const { op, value, invalid } = normalizeCmp(op0, resolveOperand(operand, subject));
  if (invalid) return false;
  if (op === 'null') return value ? val === null : val !== null;
  if (op === 'in' || op === 'nin') {
    // A fractional or infinite value never equals a stored integer, so it drops out of the list.
    const list = (value as unknown[]).map((x) => coerce(field, x)).filter((x) => !(field.type === 'integer' && typeof x === 'number' && !Number.isInteger(x)));
    const nonNull = list.filter((x) => x !== null);
    const hasNull = nonNull.length !== list.length;
    if (val === null) return op === 'in' ? hasNull : !hasNull;
    const found = nonNull.includes(val);
    return op === 'in' ? found : !found;
  }
  const v = coerce(field, value);
  if (v === null) {
    if (op === 'eq') return val === null;
    if (op === 'ne') return val !== null;
    return false;
  }
  if (op === 'eq') return val !== null && val === v;
  if (op === 'ne') return val === null || val !== v;
  if (val === null) return false;
  switch (op) {
    case 'gt':
      return val > v;
    case 'gte':
      return val >= v;
    case 'lt':
      return val < v;
    case 'lte':
      return val <= v;
  }
  return false;
}

/** Evaluates a condition for one record. Asynchronous because `$can` loads the referenced record. */
export async function evaluate(c: Cond, row: Row, table: string, env: CompileEnv): Promise<boolean> {
  switch (c.kind) {
    case 'true':
      return true;
    case 'false':
      return false;
    case 'and':
      for (const i of c.items) if (!(await evaluate(i, row, table, env))) return false;
      return true;
    case 'or':
      for (const i of c.items) if (await evaluate(i, row, table, env)) return true;
      return false;
    case 'not':
      return !(await evaluate(c.item, row, table, env));
    case 'can': {
      if (env.depth >= MAX_DEPTH) return false;
      const id = row[c.field];
      if (id === null || id === undefined) return false;
      const ref = env.schema.storedField(table, c.field)!.ref!;
      return env.refCan(ref, c.action, String(id), env.depth + 1);
    }
    case 'cmp':
      return cmpJs(env.schema.storedField(table, c.field)!, row[c.field], c.op, c.value, env.subject);
  }
}

const OP_TEXT: Record<string, string> = {
  eq: '=',
  ne: '≠',
  in: 'in',
  nin: 'not in',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
};

function fmt(v: unknown): string {
  if (v === null || v === undefined) return 'empty';
  return JSON.stringify(v);
}

export interface TraceLine {
  depth: number;
  text: string;
  result: boolean;
}

/**
 * Readable explanation of a condition for a record: per part true or false, and why.
 * Values of fields in `hidden` are masked, so the explanation itself does not leak data.
 */
export async function trace(
  c: Cond,
  row: Row,
  table: string,
  env: CompileEnv,
  depth = 0,
  out: TraceLine[] = [],
  hidden?: Set<string>,
): Promise<boolean> {
  const val = (field: string): string => (hidden?.has(field) ? '•••' : fmt(row[field]));
  switch (c.kind) {
    case 'true':
      out.push({ depth, text: 'no condition', result: true });
      return true;
    case 'false':
      out.push({ depth, text: 'nooit', result: false });
      return false;
    case 'and':
    case 'or': {
      const idx = out.length;
      out.push({ depth, text: c.kind === 'and' ? 'all of:' : 'any of:', result: false });
      const results: boolean[] = [];
      for (const i of c.items) results.push(await trace(i, row, table, env, depth + 1, out, hidden));
      const result = c.kind === 'and' ? results.every(Boolean) : results.some(Boolean);
      out[idx].result = result;
      return result;
    }
    case 'not': {
      const idx = out.length;
      out.push({ depth, text: 'not:', result: false });
      const result = !(await trace(c.item, row, table, env, depth + 1, out, hidden));
      out[idx].result = result;
      return result;
    }
    case 'can': {
      const result = await evaluate(c, row, table, env);
      out.push({ depth, text: `${c.field} (${val(c.field)}): you may '${c.action}' the linked record`, result });
      return result;
    }
    case 'cmp': {
      const result = await evaluate(c, row, table, env);
      const resolved = resolveOperand(c.value, env.subject);
      const right = isUserRef(c.value) ? `$user.${c.value.$user} (${fmt(resolved)})` : fmt(resolved);
      const text =
        c.op === 'null'
          ? `${c.field} (${val(c.field)}) is ${c.value ? 'empty' : 'filled'}`
          : `${c.field} (${val(c.field)}) ${OP_TEXT[c.op]} ${right}`;
      out.push({ depth, text, result });
      return result;
    }
  }
}
