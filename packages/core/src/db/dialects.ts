// SPDX-License-Identifier: AGPL-3.0-or-later
// A dialect holds everything that differs between SQL databases. Servry's own SQL is written once, with `?`
// placeholders and "double-quoted" identifiers; the dialect translates it and supplies the few statements that
// have no portable form (column types, introspection, upserts). Only SQLite is complete here; PostgreSQL and
// MySQL follow in T04 by adding an implementation of this interface.

import type { FieldDef, FieldType } from '../schema.ts';
import type { DbConnection } from './types.ts';

/** Abstract column kinds for Servry's internal tables (_timeline, _sequence, _outbox, _lease). */
export type ColumnKind = 'autoid' | 'key' | 'text' | 'bigint' | 'bool' | 'double';

export interface ColumnSpec {
  name: string;
  kind: ColumnKind;
  notNull?: boolean;
  /** Literal default (number, or a string that the dialect quotes). */
  default?: string | number;
}

export interface IndexSpec {
  name: string;
  columns: string[];
}

export interface TableSpec {
  name: string;
  columns: ColumnSpec[];
  /** Primary key columns; a column of kind 'autoid' is the primary key on its own. */
  primaryKey?: string[];
  indexes?: IndexSpec[];
}

export interface Dialect {
  readonly name: 'sqlite' | 'postgres' | 'mysql';
  /** Translates SQL written with `?` placeholders and "identifiers" into this dialect. */
  sql(text: string): string;
  /** Column type of a schema field. `key` is true for the primary key and indexed columns. */
  fieldType(field: FieldDef, key: boolean): string;
  /** Column definition (type plus constraints) of an internal-table column. */
  column(spec: ColumnSpec): string;
  /**
   * Case-insensitive "contains" match of a column against one parameter. The parameter is `%text%` with
   * `!`, `%` and `_` escaped by `!` (see escapeLike), which works in every dialect.
   */
  containsInsensitive(column: string): string;
  /** Names of the existing columns of a table (empty when the table does not exist). */
  columns(db: DbConnection, table: string): Promise<Set<string>>;
  /** Names of the existing indexes of a table. */
  indexes(db: DbConnection, table: string): Promise<Set<string>>;
  /** CREATE INDEX statement; the store only runs it when indexes() does not list the name yet. */
  createIndex(name: string, table: string, columns: string[]): string;
  /** INSERT that silently skips rows whose `conflict` columns already exist. */
  insertIgnore(table: string, columns: string[], conflict: string[]): string;
  /** Increments the named sequence in "_sequence" and returns the new value. Runs inside a transaction. */
  nextSequence(db: DbConnection, name: string): Promise<number>;
}

/** Quotes an identifier. Names are validated earlier against ^[a-z_][a-z0-9_]*$. */
export const q = (name: string): string => `"${name}"`;

/** Escapes text for use in a LIKE pattern with ESCAPE '!'. */
export const escapeLike = (s: string): string => s.replace(/[!%_]/g, (m) => `!${m}`);

const literal = (v: string | number): string => (typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

const SQLITE_FIELD_TYPES: Record<FieldType, string> = {
  string: 'TEXT',
  text: 'TEXT',
  choice: 'TEXT',
  reference: 'TEXT',
  datetime: 'TEXT',
  date: 'TEXT',
  json: 'TEXT',
  integer: 'INTEGER',
  boolean: 'INTEGER',
  number: 'REAL',
};

const SQLITE_KINDS: Record<ColumnKind, string> = {
  autoid: 'INTEGER PRIMARY KEY AUTOINCREMENT',
  key: 'TEXT',
  text: 'TEXT',
  bigint: 'INTEGER',
  bool: 'INTEGER',
  double: 'REAL',
};

export const sqliteDialect: Dialect = {
  name: 'sqlite',
  sql: (text) => text,
  fieldType: (field) => SQLITE_FIELD_TYPES[field.type],
  column: (spec) =>
    `${q(spec.name)} ${SQLITE_KINDS[spec.kind]}${spec.notNull && spec.kind !== 'autoid' ? ' NOT NULL' : ''}` +
    (spec.default !== undefined ? ` DEFAULT ${literal(spec.default)}` : ''),
  // LIKE in SQLite is already case-insensitive for ASCII.
  containsInsensitive: (column) => `${column} LIKE ? ESCAPE '!'`,
  async columns(db, table) {
    const { rows } = await db.query(`SELECT "name" FROM pragma_table_info(?)`, [table]);
    return new Set(rows.map((r) => String(r.name)));
  },
  async indexes(db, table) {
    const { rows } = await db.query(`SELECT "name" FROM pragma_index_list(?)`, [table]);
    return new Set(rows.map((r) => String(r.name)));
  },
  createIndex: (name, table, columns) => `CREATE INDEX IF NOT EXISTS ${q(name)} ON ${q(table)} (${columns.map(q).join(', ')})`,
  insertIgnore: (table, columns, conflict) =>
    `INSERT INTO ${q(table)} (${columns.map(q).join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ` +
    `ON CONFLICT (${conflict.map(q).join(', ')}) DO NOTHING`,
  async nextSequence(db, name) {
    const { rows } = await db.query(
      `INSERT INTO "_sequence" ("name", "value") VALUES (?, 1) ON CONFLICT ("name") DO UPDATE SET "value" = "value" + 1 RETURNING "value"`,
      [name],
    );
    return Number(rows[0].value);
  },
};
