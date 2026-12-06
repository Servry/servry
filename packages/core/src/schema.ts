// SPDX-License-Identifier: AGPL-3.0-or-later
// Metadata-driven data model: modules describe their tables as data.

export type FieldType =
  | 'string'
  | 'text'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'datetime'
  | 'date'
  | 'reference'
  | 'choice'
  | 'json';

export interface Choice {
  value: string;
  label: string;
}

export interface FieldDef {
  name: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  /** Table that a 'reference' field points to. */
  ref?: string;
  choices?: Choice[];
  /** Default value on create: a value, or a function that receives the context. */
  default?: unknown | ((ctx: DefaultContext) => unknown);
  /** Managed by the system: never writable through the API, regardless of policies. */
  system?: boolean;
  /** Secret (e.g. a token hash): never readable or writable through the API, regardless of policies. */
  secret?: boolean;
}

export interface DefaultContext {
  userId: string;
  attrs: Record<string, unknown>;
  now: Date;
}

export type Row = Record<string, any>;

export interface ComputeContext {
  now: Date;
  /** Reads another record without access control; the result itself is subject to the field rules. */
  lookup: (table: string, id: string) => Promise<Row | undefined>;
}

export interface ComputedFieldDef {
  name: string;
  type: FieldType;
  label?: string;
  /** Computed on every read and not stored. May return a Promise. */
  compute: (row: Row, ctx: ComputeContext) => unknown;
}

export interface TableDef {
  name: string;
  label: string;
  /** Filled in by the platform with the name of the module. */
  module?: string;
  /** Field that serves as the display name (e.g. 'name' or 'number'). */
  display?: string;
  /** Fields that the search bar searches; the display field by default. */
  search?: string[];
  fields: FieldDef[];
  computed?: ComputedFieldDef[];
  /** false: no CloudEvents for changes to this table. */
  events?: boolean;
  /**
   * true: the table holds configuration (such as SLA policies), not operational data. It is then part of
   * configuration as code: exported and imported by `cli.ts config` (see config-io.ts).
   */
  config?: boolean;
}

export const SYSTEM_FIELDS: FieldDef[] = [
  { name: 'id', type: 'string', label: 'ID', system: true },
  { name: 'created_at', type: 'datetime', label: 'Created at', system: true },
  { name: 'updated_at', type: 'datetime', label: 'Updated at', system: true },
  { name: 'created_by', type: 'reference', ref: 'user', label: 'Created by', system: true },
  { name: 'updated_by', type: 'reference', ref: 'user', label: 'Updated by', system: true },
];

const NAME = /^[a-z][a-z0-9_]*$/;

export class SchemaRegistry {
  private tables = new Map<string, TableDef>();

  define(def: TableDef, module: string): void {
    if (!NAME.test(def.name)) throw new Error(`Invalid table name: '${def.name}'`);
    if (this.tables.has(def.name)) throw new Error(`Table '${def.name}' is already defined`);
    const table: TableDef = { ...def, module, fields: [], computed: [...(def.computed ?? [])] };
    this.tables.set(def.name, table);
    this.addFields(def.name, [...SYSTEM_FIELDS, ...def.fields]);
  }

  /** A module can add fields to a table of another module. */
  extend(tableName: string, fields: FieldDef[]): void {
    this.addFields(tableName, fields);
  }

  private addFields(tableName: string, fields: FieldDef[]): void {
    const table = this.get(tableName);
    const names = new Set(this.allFieldNames(tableName));
    for (const f of fields) {
      if (!NAME.test(f.name)) throw new Error(`Invalid field name '${f.name}' in '${tableName}'`);
      if (names.has(f.name)) throw new Error(`Field '${f.name}' already exists in '${tableName}'`);
      if (f.type === 'reference' && !f.ref) throw new Error(`Reference field '${tableName}.${f.name}' lacks 'ref'`);
      if (f.type === 'choice' && !f.choices?.length) throw new Error(`Choice field '${tableName}.${f.name}' lacks 'choices'`);
      names.add(f.name);
      table.fields.push(f);
    }
  }

  /** Checks after loading all modules that references point to existing tables. */
  validateReferences(): void {
    for (const t of this.tables.values()) {
      for (const f of t.fields) {
        if (f.type === 'reference' && !this.tables.has(f.ref!)) {
          throw new Error(`'${t.name}.${f.name}' refers to unknown table '${f.ref}'`);
        }
      }
      for (const name of [t.display, ...(t.search ?? [])]) {
        if (name && !this.storedField(t.name, name)) throw new Error(`Table '${t.name}' names unknown field '${name}'`);
      }
    }
  }

  has(name: string): boolean {
    return this.tables.has(name);
  }

  get(name: string): TableDef {
    const t = this.tables.get(name);
    if (!t) throw new Error(`Unknown table '${name}'`);
    return t;
  }

  all(): TableDef[] {
    return [...this.tables.values()];
  }

  storedField(table: string, name: string): FieldDef | undefined {
    return this.tables.get(table)?.fields.find((f) => f.name === name);
  }

  computedField(table: string, name: string): ComputedFieldDef | undefined {
    return this.tables.get(table)?.computed?.find((f) => f.name === name);
  }

  storedFieldNames(table: string): string[] {
    return this.get(table).fields.map((f) => f.name);
  }

  allFieldNames(table: string): string[] {
    const t = this.get(table);
    return [...t.fields.map((f) => f.name), ...(t.computed ?? []).map((f) => f.name)];
  }
}
