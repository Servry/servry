// SPDX-License-Identifier: AGPL-3.0-or-later
// SQLite driver on Node's built-in node:sqlite. SQLite has one writer, so the driver keeps a single connection
// behind a mutex: whoever acquires it (a single query or a whole transaction) has it alone until release().
// Without that, concurrent requests would run inside each other's transaction.

import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Row } from '../schema.ts';
import { sqliteDialect, type Dialect } from './dialects.ts';
import type { DbDriver, PooledConnection, QueryResult, SqlValue } from './types.ts';

/** SQLITE_BUSY and SQLITE_LOCKED: another process holds the database; the transaction can be retried. */
const RETRYABLE_CODES = new Set([5, 6]);

function wrap(err: unknown): unknown {
  const code = (err as { errcode?: unknown })?.errcode;
  if (typeof code === 'number' && RETRYABLE_CODES.has(code & 0xff)) {
    (err as { retryable?: boolean }).retryable = true;
  }
  return err;
}

export class SqliteDriver implements DbDriver<Dialect> {
  readonly dialect: Dialect = sqliteDialect;
  private db: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private held = false;
  private waiters: Array<() => void> = [];
  private closed = false;

  private readonly path: string;
  private readonly readOnly: boolean;

  /**
   * Opening changes nothing in the file. The WAL journal mode, which is stored in the file, is set by
   * prepareForWrites(). With readOnly, the file is opened read-only.
   */
  constructor(path = ':memory:', opts: { readOnly?: boolean } = {}) {
    this.path = path;
    this.readOnly = !!opts.readOnly;
    this.db = new DatabaseSync(path, { readOnly: this.readOnly });
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  async prepareForWrites(): Promise<void> {
    if (this.path === ':memory:' || this.readOnly) return;
    const conn = await this.acquire();
    try {
      await conn.query('PRAGMA journal_mode = WAL');
    } finally {
      conn.release();
    }
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      // Policy filters produce variable SQL (length of IN lists); keep the cache bounded.
      if (this.cache.size >= 500) this.cache.clear();
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  private run(sql: string, params: SqlValue[]): QueryResult {
    // A deferred BEGIN takes the write lock only at the first write. In WAL mode, when another process (such as
    // `cli.ts create-admin` next to a running server) wrote in between, that upgrade fails at once with
    // SQLITE_BUSY and busy_timeout does not help. BEGIN IMMEDIATE takes the write lock up front and waits for it.
    if (sql === 'BEGIN' && !this.readOnly) sql = 'BEGIN IMMEDIATE';
    try {
      const s = this.stmt(sql);
      if (s.columns().length) return { rows: s.all(...params) as Row[], affected: 0 };
      const r = s.run(...params);
      return { rows: [], affected: Number(r.changes), insertId: Number(r.lastInsertRowid) };
    } catch (err) {
      throw wrap(err);
    }
  }

  acquire(): Promise<PooledConnection> {
    if (this.closed) return Promise.reject(new Error('The database is closed'));
    return new Promise((resolve) => {
      const grant = () => {
        this.held = true;
        let released = false;
        resolve({
          query: async (sql, params = []) => {
            if (released) throw new Error('Connection used after release()');
            return this.run(sql, params);
          },
          release: () => {
            if (released) return;
            released = true;
            const next = this.waiters.shift();
            if (next) next();
            else this.held = false;
          },
        });
      };
      if (!this.held) grant();
      else this.waiters.push(grant);
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.cache.clear();
    this.db.close();
  }
}
