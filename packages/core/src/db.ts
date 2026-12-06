// SPDX-License-Identifier: AGPL-3.0-or-later
// Storage layer. All SQL goes through Store, which is asynchronous and runs on a database driver (db/types.ts).
// SQL is written once with `?` placeholders and "double-quoted" identifiers; the driver's dialect (db/dialects.ts)
// translates it. Transactions follow the async call chain through AsyncLocalStorage, so every query inside
// transaction(fn), including queries in hooks, runs on the transaction's connection.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { FieldDef, Row, SchemaRegistry, TableDef } from './schema.ts';
import { ValidationError } from './errors.ts';
import { q, type Dialect, type TableSpec } from './db/dialects.ts';
import { isRetryable, type DbDriver, type PooledConnection, type QueryResult, type SqlValue } from './db/types.ts';
import { INTERNAL_TABLES } from './db/internal.ts';
import { openDriver, type DbOptions } from './db/connect.ts';

export type { SqlValue, QueryResult, DbDriver, DbConnection, PooledConnection } from './db/types.ts';
export type { Dialect, ColumnKind, ColumnSpec, IndexSpec, TableSpec } from './db/dialects.ts';
export { q, escapeLike, sqliteDialect, postgresDialect, mysqlDialect } from './db/dialects.ts';
export { SqliteDriver } from './db/sqlite.ts';
export { dbConfigFromEnv, dbKind, openDriver, type DbConfig, type DbOptions } from './db/connect.ts';
export { isRetryable } from './db/types.ts';
export type { RetryableError } from './db/types.ts';

/**
 * Largest value that Servry writes to an integer field: 2^53 - 1, the largest integer that JavaScript represents
 * exactly. RecordService refuses values outside ±MAX_INTEGER when it writes a field; values stored earlier stay as
 * they are until that field is written again.
 */
export const MAX_INTEGER = Number.MAX_SAFE_INTEGER;

/** Throws a ValidationError when an integer field is about to be written with a value outside ±MAX_INTEGER. */
export function checkIntegerRange(fields: FieldDef[], row: Row): void {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (f.type !== 'integer') continue;
    const v = toDb(f, row[f.name]);
    if (typeof v === 'number' && !Number.isSafeInteger(v)) {
      errors[f.name] = `'${f.label ?? f.name}' must be a whole number between -${MAX_INTEGER} and ${MAX_INTEGER}`;
    }
  }
  const keys = Object.keys(errors);
  if (keys.length) throw new ValidationError(errors[keys[0]], { fields: errors });
}

/** Converts a value to the storage format of a field type. */
export function toDb(field: FieldDef, value: unknown): SqlValue {
  if (value === undefined || value === null || value === '') {
    return field.type === 'string' || field.type === 'text' ? (value === '' ? '' : null) : null;
  }
  switch (field.type) {
    case 'boolean':
      return value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;
    case 'json':
      return JSON.stringify(value);
    case 'integer': {
      const n = Math.trunc(Number(value));
      if (Number.isNaN(n)) throw new ValidationError(`'${field.name}' must be a whole number`);
      return n;
    }
    case 'number': {
      const n = Number(value);
      if (Number.isNaN(n)) throw new ValidationError(`'${field.name}' must be a number`);
      return n;
    }
    case 'datetime': {
      const d = value instanceof Date ? value : new Date(String(value));
      if (Number.isNaN(d.getTime())) throw new ValidationError(`'${field.name}' is not a valid date/time`);
      return d.toISOString();
    }
    case 'date': {
      const s = String(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ValidationError(`'${field.name}' must be a date (YYYY-MM-DD)`);
      return s;
    }
    default:
      return String(value);
  }
}

/** Converts a stored value back to the JavaScript value. */
export function fromDb(field: FieldDef, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (field.type) {
    case 'boolean':
      return value === 1 || value === 1n || value === true;
    case 'json':
      try {
        return JSON.parse(String(value));
      } catch {
        return null;
      }
    case 'integer':
    case 'number':
      return Number(value);
    default:
      return value;
  }
}

export function rowFromDb(def: TableDef, raw: Row): Row {
  const out: Row = {};
  for (const f of def.fields) out[f.name] = fromDb(f, raw[f.name]);
  return out;
}

/** A retryable error (serialization conflict, deadlock) is retried this many times at the outermost level. */
export const MAX_TRANSACTION_RETRIES = 3;

interface Frame {
  conn: PooledConnection;
  depth: number;
  /** Savepoint counter, shared by all frames of one transaction. */
  savepoints: { n: number };
  /**
   * Everything issued in this frame (its own queries and its nested transactions) runs strictly in issue order.
   * A nested transaction therefore never overlaps with a query of its parent: rolling back the savepoint can
   * only undo the nested part, never a write that belongs to the parent. Consequence: code inside a nested
   * transaction must not wait for a parent query that was issued after the nested transaction started.
   */
  queue: Promise<unknown>;
  /** Set once the frame has committed, released or rolled back; later queries are refused. */
  closed: boolean;
}

const newFrame = (conn: PooledConnection, depth: number, savepoints: { n: number }): Frame => ({
  conn,
  depth,
  savepoints,
  queue: Promise.resolve(),
  closed: false,
});

export class Store {
  readonly driver: DbDriver;
  readonly dialect: Dialect;
  private tx = new AsyncLocalStorage<Frame>();

  constructor(driver: DbDriver) {
    this.driver = driver;
    this.dialect = driver.dialect;
  }

  /**
   * Opens a store for a connection string: postgres://..., mysql://..., sqlite:path, a SQLite file path or
   * ':memory:'. See db/connect.ts.
   */
  static open(db = ':memory:', options: DbOptions = {}): Store {
    return new Store(openDriver(db, options));
  }

  /** True while the current async call chain runs inside transaction(). */
  inTransaction(): boolean {
    return this.tx.getStore() !== undefined;
  }

  async query(sql: string, params: SqlValue[] = []): Promise<QueryResult> {
    const text = this.dialect.sql(sql);
    const frame = this.tx.getStore();
    if (frame) return this.enqueue(frame, () => frame.conn.query(text, params));
    const conn = await this.driver.acquire();
    try {
      return await conn.query(text, params);
    } finally {
      conn.release();
    }
  }

  /** Runs op after everything issued earlier in the same frame has settled. */
  private enqueue<T>(frame: Frame, op: () => Promise<T>): Promise<T> {
    if (frame.closed) return Promise.reject(new Error('Query issued after its transaction ended; await it inside the transaction'));
    const result = frame.queue.then(op, op);
    frame.queue = result.catch(() => undefined);
    return result;
  }

  /** Waits until everything issued in the frame has settled, including work issued while waiting, then closes it. */
  private async drain(frame: Frame): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = frame.queue;
      await seen;
    } while (seen !== frame.queue);
    frame.closed = true;
  }

  async all(sql: string, params: SqlValue[] = []): Promise<Row[]> {
    return (await this.query(sql, params)).rows;
  }

  async get(sql: string, params: SqlValue[] = []): Promise<Row | undefined> {
    return (await this.query(sql, params)).rows[0];
  }

  async run(sql: string, params: SqlValue[] = []): Promise<QueryResult> {
    return this.query(sql, params);
  }

  /** Runs one statement without parameters (DDL). */
  async exec(sql: string): Promise<void> {
    await this.query(sql);
  }

  /** Applies the driver's persistent settings, such as WAL on SQLite; see DbDriver.prepareForWrites. */
  async prepareForWrites(): Promise<void> {
    await this.driver.prepareForWrites?.();
  }

  async ping(): Promise<void> {
    await this.get('SELECT 1 AS ok');
  }

  /**
   * Runs fn while holding a named lock in the database, so that several Servry processes on the same database do
   * fn one at a time (for example migrations at start-up). The lock lives on one dedicated connection, so the
   * pool needs at least two connections; fn uses the others. Waits up to timeoutMs for the lock, polling, and
   * calls onWait once when it has to wait. SQLite runs fn directly: one process writes to a SQLite file.
   */
  async withLock<T>(name: string, fn: () => Promise<T>, opts: { timeoutMs?: number; pollMs?: number; onWait?: () => void } = {}): Promise<T> {
    if (this.dialect.name === 'sqlite') return fn();
    const conn = await this.driver.acquire();
    const db = { query: (sql: string, params: SqlValue[] = []) => conn.query(this.dialect.sql(sql), params) };
    try {
      const deadline = Date.now() + (opts.timeoutMs ?? 600_000);
      let waited = false;
      while (!(await this.dialect.tryLock(db, name))) {
        if (!waited) opts.onWait?.();
        waited = true;
        if (Date.now() > deadline) throw new Error(`Timed out waiting for the database lock '${name}'`);
        await new Promise((done) => setTimeout(done, opts.pollMs ?? 500));
      }
      try {
        return await fn();
      } finally {
        await this.dialect.unlock(db, name);
      }
    } finally {
      conn.release();
    }
  }

  async close(): Promise<void> {
    await this.driver.close();
  }

  /**
   * Runs fn in a transaction. Every query in fn, including queries in hooks it calls, uses the same connection.
   * A nested call becomes a savepoint, so a failing nested part only rolls back its own changes. A retryable
   * error is retried at the outermost level, up to MAX_TRANSACTION_RETRIES times; fn may therefore run again.
   */
  async transaction<T>(fn: () => T | Promise<T>): Promise<T> {
    const parent = this.tx.getStore();
    if (parent) return this.nested(parent, fn);
    for (let attempt = 0; ; attempt++) {
      const conn = await this.driver.acquire();
      try {
        return await this.outermost(conn, fn);
      } catch (err) {
        if (!isRetryable(err) || attempt >= MAX_TRANSACTION_RETRIES) throw err;
      } finally {
        conn.release();
      }
    }
  }

  private async outermost<T>(conn: PooledConnection, fn: () => T | Promise<T>): Promise<T> {
    await conn.query('BEGIN');
    const frame = newFrame(conn, 0, { n: 0 });
    let result: T;
    try {
      result = await this.tx.run(frame, fn);
      await this.drain(frame);
      await conn.query('COMMIT');
    } catch (err) {
      // Let work that fn started but did not await settle first, so nothing runs after the rollback.
      await this.drain(frame);
      await conn.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
    return result;
  }

  private nested<T>(parent: Frame, fn: () => T | Promise<T>): Promise<T> {
    return this.enqueue(parent, async () => {
      const sp = `sp_${++parent.savepoints.n}`;
      await parent.conn.query(`SAVEPOINT ${sp}`);
      const frame = newFrame(parent.conn, parent.depth + 1, parent.savepoints);
      try {
        const result = await this.tx.run(frame, fn);
        await this.drain(frame);
        await parent.conn.query(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        await this.drain(frame);
        await parent.conn.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        await parent.conn.query(`RELEASE SAVEPOINT ${sp}`);
        throw err;
      }
    });
  }

  /** Increments a named sequence (e.g. case numbers) and returns the new value. */
  nextSequence(name: string): Promise<number> {
    return this.transaction(() => this.dialect.nextSequence(this, name));
  }

  /** Creates an internal table from abstract column kinds, adding missing columns and indexes. */
  async ensureTable(spec: TableSpec): Promise<void> {
    const cols = spec.columns.map((c) => this.dialect.column(c));
    if (spec.primaryKey?.length) cols.push(`PRIMARY KEY (${spec.primaryKey.map(q).join(', ')})`);
    await this.exec(this.dialect.createTable(spec.name, cols));
    const existing = await this.dialect.columns(this, spec.name);
    for (const c of spec.columns) {
      if (!existing.has(c.name)) await this.exec(`ALTER TABLE ${q(spec.name)} ADD COLUMN ${this.dialect.column(c)}`);
    }
    const indexes = await this.dialect.indexes(this, spec.name);
    for (const ix of spec.indexes ?? []) {
      if (indexes.has(ix.name)) continue;
      const types = ix.columns.map((c) => this.dialect.column(spec.columns.find((s) => s.name === c)!).replace(/^["`][^"`]*["`] /, ''));
      await this.exec(this.dialect.createIndex(ix.name, spec.name, ix.columns, types));
    }
  }

  /**
   * Creates tables and columns from the schema (only adds, never removes) and the internal tables.
   * Fields used in access policies get an index automatically, so filtered lists stay fast.
   */
  async migrate(schema: SchemaRegistry, indexHints: Map<string, Set<string>>): Promise<void> {
    for (const t of schema.all()) {
      const indexed = new Set<string>(t.fields.filter((f) => f.type === 'reference').map((f) => f.name));
      for (const f of indexHints.get(t.name) ?? []) indexed.add(f);
      indexed.add('created_at');
      indexed.delete('id');
      const type = (f: FieldDef) => this.dialect.fieldType(f, f.name === 'id' || indexed.has(f.name));
      const fieldTypes = new Map(t.fields.map((f) => [f.name, type(f)]));
      const cols = t.fields.map((f) => `${q(f.name)} ${type(f)}${f.name === 'id' ? ' PRIMARY KEY' : ''}`);
      await this.exec(this.dialect.createTable(t.name, cols));
      const existing = await this.dialect.columns(this, t.name);
      for (const f of t.fields) {
        if (!existing.has(f.name)) await this.exec(`ALTER TABLE ${q(t.name)} ADD COLUMN ${q(f.name)} ${type(f)}`);
      }
      const indexes = await this.dialect.indexes(this, t.name);
      for (const f of indexed) {
        const name = `ix_${t.name}_${f}`;
        if (!indexes.has(name)) await this.exec(this.dialect.createIndex(name, t.name, [f], [fieldTypes.get(f) ?? '']));
      }
    }
    for (const spec of INTERNAL_TABLES) await this.ensureTable(spec);
  }
}
