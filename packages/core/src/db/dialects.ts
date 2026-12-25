// SPDX-License-Identifier: AGPL-3.0-or-later
// A dialect holds everything that differs between SQL databases. Servry's own SQL is written once, with `?`
// placeholders and "double-quoted" identifiers; the dialect translates it and supplies the few statements that
// have no portable form (column types, introspection, upserts). There is one implementation per database:
// SQLite, PostgreSQL and MySQL. All three must give the same answers, in particular for comparisons and sorting
// of text, because the access-control model evaluates the same policy in SQL and in JavaScript.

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
  /** CREATE TABLE IF NOT EXISTS statement for already rendered column definitions. */
  createTable(table: string, definitions: string[]): string;
  /** Sort term for ORDER BY. NULL sorts first in ascending order and last in descending order, as in SQLite. */
  orderBy(expr: string, direction: 'ASC' | 'DESC'): string;
  /**
   * Suffix for a SELECT inside a transaction that locks the rows it reads until the transaction ends, and reads
   * their latest committed version. Empty for SQLite, where a transaction holds the write lock from the start.
   */
  readonly forUpdate: string;
  /**
   * Case-insensitive "contains" match of a column against one parameter. The parameter is `%text%` with
   * `!`, `%` and `_` escaped by `!` (see escapeLike), which works in every dialect.
   */
  containsInsensitive(column: string): string;
  // The methods below that take `db` receive the Store, which runs every statement through sql() first.

  /** Names of the existing columns of a table (empty when the table does not exist). */
  columns(db: DbConnection, table: string): Promise<Set<string>>;
  /** Names of the existing indexes of a table. */
  indexes(db: DbConnection, table: string): Promise<Set<string>>;
  /**
   * CREATE INDEX statement; the store only runs it when indexes() does not list the name yet. `types` holds the
   * column type of each column as fieldType() or column() rendered it, for databases that need a prefix length.
   */
  createIndex(name: string, table: string, columns: string[], types?: string[]): string;
  /** INSERT that silently skips rows whose `conflict` columns already exist. */
  insertIgnore(table: string, columns: string[], conflict: string[]): string;
  /** Increments the named sequence in "_sequence" and returns the new value. Runs inside a transaction. */
  nextSequence(db: DbConnection, name: string): Promise<number>;
  /**
   * Tries to take the named session lock on this connection without waiting (pg_try_advisory_lock, GET_LOCK).
   * The lock is scoped to the database (and in PostgreSQL to the schema), held until unlock() or until the
   * connection closes. SQLite has no such lock and always succeeds: one process writes to a SQLite file.
   */
  tryLock(db: DbConnection, name: string): Promise<boolean>;
  unlock(db: DbConnection, name: string): Promise<void>;
}

/** Quotes an identifier. Names are validated earlier against ^[a-z_][a-z0-9_]*$. */
export const q = (name: string): string => `"${name}"`;

/** Escapes text for use in a LIKE pattern with ESCAPE '!'. */
export const escapeLike = (s: string): string => s.replace(/[!%_]/g, (m) => `!${m}`);

const literal = (v: string | number): string => (typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

const columnDef = (spec: ColumnSpec, kinds: Record<ColumnKind, string>, quote: (name: string) => string): string =>
  `${quote(spec.name)} ${kinds[spec.kind]}${spec.notNull && spec.kind !== 'autoid' ? ' NOT NULL' : ''}` +
  (spec.default !== undefined ? ` DEFAULT ${literal(spec.default)}` : '');

/**
 * Applies `replace` to every part of SQL text outside string literals ('...', with '' as an escaped quote).
 * Servry's SQL never puts `?` or `"` inside a literal on purpose, but literals are skipped so it stays correct.
 */
function outsideLiterals(text: string, replace: (part: string) => string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("'", i);
    if (start < 0) {
      out += replace(text.slice(i));
      break;
    }
    out += replace(text.slice(i, start));
    let end = start + 1;
    for (;;) {
      end = text.indexOf("'", end);
      if (end < 0) throw new Error('Unterminated string literal in SQL');
      if (text[end + 1] === "'") end += 2;
      else break;
    }
    out += text.slice(start, end + 1);
    i = end + 1;
  }
  return out;
}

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
  column: (spec) => columnDef(spec, SQLITE_KINDS, q),
  createTable: (table, definitions) => `CREATE TABLE IF NOT EXISTS ${q(table)} (${definitions.join(', ')})`,
  forUpdate: '',
  orderBy: (expr, direction) => `${expr} ${direction}`,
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
  tryLock: async () => true,
  unlock: async () => undefined,
};

// PostgreSQL ------------------------------------------------------------------------------------------------

/**
 * Text columns use the "C" collation: byte order, like SQLite's BINARY collation and close to JavaScript's string
 * comparison. With a linguistic collation, `<` and ORDER BY in SQL would disagree with the policy evaluation in
 * JavaScript.
 */
const PG_TEXT = 'TEXT COLLATE "C"';

const PG_FIELD_TYPES: Record<FieldType, string> = {
  string: PG_TEXT,
  text: PG_TEXT,
  choice: PG_TEXT,
  reference: PG_TEXT,
  datetime: PG_TEXT,
  date: PG_TEXT,
  json: PG_TEXT,
  integer: 'BIGINT',
  boolean: 'SMALLINT',
  number: 'DOUBLE PRECISION',
};

const PG_KINDS: Record<ColumnKind, string> = {
  autoid: 'BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY',
  key: PG_TEXT,
  text: PG_TEXT,
  bigint: 'BIGINT',
  bool: 'SMALLINT',
  double: 'DOUBLE PRECISION',
};

export const postgresDialect: Dialect = {
  name: 'postgres',
  sql(text) {
    let n = 0;
    return outsideLiterals(text, (part) => part.replace(/\?/g, () => `$${++n}`));
  },
  fieldType: (field) => PG_FIELD_TYPES[field.type],
  column: (spec) => columnDef(spec, PG_KINDS, q),
  createTable: (table, definitions) => `CREATE TABLE IF NOT EXISTS ${q(table)} (${definitions.join(', ')})`,
  forUpdate: ' FOR UPDATE',
  orderBy: (expr, direction) => `${expr} ${direction} NULLS ${direction === 'ASC' ? 'FIRST' : 'LAST'}`,
  containsInsensitive: (column) => `${column} ILIKE ? ESCAPE '!'`,
  async columns(db, table) {
    const { rows } = await db.query(
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?`,
      [table],
    );
    return new Set(rows.map((r) => String(r.name)));
  },
  async indexes(db, table) {
    const { rows } = await db.query(
      `SELECT indexname AS name FROM pg_catalog.pg_indexes WHERE schemaname = current_schema() AND tablename = ?`,
      [table],
    );
    return new Set(rows.map((r) => String(r.name)));
  },
  createIndex: (name, table, columns) => `CREATE INDEX IF NOT EXISTS ${q(name)} ON ${q(table)} (${columns.map(q).join(', ')})`,
  insertIgnore: (table, columns, conflict) =>
    `INSERT INTO ${q(table)} (${columns.map(q).join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ` +
    `ON CONFLICT (${conflict.map(q).join(', ')}) DO NOTHING`,
  async nextSequence(db, name) {
    const { rows } = await db.query(
      `INSERT INTO "_sequence" ("name", "value") VALUES (?, 1) ` +
        `ON CONFLICT ("name") DO UPDATE SET "value" = "_sequence"."value" + 1 RETURNING "value"`,
      [name],
    );
    return Number(rows[0].value);
  },
  async tryLock(db, name) {
    const { rows } = await db.query('SELECT pg_try_advisory_lock(hashtext(?), hashtext(current_schema())) AS ok', [name]);
    return rows[0].ok === true || rows[0].ok === 't' || rows[0].ok === 1;
  },
  async unlock(db, name) {
    await db.query('SELECT pg_advisory_unlock(hashtext(?), hashtext(current_schema())) AS ok', [name]);
  },
};

// MySQL -----------------------------------------------------------------------------------------------------

/**
 * Tables use utf8mb4 with the binary collation utf8mb4_0900_bin (MySQL 8.0.17 and newer). MySQL's default collations
 * compare case-insensitively, so 'Open' = 'open' would be true in SQL and false in the JavaScript policy evaluation.
 * The older utf8mb4_bin is binary too, but pads with spaces: there 'X1' = 'X1 ' is true, so an external id or a
 * primary key with a trailing space would match another one. utf8mb4_0900_bin does not pad (NO PAD), like
 * SQLite, PostgreSQL and JavaScript.
 */
const MYSQL_COLLATION = 'utf8mb4_0900_bin';
const MYSQL_TABLE_OPTIONS = `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${MYSQL_COLLATION}`;

/** Short text that can be a key or be indexed in full: 191 characters of utf8mb4 fit in an index. */
const MYSQL_SHORT = 'VARCHAR(191)';
const MYSQL_LONG = 'LONGTEXT';
/** Prefix length (in characters) for an index on a LONGTEXT column. */
const MYSQL_PREFIX = 191;

const MYSQL_FIELD_TYPES: Record<FieldType, string> = {
  string: MYSQL_LONG,
  text: MYSQL_LONG,
  choice: MYSQL_SHORT,
  reference: MYSQL_SHORT,
  datetime: MYSQL_SHORT,
  date: MYSQL_SHORT,
  json: MYSQL_LONG,
  integer: 'BIGINT',
  boolean: 'SMALLINT',
  number: 'DOUBLE',
};

const MYSQL_KINDS: Record<ColumnKind, string> = {
  autoid: 'BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY',
  key: MYSQL_SHORT,
  text: MYSQL_LONG,
  bigint: 'BIGINT',
  bool: 'SMALLINT',
  double: 'DOUBLE',
};

/** Backtick-quotes an identifier. Names are validated earlier against ^[a-z_][a-z0-9_]*$. */
const bq = (name: string): string => `\`${name}\``;

export const mysqlDialect: Dialect = {
  name: 'mysql',
  // Without ANSI_QUOTES, MySQL reads "x" as a string, so identifiers become `x`.
  sql: (text) => outsideLiterals(text, (part) => part.replace(/"([a-z_][a-z0-9_]*)"/g, '`$1`')),
  fieldType: (field) => (field.name === 'id' ? MYSQL_SHORT : MYSQL_FIELD_TYPES[field.type]),
  column: (spec) => columnDef(spec, MYSQL_KINDS, bq),
  createTable: (table, definitions) =>
    `CREATE TABLE IF NOT EXISTS ${bq(table)} (${definitions.join(', ')}) ${MYSQL_TABLE_OPTIONS}`,
  forUpdate: ' FOR UPDATE',
  orderBy: (expr, direction) => `${expr} ${direction}`,
  containsInsensitive: (column) => `LOWER(${column}) LIKE LOWER(?) ESCAPE '!'`,
  async columns(db, table) {
    const { rows } = await db.query(
      'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?',
      [table],
    );
    return new Set(rows.map((r) => String(r.name)));
  },
  async indexes(db, table) {
    const { rows } = await db.query(
      'SELECT DISTINCT index_name AS name FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ?',
      [table],
    );
    return new Set(rows.map((r) => String(r.name)));
  },
  createIndex: (name, table, columns, types = []) =>
    `CREATE INDEX ${bq(name)} ON ${bq(table)} (` +
    columns.map((c, i) => (/\bLONGTEXT\b/.test(types[i] ?? '') ? `${bq(c)}(${MYSQL_PREFIX})` : bq(c))).join(', ') +
    ')',
  insertIgnore: (table, columns) =>
    `INSERT IGNORE INTO ${bq(table)} (${columns.map(bq).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
  async nextSequence(db, name) {
    // LAST_INSERT_ID(expr) remembers the value for this connection; nextSequence runs in a transaction, so the
    // SELECT below uses the same connection.
    await db.query(
      'INSERT INTO `_sequence` (`name`, `value`) VALUES (?, LAST_INSERT_ID(1)) ' +
        'ON DUPLICATE KEY UPDATE `value` = LAST_INSERT_ID(`value` + 1)',
      [name],
    );
    const { rows } = await db.query('SELECT LAST_INSERT_ID() AS v');
    return Number(rows[0].v);
  },
  // Lock names are global to the MySQL server and at most 64 characters: a hash of the name and the database.
  async tryLock(db, name) {
    const { rows } = await db.query("SELECT GET_LOCK(CONCAT('servry:', SHA1(CONCAT(?, ':', DATABASE()))), 0) AS ok", [name]);
    return Number(rows[0].ok) === 1;
  },
  async unlock(db, name) {
    await db.query("SELECT RELEASE_LOCK(CONCAT('servry:', SHA1(CONCAT(?, ':', DATABASE())))) AS ok", [name]);
  },
};
