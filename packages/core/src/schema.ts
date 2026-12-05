// SPDX-License-Identifier: AGPL-3.0-or-later
// Metadata-gedreven datamodel: modules beschrijven hun tabellen als data.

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
  /** Tabel waarnaar een 'reference'-veld verwijst. */
  ref?: string;
  choices?: Choice[];
  /** Standaardwaarde bij aanmaken: een waarde, of een functie die de context krijgt. */
  default?: unknown | ((ctx: DefaultContext) => unknown);
  /** Beheerd door het systeem: via de API nooit schrijfbaar, ongeacht het beleid. */
  system?: boolean;
  /** Geheim (bijv. een token-hash): via de API nooit leesbaar of schrijfbaar, ongeacht het beleid. */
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
  /** Leest een ander record zonder toegangscontrole; het resultaat valt zelf onder de veldregels. */
  lookup: (table: string, id: string) => Promise<Row | undefined>;
}

export interface ComputedFieldDef {
  name: string;
  type: FieldType;
  label?: string;
  /** Wordt bij elke leesactie berekend en niet opgeslagen. May return a Promise. */
  compute: (row: Row, ctx: ComputeContext) => unknown;
}

export interface TableDef {
  name: string;
  label: string;
  /** Wordt door het platform ingevuld met de naam van de module. */
  module?: string;
  /** Veld dat als weergavenaam dient (bijv. 'name' of 'number'). */
  display?: string;
  /** Velden waarin de zoekbalk zoekt; standaard het weergaveveld. */
  search?: string[];
  fields: FieldDef[];
  computed?: ComputedFieldDef[];
  /** false: geen CloudEvents voor wijzigingen in deze tabel. */
  events?: boolean;
}

export const SYSTEM_FIELDS: FieldDef[] = [
  { name: 'id', type: 'string', label: 'ID', system: true },
  { name: 'created_at', type: 'datetime', label: 'Aangemaakt', system: true },
  { name: 'updated_at', type: 'datetime', label: 'Bijgewerkt', system: true },
  { name: 'created_by', type: 'reference', ref: 'user', label: 'Aangemaakt door', system: true },
  { name: 'updated_by', type: 'reference', ref: 'user', label: 'Bijgewerkt door', system: true },
];

const NAME = /^[a-z][a-z0-9_]*$/;

export class SchemaRegistry {
  private tables = new Map<string, TableDef>();

  define(def: TableDef, module: string): void {
    if (!NAME.test(def.name)) throw new Error(`Ongeldige tabelnaam: '${def.name}'`);
    if (this.tables.has(def.name)) throw new Error(`Tabel '${def.name}' is al gedefinieerd`);
    const table: TableDef = { ...def, module, fields: [], computed: [...(def.computed ?? [])] };
    this.tables.set(def.name, table);
    this.addFields(def.name, [...SYSTEM_FIELDS, ...def.fields]);
  }

  /** Een module kan velden toevoegen aan een tabel van een andere module. */
  extend(tableName: string, fields: FieldDef[]): void {
    this.addFields(tableName, fields);
  }

  private addFields(tableName: string, fields: FieldDef[]): void {
    const table = this.get(tableName);
    const names = new Set(this.allFieldNames(tableName));
    for (const f of fields) {
      if (!NAME.test(f.name)) throw new Error(`Ongeldige veldnaam '${f.name}' in '${tableName}'`);
      if (names.has(f.name)) throw new Error(`Veld '${f.name}' bestaat al in '${tableName}'`);
      if (f.type === 'reference' && !f.ref) throw new Error(`Referentieveld '${tableName}.${f.name}' mist 'ref'`);
      if (f.type === 'choice' && !f.choices?.length) throw new Error(`Keuzeveld '${tableName}.${f.name}' mist 'choices'`);
      names.add(f.name);
      table.fields.push(f);
    }
  }

  /** Controleert na het laden van alle modules of referenties naar bestaande tabellen wijzen. */
  validateReferences(): void {
    for (const t of this.tables.values()) {
      for (const f of t.fields) {
        if (f.type === 'reference' && !this.tables.has(f.ref!)) {
          throw new Error(`'${t.name}.${f.name}' verwijst naar onbekende tabel '${f.ref}'`);
        }
      }
      for (const name of [t.display, ...(t.search ?? [])]) {
        if (name && !this.storedField(t.name, name)) throw new Error(`Tabel '${t.name}' noemt onbekend veld '${name}'`);
      }
    }
  }

  has(name: string): boolean {
    return this.tables.has(name);
  }

  get(name: string): TableDef {
    const t = this.tables.get(name);
    if (!t) throw new Error(`Onbekende tabel '${name}'`);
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
