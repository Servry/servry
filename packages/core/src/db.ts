// SPDX-License-Identifier: AGPL-3.0-or-later
// Opslaglaag op de ingebouwde SQLite van Node (geen externe afhankelijkheden).
// De SQL is bewust eenvoudig gehouden zodat een PostgreSQL-adapter later kan worden toegevoegd.

import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { FieldDef, FieldType, Row, SchemaRegistry, TableDef } from './schema.ts';
import { ValidationError } from './errors.ts';

export type SqlValue = string | number | bigint | null | Uint8Array;

/** Quote een identifier. Namen zijn eerder al gevalideerd op ^[a-z][a-z0-9_]*$. */
export const q = (name: string): string => `"${name}"`;

const SQL_TYPES: Record<FieldType, string> = {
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

export class Store {
  readonly db: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private txDepth = 0;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      // Beleidsfilters leveren variabele SQL op (lengte van IN-lijsten); houd de cache begrensd.
      if (this.cache.size >= 500) this.cache.clear();
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  all(sql: string, params: SqlValue[] = []): Row[] {
    return this.stmt(sql).all(...params) as Row[];
  }

  get(sql: string, params: SqlValue[] = []): Row | undefined {
    return this.stmt(sql).get(...params) as Row | undefined;
  }

  run(sql: string, params: SqlValue[] = []): void {
    this.stmt(sql).run(...params);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  /** Transactie met ondersteuning voor nesten (via savepoints), zodat hooks veilig andere records kunnen wijzigen. */
  transaction<T>(fn: () => T): T {
    const depth = this.txDepth;
    const sp = `sp_${depth}`;
    this.db.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${sp}`);
    this.txDepth++;
    try {
      const result = fn();
      this.txDepth--;
      this.db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return result;
    } catch (err) {
      this.txDepth--;
      this.db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw err;
    }
  }

  /**
   * Maakt tabellen en kolommen aan op basis van het schema (alleen toevoegen, nooit verwijderen).
   * Velden die in toegangsbeleid voorkomen krijgen automatisch een index, zodat gefilterde lijsten snel blijven.
   */
  migrate(schema: SchemaRegistry, indexHints: Map<string, Set<string>>): void {
    for (const t of schema.all()) {
      const cols = t.fields.map((f) => `${q(f.name)} ${SQL_TYPES[f.type]}${f.name === 'id' ? ' PRIMARY KEY' : ''}`);
      this.exec(`CREATE TABLE IF NOT EXISTS ${q(t.name)} (${cols.join(', ')})`);
      const existing = new Set(this.all(`PRAGMA table_info(${q(t.name)})`).map((r) => String(r.name)));
      for (const f of t.fields) {
        if (!existing.has(f.name)) this.exec(`ALTER TABLE ${q(t.name)} ADD COLUMN ${q(f.name)} ${SQL_TYPES[f.type]}`);
      }
      const indexed = new Set<string>(t.fields.filter((f) => f.type === 'reference').map((f) => f.name));
      for (const f of indexHints.get(t.name) ?? []) indexed.add(f);
      indexed.add('created_at');
      indexed.delete('id');
      for (const f of indexed) {
        this.exec(`CREATE INDEX IF NOT EXISTS ${q(`ix_${t.name}_${f}`)} ON ${q(t.name)} (${q(f)})`);
      }
    }
    this.exec(
      `CREATE TABLE IF NOT EXISTS "_timeline" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "table_name" TEXT NOT NULL, ` +
        `"record_id" TEXT NOT NULL, "kind" TEXT NOT NULL, "actor" TEXT, "at" TEXT NOT NULL, "data" TEXT)`,
    );
    this.exec(`CREATE INDEX IF NOT EXISTS "ix__timeline_record" ON "_timeline" ("table_name", "record_id")`);
    this.exec(`CREATE TABLE IF NOT EXISTS "_sequence" ("name" TEXT PRIMARY KEY, "value" INTEGER NOT NULL)`);
  }

  nextSequence(name: string): number {
    this.run(
      `INSERT INTO "_sequence" ("name", "value") VALUES (?, 1) ON CONFLICT("name") DO UPDATE SET "value" = "value" + 1`,
      [name],
    );
    return Number(this.get(`SELECT "value" FROM "_sequence" WHERE "name" = ?`, [name])!.value);
  }
}
