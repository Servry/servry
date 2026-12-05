// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract between the storage layer (Store) and a database driver. The SQLite driver implements it here;
// the PostgreSQL and MySQL clients (db/postgres, db/mysql) implement the same shape.

import type { Row } from '../schema.ts';
import type { Dialect } from './dialects.ts';

export type SqlValue = string | number | bigint | null | Uint8Array;

export interface QueryResult {
  rows: Row[];
  /** Rows changed by INSERT, UPDATE or DELETE. */
  affected: number;
  /** Generated key of the last inserted row, where the database reports one. */
  insertId?: number;
}

export interface DbConnection {
  query(sql: string, params?: SqlValue[]): Promise<QueryResult>;
}

/** A connection borrowed from a driver. Whoever holds it has it alone until release(). */
export interface PooledConnection extends DbConnection {
  release(): void;
}

export interface DbDriver<D = Dialect> {
  readonly dialect: D;
  acquire(): Promise<PooledConnection>;
  close(): Promise<void>;
  /**
   * Applies persistent database settings (SQLite: the WAL journal mode). Platform.create calls it only after the
   * migration registry accepted the database, so a database that Servry refuses is left exactly as it was.
   */
  prepareForWrites?(): Promise<void>;
}

/** An error the driver marks as safe to retry as a whole transaction (serialization conflict, deadlock, busy). */
export interface RetryableError extends Error {
  retryable: true;
}

export const isRetryable = (err: unknown): err is RetryableError =>
  typeof err === 'object' && err !== null && (err as { retryable?: unknown }).retryable === true;
