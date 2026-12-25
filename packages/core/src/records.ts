// SPDX-License-Identifier: AGPL-3.0-or-later
// One place that all records pass through: read, create, update and delete,
// always with access control, validation, module hooks and a timeline (audit).

import { createHash, randomUUID } from 'node:crypto';
import type { FieldDef, Row, TableDef } from './schema.ts';
import type { SqlValue } from './db.ts';
import { checkIntegerRange, escapeLike, fromDb, q, rowFromDb, toDb } from './db.ts';
import type { Subject } from './access/compile.ts';
import { toSql } from './access/compile.ts';
import { condFields, parseCondition } from './access/policy.ts';
import { ForbiddenError, NotFoundError, PreconditionFailedError, ValidationError } from './errors.ts';
import type { HookContext, Platform, TableHooks } from './platform.ts';

export interface ListOptions {
  /** Condition in the same syntax as the policies, e.g. { status: { $in: ['new'] }, assigned_to: '$user.id' }. */
  filter?: unknown;
  sort?: string;
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  /** Free search text on the table's search fields. */
  q?: string;
}

export interface ListResult {
  rows: Row[];
  total: number;
  limit: number;
  offset: number;
}

export interface TimelineEntry {
  id: number;
  kind: string;
  at: string;
  actor: string | null;
  actor_name: string | null;
  data: Record<string, unknown>;
}

type NameCache = Map<string, string | null>;

/**
 * Adds the channel (such as 'mcp') and, for an AI agent, actor_type 'agent' to timeline data, so the audit shows
 * how a change was made and whether an agent made it.
 */
function withVia(s: Subject, data: Record<string, unknown>): Record<string, unknown> {
  const out = s.via ? { ...data, via: s.via } : data;
  return s.actorType === 'agent' ? { ...out, actor_type: 'agent' } : out;
}

function same(f: FieldDef, a: unknown, b: unknown): boolean {
  return toDb(f, a) === toDb(f, b);
}

export class RecordService {
  private p: Platform;

  constructor(platform: Platform) {
    this.p = platform;
  }

  private def(table: string): TableDef {
    if (!this.p.schema.has(table)) throw new NotFoundError(`Unknown table '${table}'`);
    return this.p.schema.get(table);
  }

  /** Reads a record without access control (internal use only). `lock` keeps others from changing it until the transaction ends. */
  async load(table: string, id: string, opts: { lock?: boolean } = {}): Promise<Row | undefined> {
    const raw = await this.p.store.get(`SELECT * FROM ${q(table)} WHERE "id" = ?${opts.lock ? this.p.store.dialect.forUpdate : ''}`, [id]);
    return raw ? rowFromDb(this.def(table), raw) : undefined;
  }

  /** Finds records without access control by simple equality (internal, e.g. for hooks and connectors). */
  async find(table: string, where: Record<string, unknown>): Promise<Row[]> {
    const def = this.def(table);
    const parts: string[] = [];
    const params: SqlValue[] = [];
    for (const [k, v] of Object.entries(where)) {
      const f = this.p.schema.storedField(table, k);
      if (!f) throw new Error(`Unknown field '${k}'`);
      const dbv = toDb(f, v);
      if (dbv === null) parts.push(`${q(k)} IS NULL`);
      else {
        // Compared as a number outside the integer range, as in the access filter (access/compile.ts).
        parts.push(f.type === 'integer' && typeof dbv === 'number' && !Number.isSafeInteger(dbv) ? `${q(k)} = (? + 0e0)` : `${q(k)} = ?`);
        params.push(dbv);
      }
    }
    const sql = `SELECT * FROM ${q(table)}${parts.length ? ` WHERE ${parts.join(' AND ')}` : ''} ORDER BY "created_at"`;
    return (await this.p.store.all(sql, params)).map((r) => rowFromDb(def, r));
  }

  private normalize(def: TableDef, row: Row): Row {
    const out: Row = {};
    for (const f of def.fields) out[f.name] = fromDb(f, toDb(f, row[f.name]));
    return out;
  }

  private checkInput(s: Subject, def: TableDef, data: unknown): Record<string, unknown> {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ValidationError('Expected an object with fields');
    for (const key of Object.keys(data)) {
      const f = this.p.schema.storedField(def.name, key);
      if (!f) {
        if (this.p.schema.computedField(def.name, key)) throw new ValidationError(`'${key}' is computed and cannot be stored`);
        throw new ValidationError(`Unknown field '${key}'`);
      }
      if ((f.system || f.secret) && !s.system) throw new ForbiddenError(`Field '${key}' is managed by the system`);
    }
    return data as Record<string, unknown>;
  }

  private async validate(def: TableDef, row: Row, userFields: Set<string>, s: Subject): Promise<void> {
    const errors: Record<string, string> = {};
    for (const f of def.fields) {
      const v = row[f.name];
      const label = f.label ?? f.name;
      if (f.required && (v === null || v === undefined || v === '')) {
        errors[f.name] = `'${label}' is required`;
        continue;
      }
      if (v === null || v === undefined) continue;
      if (f.type === 'choice' && !f.choices!.some((c) => c.value === v)) {
        errors[f.name] = `'${label}' has an invalid value`;
      }
      if (f.type === 'reference') {
        const target = await this.load(f.ref!, String(v));
        // A reference that the user fills in must point to a record they may see.
        // This way nobody can probe the existence of records through references.
        const visible = target && (s.system || !userFields.has(f.name) || (await this.p.access.canRow(s, f.ref!, 'read', target)));
        if (!visible) errors[f.name] = `'${label}' refers to an unknown record`;
      }
    }
    const keys = Object.keys(errors);
    if (keys.length) throw new ValidationError(errors[keys[0]], { fields: errors });
  }

  private async hooks(table: string, kind: keyof TableHooks, ctx: HookContext): Promise<void> {
    for (const h of this.p.hooksFor(table)) await h[kind]?.(ctx);
  }

  async list(s: Subject, table: string, opts: ListOptions = {}): Promise<ListResult> {
    const def = this.def(table);
    const params: SqlValue[] = [];
    const aliases = { n: 0 };
    const where: string[] = [this.p.access.sqlFilter(s, table, 'read', 't0', params, 0, aliases)];
    const queryable = this.p.access.queryableFields(s, table);
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(opts.limit ?? 50)) || 50));
    const offset = Math.max(0, Math.trunc(Number(opts.offset ?? 0)) || 0);
    // Not a single read rule: then the list is empty (and we reveal nothing about filters or sorting).
    if (!queryable.size) return { rows: [], total: 0, limit, offset };

    if (opts.filter !== undefined && opts.filter !== null && opts.filter !== '') {
      const cond = parseCondition(opts.filter, table, this.p.schema);
      for (const f of condFields(cond)) {
        if (!queryable.has(f)) throw new ForbiddenError(`You cannot filter on '${f}'`);
      }
      where.push(toSql(cond, table, 't0', this.p.access.compileEnv(s, 0, aliases), params));
    }

    if (opts.q && opts.q.trim()) {
      const fields = (def.search ?? (def.display ? [def.display] : [])).filter((f) => queryable.has(f));
      if (fields.length) {
        const like = `%${escapeLike(opts.q.trim())}%`;
        where.push(
          `(${fields
            .map((f) => {
              params.push(like);
              return this.p.store.dialect.containsInsensitive(`t0.${q(f)}`);
            })
            .join(' OR ')})`,
        );
      }
    }

    let sort = opts.sort ?? (queryable.has('created_at') ? 'created_at' : 'id');
    if (!this.p.schema.storedField(table, sort) || !queryable.has(sort)) {
      throw new ValidationError(`Cannot sort on '${sort}'`);
    }
    const order = opts.order === 'asc' ? 'ASC' : 'DESC';
    const whereSql = where.join(' AND ');
    const total = Number((await this.p.store.get(`SELECT COUNT(*) AS n FROM ${q(table)} t0 WHERE ${whereSql}`, params))!.n);
    const raw = await this.p.store.all(
      `SELECT t0.* FROM ${q(table)} t0 WHERE ${whereSql} ORDER BY ${this.p.store.dialect.orderBy(`t0.${q(sort)}`, order)}, t0."id" ${order} LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    const cache: NameCache = new Map();
    const rows: Row[] = [];
    for (const r of raw) rows.push(await this.present(s, table, rowFromDb(def, r), cache));
    return { rows, total, limit, offset };
  }

  async get(s: Subject, table: string, id: string): Promise<Row> {
    this.def(table);
    const row = await this.load(table, id);
    if (!row || !(await this.p.access.canRow(s, table, 'read', row))) throw new NotFoundError();
    return this.present(s, table, row);
  }

  async create(s: Subject, table: string, data: unknown): Promise<Row> {
    const def = this.def(table);
    const input = this.checkInput(s, def, data);
    return this.p.store.transaction(async () => {
      const now = this.p.now();
      const provided = new Set(Object.keys(input));
      let row: Row = { ...input };
      for (const f of def.fields) {
        if (row[f.name] === undefined && f.default !== undefined) {
          row[f.name] =
            typeof f.default === 'function'
              ? (f.default as (c: unknown) => unknown)({ userId: s.id, attrs: s.attrs, now })
              : structuredClone(f.default);
        }
      }
      row = this.normalize(def, row);

      if (!s.system) {
        if (!(await this.p.access.canCreate(s, table, row))) {
          throw new ForbiddenError('You are not allowed to create this record');
        }
        const writable = await this.p.access.writableFields(s, table, 'create', row);
        const blocked = [...provided].filter((k) => !writable.has(k));
        if (blocked.length) throw new ForbiddenError(`You may not fill in these fields: ${blocked.join(', ')}`, { fields: blocked });
      }

      const stamp = now.toISOString();
      row.id = s.system && input.id ? String(input.id) : randomUUID();
      row.created_at = s.system && input.created_at ? row.created_at : stamp;
      row.updated_at = s.system && input.updated_at ? row.updated_at : row.created_at;
      row.created_by = s.system && input.created_by ? row.created_by : s.id;
      row.updated_by = s.system && input.updated_by ? row.updated_by : row.created_by;

      const ctx: HookContext = { table, subject: s, platform: this.p, now, row, changed: provided };
      await this.hooks(table, 'beforeCreate', ctx);
      row = this.normalize(def, ctx.row);
      await this.validate(def, row, provided, s);

      checkIntegerRange(def.fields, row);
      const cols = def.fields.map((f) => f.name);
      await this.p.store.run(
        `INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        def.fields.map((f) => toDb(f, row[f.name])),
      );
      const logged: Row = {};
      for (const f of def.fields) {
        if (!f.secret && row[f.name] !== null && !['id', 'created_at', 'updated_at', 'created_by', 'updated_by'].includes(f.name)) {
          logged[f.name] = row[f.name];
        }
      }
      await this.p.addTimeline(table, row.id, 'created', String(row.created_by ?? s.id), withVia(s, { fields: logged }), row.created_at);
      await this.p.events.recordChanged(table, 'created', row, String(row.created_by ?? s.id), undefined, s.actorType);
      await this.hooks(table, 'afterCreate', { ...ctx, row });
      return this.presentAfterWrite(s, table, row.id);
    });
  }

  /**
   * Version of a record as this user sees it, for ETag and If-Match. `visible` is a record as present() returns it, or
   * the stored record limited to the readable fields. It covers the stored fields only: a change to a field the user
   * may not read does not show, and neither do calculated fields, such as the time left on an SLA, nor
   * updated_at and updated_by, which say nothing about what changed.
   */
  version(table: string, visible: Row): string {
    const values = this.def(table)
      .fields.filter((f) => f.name in visible && f.name !== 'updated_at' && f.name !== 'updated_by')
      .map((f) => [f.name, toDb(f, visible[f.name])]);
    return createHash('sha256').update(JSON.stringify(values)).digest('base64url').slice(0, 27);
  }

  /** `ifVersion`: save only when the record still has one of these versions (see version()). */
  async update(s: Subject, table: string, id: string, patch: unknown, opts: { ifVersion?: string[] } = {}): Promise<Row> {
    const def = this.def(table);
    const input = this.checkInput(s, def, patch);
    return this.p.store.transaction(async () => {
      const now = this.p.now();
      // The lock makes checking the version and saving one step, also with several Servry processes.
      const current = await this.load(table, id, { lock: !!opts.ifVersion });
      if (!current || !(await this.p.access.canRow(s, table, 'read', current))) throw new NotFoundError();
      const proposed = this.normalize(def, { ...current, ...input });
      const changed = new Set(
        Object.keys(input).filter((k) => !same(this.p.schema.storedField(table, k)!, current[k], proposed[k])),
      );

      if (!s.system) {
        if (!(await this.p.access.canRow(s, table, 'update', current))) {
          throw new ForbiddenError('You are not allowed to change this record');
        }
      }
      if (opts.ifVersion) {
        const readable = await this.p.access.readableFields(s, table, current);
        const visible = Object.fromEntries(Object.entries(current).filter(([k]) => readable.has(k)));
        if (!opts.ifVersion.includes(this.version(table, visible))) throw new PreconditionFailedError();
      }
      if (!s.system) {
        if (changed.size) {
          const writable = await this.p.access.writableFields(s, table, 'update', current);
          const blocked = [...changed].filter((k) => !writable.has(k));
          if (blocked.length) throw new ForbiddenError(`You may not change these fields: ${blocked.join(', ')}`, { fields: blocked });
          if (!(await this.p.access.canUpdateTo(s, table, proposed))) {
            throw new ForbiddenError('After this change the record would be outside your permissions');
          }
        }
      }
      if (!changed.size) return this.present(s, table, current);

      proposed.updated_at = now.toISOString();
      proposed.updated_by = s.id;
      const ctx: HookContext = { table, subject: s, platform: this.p, now, row: proposed, prev: current, changed };
      await this.hooks(table, 'beforeUpdate', ctx);
      const next = this.normalize(def, ctx.row);
      await this.validate(def, next, changed, s);

      const diff = def.fields.filter((f) => f.name !== 'id' && !same(f, current[f.name], next[f.name]));
      if (diff.length) {
        // Only the fields written now: an out-of-range value stored earlier stays as it is.
        checkIntegerRange(diff, next);
        await this.p.store.run(
          `UPDATE ${q(table)} SET ${diff.map((f) => `${q(f.name)} = ?`).join(', ')} WHERE "id" = ?`,
          [...diff.map((f) => toDb(f, next[f.name])), id],
        );
      }
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const f of diff) {
        if (f.secret || f.name === 'updated_at' || f.name === 'updated_by') continue;
        changes[f.name] = { from: current[f.name], to: next[f.name] };
      }
      if (Object.keys(changes).length) {
        await this.p.addTimeline(table, id, 'updated', s.id, withVia(s, { changes }));
        await this.p.events.recordChanged(table, 'updated', next, s.id, changes, s.actorType);
      }
      await this.hooks(table, 'afterUpdate', { ...ctx, row: next });
      return this.presentAfterWrite(s, table, id);
    });
  }

  async delete(s: Subject, table: string, id: string): Promise<void> {
    const def = this.def(table);
    await this.p.store.transaction(async () => {
      const current = await this.load(table, id);
      if (!current || !(await this.p.access.canRow(s, table, 'read', current))) throw new NotFoundError();
      if (!s.system && !(await this.p.access.canRow(s, table, 'delete', current))) {
        throw new ForbiddenError('You are not allowed to delete this record');
      }
      for (const t of this.p.schema.all()) {
        for (const f of t.fields) {
          if (f.type !== 'reference' || f.ref !== table || f.system) continue;
          if (await this.p.store.get(`SELECT 1 AS x FROM ${q(t.name)} WHERE ${q(f.name)} = ? LIMIT 1`, [id])) {
            throw new ValidationError(`This record is still used in '${t.label}' and cannot be deleted`);
          }
        }
      }
      const ctx: HookContext = { table, subject: s, platform: this.p, now: this.p.now(), row: current, prev: current, changed: new Set() };
      await this.hooks(table, 'beforeDelete', ctx);
      await this.p.store.run(`DELETE FROM ${q(table)} WHERE "id" = ?`, [id]);
      await this.p.addTimeline(table, id, 'deleted', s.id, withVia(s, { display: def.display ? current[def.display] : null }));
      await this.p.events.recordChanged(table, 'deleted', current, s.id, undefined, s.actorType);
      await this.hooks(table, 'afterDelete', ctx);
    });
  }

  /** Timeline of a record, filtered on the fields that the user may see. */
  async timeline(s: Subject, table: string, id: string): Promise<TimelineEntry[]> {
    this.def(table);
    const row = await this.load(table, id);
    if (!row || !(await this.p.access.canRow(s, table, 'read', row))) throw new NotFoundError();
    const readable = await this.p.access.readableFields(s, table, row);
    const cache: NameCache = new Map();
    const out: TimelineEntry[] = [];
    for (const e of await this.p.store.all(
      `SELECT * FROM "_timeline" WHERE "table_name" = ? AND "record_id" = ? ORDER BY "id"`,
      [table, id],
    )) {
      let data: Record<string, any> = {};
      try {
        data = JSON.parse(String(e.data ?? '{}'));
      } catch {
        data = {};
      }
      const pick = (obj: Record<string, unknown> | undefined) =>
        obj ? Object.fromEntries(Object.entries(obj).filter(([k]) => readable.has(k))) : undefined;
      if (data.fields) data.fields = pick(data.fields);
      if (data.changes) {
        data.changes = pick(data.changes);
        if (!Object.keys(data.changes).length) continue;
      }
      if (data.visibleTo && !this.visibleTo(s, data.visibleTo)) continue;
      const actor = e.actor ? String(e.actor) : null;
      out.push({
        id: Number(e.id),
        kind: String(e.kind),
        at: String(e.at),
        actor,
        actor_name: actor ? await this.displayName(s, 'user', actor, cache) : null,
        data,
      });
    }
    return out;
  }

  private visibleTo(s: Subject, roles: unknown): boolean {
    return s.system || (Array.isArray(roles) && roles.some((r) => s.roles.includes(String(r))));
  }

  private async presentAfterWrite(s: Subject, table: string, id: string): Promise<Row> {
    const row = (await this.load(table, id))!;
    if (!(await this.p.access.canRow(s, table, 'read', row))) return { id };
    return this.present(s, table, row);
  }

  /** Prepares a record for the outside world: computed fields, field mask, permissions and display names. */
  async present(s: Subject, table: string, row: Row, cache: NameCache = new Map()): Promise<Row> {
    const def = this.p.schema.get(table);
    const now = this.p.now();
    const full: Row = { ...row };
    for (const c of def.computed ?? []) {
      try {
        full[c.name] = await c.compute(row, { now, lookup: (t, id) => this.load(t, id) });
      } catch {
        full[c.name] = null;
      }
    }
    const readable = await this.p.access.readableFields(s, table, row);
    const out: Row = {};
    for (const k of Object.keys(full)) if (readable.has(k)) out[k] = full[k];
    const canUpdate = await this.p.access.canRow(s, table, 'update', row);
    out._access = {
      update: canUpdate,
      delete: await this.p.access.canRow(s, table, 'delete', row),
      write: canUpdate ? [...(await this.p.access.writableFields(s, table, 'update', row))] : [],
    };
    const refs: Record<string, string | null> = {};
    for (const f of def.fields) {
      if (f.type === 'reference' && readable.has(f.name) && row[f.name]) {
        refs[f.name] = await this.displayName(s, f.ref!, String(row[f.name]), cache);
      }
    }
    out._refs = refs;
    return out;
  }

  /** Display name of a record, only if the user may see that record and its display field. */
  async displayName(s: Subject, table: string, id: string, cache: NameCache = new Map()): Promise<string | null> {
    const key = `${table}:${id}`;
    if (cache.has(key)) return cache.get(key)!;
    let name: string | null = null;
    const def = this.p.schema.get(table);
    const target = def.display ? await this.load(table, id) : undefined;
    if (
      target &&
      (await this.p.access.canRow(s, table, 'read', target)) &&
      (await this.p.access.readableFields(s, table, target)).has(def.display!)
    ) {
      name = target[def.display!] === null ? null : String(target[def.display!]);
    }
    cache.set(key, name);
    return name;
  }
}
