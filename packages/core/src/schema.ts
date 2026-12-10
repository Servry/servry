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
  /**
   * The table holds work items: they appear in "my work" and the group queues (GET /api/work, see work.ts).
   * Maps the table's own fields to the shared work-item fields.
   */
  task?: TaskDef;
  /** Extra fields to index, for fields that are looked up often but are not references (references always are). */
  index?: string[];
}

/** How a table's records map to work items. Each name is a stored field of that table. */
export interface TaskDef {
  /** Reference to 'user': who works on the item. */
  assignedTo: string;
  /** Reference to 'group': the queue the item is in. */
  group: string;
  /** Status field, and the values in which an item is still open work. */
  status: string;
  open: string[];
  /** Optional priority field. */
  priority?: string;
  /** Optional datetime field: the deadline the lists sort on (for example the SLA resolution due). */
  due?: string;
}

export const SYSTEM_FIELDS: FieldDef[] = [
  { name: 'id', type: 'string', label: 'ID', system: true },
  { name: 'created_at', type: 'datetime', label: 'Created at', system: true },
  { name: 'updated_at', type: 'datetime', label: 'Updated at', system: true },
  { name: 'created_by', type: 'reference', ref: 'user', label: 'Created by', system: true },
  { name: 'updated_by', type: 'reference', ref: 'user', label: 'Updated by', system: true },
];

const NAME = /^[a-z][a-z0-9_]*$/;

/**
 * Table names reserved for the service model (docs/11-service-model.md), with the modules
 * that may define them. No other module may take these names, so the CMDB in 2.0 needs no
 * renaming or migration of 1.x data.
 */
export const RESERVED_TABLES: Readonly<Record<string, readonly string[]>> = {
  configuration_item: ['cmdb'],
  ci_class: ['cmdb'],
  ci_relation: ['cmdb'],
  ci_relation_type: ['cmdb'],
  ci_identifier: ['cmdb'],
  ci_data_source: ['cmdb'],
  location: ['core'],
};

export class SchemaRegistry {
  private tables = new Map<string, TableDef>();

  define(def: TableDef, module: string): void {
    if (!NAME.test(def.name)) throw new Error(`Invalid table name: '${def.name}'`);
    if (this.tables.has(def.name)) throw new Error(`Table '${def.name}' is already defined`);
    const owners = Object.hasOwn(RESERVED_TABLES, def.name) ? RESERVED_TABLES[def.name] : undefined;
    if (owners && !owners.includes(module)) {
      throw new Error(`Table name '${def.name}' is reserved for module '${owners.join("' or '")}' (see docs/11-service-model.md); module '${module}' cannot define it`);
    }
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
      for (const name of [t.display, ...(t.search ?? []), ...(t.index ?? [])]) {
        if (name && !this.storedField(t.name, name)) throw new Error(`Table '${t.name}' names unknown field '${name}'`);
      }
      if (t.task) this.validateTask(t);
    }
  }

  private validateTask(t: TableDef): void {
    const task = t.task!;
    const field = (name: string | undefined, role: string, ok: (f: FieldDef) => boolean, want: string) => {
      if (name === undefined) return;
      const f = this.storedField(t.name, name);
      if (!f || !ok(f)) throw new Error(`Table '${t.name}': task.${role} must name a ${want} field, not '${name}'`);
    };
    field(task.assignedTo, 'assignedTo', (f) => f.type === 'reference' && f.ref === 'user', "reference to 'user'");
    field(task.group, 'group', (f) => f.type === 'reference' && f.ref === 'group', "reference to 'group'");
    field(task.status, 'status', (f) => f.type === 'choice' || f.type === 'string', 'choice or string');
    field(task.priority, 'priority', (f) => f.type !== 'json', 'stored');
    field(task.due, 'due', (f) => f.type === 'datetime' || f.type === 'date', 'datetime or date');
    if (!Array.isArray(task.open) || !task.open.length) throw new Error(`Table '${t.name}': task.open must list the open statuses`);
    const status = this.storedField(t.name, task.status)!;
    for (const v of task.open) {
      if (status.choices && !status.choices.some((c) => c.value === v)) throw new Error(`Table '${t.name}': task.open names unknown status '${v}'`);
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
