// SPDX-License-Identifier: AGPL-3.0-or-later
// Chooses the database driver for a connection string:
//   postgres://user@host:5432/db?sslmode=verify-full   PostgreSQL (db/postgres)
//   mysql://user@host:3306/db?ssl-mode=verify-identity MySQL (db/mysql)
//   sqlite:path, a file path or :memory:               SQLite (node:sqlite)
// Passwords never go in the URL: they come from options, SERVRY_DB_PASSWORD or SERVRY_DB_PASSWORD_FILE.

import { readFileSync } from 'node:fs';
import { mysqlDialect, postgresDialect, type Dialect } from './dialects.ts';
import { createMysqlDriver } from './mysql/index.ts';
import { createPostgresDriver } from './postgres/index.ts';
import { SqliteDriver } from './sqlite.ts';
import type { DbDriver } from './types.ts';

export interface DbOptions {
  /** Password for PostgreSQL or MySQL. */
  password?: string;
  /** PEM content of a CA that signed the database server's certificate, in addition to the system CAs. */
  ca?: string;
  /** Largest number of connections in the pool (PostgreSQL and MySQL). */
  max?: number;
  /**
   * SQLite only: open the file read-only and leave its settings (such as the journal mode) as they are. Used by
   * read-only commands such as migrate-status. PostgreSQL and MySQL ignore it; those commands only read.
   */
  readOnly?: boolean;
}

/** Database settings from the environment, as used by the server and the CLI. */
export interface DbConfig {
  db: string;
  options: DbOptions;
}

const readSecret = (path: string, name: string): string => {
  try {
    return readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  } catch {
    // Do not repeat the path or the underlying error: both can reveal more than needed.
    throw new Error(`${name} cannot be read`);
  }
};

/**
 * Reads SERVRY_DB_URL (or SERVRY_DB, a SQLite path, for compatibility), and for PostgreSQL and MySQL also
 * SERVRY_DB_PASSWORD or SERVRY_DB_PASSWORD_FILE, and SERVRY_DB_CA_FILE.
 */
export function dbConfigFromEnv(env: NodeJS.ProcessEnv, fallback: string): DbConfig {
  const db = env.SERVRY_DB_URL || env.SERVRY_DB || fallback;
  const options: DbOptions = {};
  // SQLite needs no password or CA; ignoring them keeps a local SQLite run (such as the demo) independent of
  // database settings inherited from the shell.
  if (dbKind(db) === 'sqlite') return { db, options };
  if (env.SERVRY_DB_PASSWORD !== undefined && env.SERVRY_DB_PASSWORD_FILE) {
    throw new Error('Set SERVRY_DB_PASSWORD or SERVRY_DB_PASSWORD_FILE, not both');
  }
  if (env.SERVRY_DB_PASSWORD !== undefined) options.password = env.SERVRY_DB_PASSWORD;
  else if (env.SERVRY_DB_PASSWORD_FILE) options.password = readSecret(env.SERVRY_DB_PASSWORD_FILE, 'SERVRY_DB_PASSWORD_FILE');
  if (env.SERVRY_DB_CA_FILE) options.ca = readSecret(env.SERVRY_DB_CA_FILE, 'SERVRY_DB_CA_FILE');
  return { db, options };
}

/** Which database a connection string names. */
export function dbKind(db: string): Dialect['name'] {
  if (/^postgres(ql)?:\/\//i.test(db)) return 'postgres';
  if (/^mysql:\/\//i.test(db)) return 'mysql';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(db)) throw new Error('Unsupported database URL; use postgres://, mysql:// or sqlite:');
  return 'sqlite';
}

export function openDriver(db: string, options: DbOptions = {}): DbDriver {
  const kind = dbKind(db);
  if (kind === 'postgres') {
    return createPostgresDriver<Dialect>(db, postgresDialect, { password: options.password, ca: options.ca, max: options.max });
  }
  if (kind === 'mysql') {
    return createMysqlDriver<Dialect>(db, mysqlDialect, { password: options.password, ca: options.ca, max: options.max });
  }
  return new SqliteDriver(db.startsWith('sqlite:') ? db.slice('sqlite:'.length) : db, { readOnly: options.readOnly });
}
