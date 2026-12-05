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
import { SqliteDriver } from './db/sqlite.ts';
import { INTERNAL_TABLES } from './db/internal.ts';

export { isRetryable } from './db/types.ts';
export type { SqlValue, QueryResult, DbDriver, DbConnection, PooledConnection } from './db/types.ts';
export type { Dialect, ColumnKind, ColumnSpec, IndexSpec, TableSpec } from './db/dialects.ts';
export { q, escapeLike, sqliteDialect } from './db/dialects.ts';
export { SqliteDriver } from './db/sqlite.ts';

/** Zet een waarde om naar het opslagformaat van een veldtype. */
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
      if (Number.isNaN(n)) throw new ValidationError(`'${field.name}' moet een geheel getal zijn`);
      return n;
    }
    case 'number': {
      const n = Number(value);
      if (Number.isNaN(n)) throw new ValidationError(`'${field.name}' moet een getal zijn`);
      return n;
    }
    case 'datetime': {
      const d = value instanceof Date ? value : new Date(String(value));
      if (Number.isNaN(d.getTime())) throw new ValidationError(`'${field.name}' is geen geldige datum/tijd`);
      return d.toISOString();
    }
    case 'date': {
      const s = String(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ValidationError(`'${field.name}' moet een datum zijn (JJJJ-MM-DD)`);
      return s;
    }
    default:
      return String(value);
  }
}

/** Zet een opgeslagen waarde terug naar de JavaScript-waarde. */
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
  closed: boolean;
  /** Savepoint counter, shared by all frames of one transaction. */
  savepoints: { n: number };
  /** Queries and child savepoints share one queue per frame. */
  tail: Promise<unknown>;
}

function enqueue<T>(frame: Frame, work: () => Promise<T>): Promise<T> {
  if (frame.closed) return Promise.reject(new Error('Transaction scope has ended'));
  const result = frame.tail.then(work);
  frame.tail = result.catch(() => undefined);
  return result;
}

export class Store {
  readonly driver: DbDriver;
  readonly dialect: Dialect;
  private tx = new AsyncLocalStorage<Frame>();

  constructor(driver: DbDriver) {
    this.driver = driver;
    this.dialect = driver.dialect;
  }

  /** Opens a store for a file path or ':memory:' (SQLite). Database URLs follow with T04. */
  static open(db = ':memory:'): Store {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(db)) {
      throw new Error('Database URLs are not supported yet; use a SQLite file path or :memory:');
    }
    return new Store(new SqliteDriver(db));
  }

  /** True while the current async call chain runs inside transaction(). */
  inTransaction(): boolean {
    return this.tx.getStore()?.closed === false;
  }

  async query(sql: string, params: SqlValue[] = []): Promise<QueryResult> {
    const text = this.dialect.sql(sql);
    const frame = this.tx.getStore();
    if (frame) return enqueue(frame, () => frame.conn.query(text, params));
    const conn = await this.driver.acquire();
    try {
      return await conn.query(text, params);
    } finally {
      conn.release();
    }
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

  async ping(): Promise<void> {
    await this.get('SELECT 1 AS ok');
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

  private async runFrame<T>(frame: Frame, fn: () => T | Promise<T>): Promise<T> {
    try {
      return await this.tx.run(frame, fn);
    } finally {
      frame.closed = true;
      await frame.tail;
    }
  }

  private async outermost<T>(conn: PooledConnection, fn: () => T | Promise<T>): Promise<T> {
    await conn.query('BEGIN');
    const frame: Frame = { conn, closed: false, savepoints: { n: 0 }, tail: Promise.resolve() };
    let result: T;
    try {
      result = await this.runFrame(frame, fn);
      await conn.query('COMMIT');
    } catch (err) {
      await conn.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
    return result;
  }

  private nested<T>(parent: Frame, fn: () => T | Promise<T>): Promise<T> {
    return enqueue(parent, async () => {
      const sp = `sp_${++parent.savepoints.n}`;
      await parent.conn.query(`SAVEPOINT ${sp}`);
      const frame: Frame = { conn: parent.conn, closed: false, savepoints: parent.savepoints, tail: Promise.resolve() };
      try {
        const result = await this.runFrame(frame, fn);
        await parent.conn.query(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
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
    await this.exec(`CREATE TABLE IF NOT EXISTS ${q(spec.name)} (${cols.join(', ')})`);
    const existing = await this.dialect.columns(this, spec.name);
    for (const c of spec.columns) {
      if (!existing.has(c.name)) await this.exec(`ALTER TABLE ${q(spec.name)} ADD COLUMN ${this.dialect.column(c)}`);
    }
    const indexes = await this.dialect.indexes(this, spec.name);
    for (const ix of spec.indexes ?? []) {
      if (!indexes.has(ix.name)) await this.exec(this.dialect.createIndex(ix.name, spec.name, ix.columns));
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
      const cols = t.fields.map((f) => `${q(f.name)} ${type(f)}${f.name === 'id' ? ' PRIMARY KEY' : ''}`);
      await this.exec(`CREATE TABLE IF NOT EXISTS ${q(t.name)} (${cols.join(', ')})`);
      const existing = await this.dialect.columns(this, t.name);
      for (const f of t.fields) {
        if (!existing.has(f.name)) await this.exec(`ALTER TABLE ${q(t.name)} ADD COLUMN ${q(f.name)} ${type(f)}`);
      }
      const indexes = await this.dialect.indexes(this, t.name);
      for (const f of indexed) {
        const name = `ix_${t.name}_${f}`;
        if (!indexes.has(name)) await this.exec(this.dialect.createIndex(name, t.name, [f]));
      }
    }
    for (const spec of INTERNAL_TABLES) await this.ensureTable(spec);
  }
}
