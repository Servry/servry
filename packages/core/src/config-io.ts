// SPDX-License-Identifier: AGPL-3.0-or-later
// Configuration as code (T15): tables marked `config: true` (SLA policies, groups, CRM connectors, ...) are
// exported to one JSON file per table, kept in git, and imported again with a preview of what changes.
//
// - Export: every record with its id and its stored fields, without system fields (timestamps, sync status)
//   and without secret fields (token hashes). Records sorted by id, keys sorted, so a diff in git shows only
//   real changes.
// - Import: a plan first (added, changed, removed, unchanged), then, unless it is a dry run, all of it in one
//   transaction through RecordService, so the timeline and CloudEvents record every change as usual. A field
//   that the file leaves out stays as it is. Records that are not in the file stay, unless prune is on.
// - References to tables that are not configuration (such as a group's manager, a user) are kept when the
//   referenced record exists here and left empty with a warning when it does not, so a configuration from one
//   installation can be imported into another.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Platform } from './platform.ts';
import type { FieldDef, Row, TableDef } from './schema.ts';
import { SYSTEM_SUBJECT } from './access/engine.ts';

export const CONFIG_FORMAT = 'servry.config/v1';

export class ConfigError extends Error {}

export interface ConfigFile {
  format: typeof CONFIG_FORMAT;
  table: string;
  module: string;
  records: Row[];
}

/** The tables marked as configuration, references between them first. */
export function configTables(p: Platform): TableDef[] {
  const tables = p.schema.all().filter((t) => t.config);
  const names = new Set(tables.map((t) => t.name));
  const out: TableDef[] = [];
  const done = new Set<string>();
  const visit = (t: TableDef, path: string[]) => {
    if (done.has(t.name) || path.includes(t.name)) return;
    for (const f of t.fields) if (f.type === 'reference' && f.ref && names.has(f.ref) && f.ref !== t.name) visit(p.schema.get(f.ref), [...path, t.name]);
    done.add(t.name);
    out.push(t);
  };
  for (const t of tables) visit(t, []);
  return out;
}

/** The fields that go into the export: stored, not managed by the system, not secret; plus the id. */
function exportedFields(t: TableDef): FieldDef[] {
  return t.fields.filter((f) => f.name === 'id' || (!f.system && !f.secret));
}

/** Sorts object keys recursively, so the JSON is stable. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, stable((value as Record<string, unknown>)[k])]));
  }
  return value;
}

const same = (a: unknown, b: unknown) => JSON.stringify(stable(a ?? null)) === JSON.stringify(stable(b ?? null));

/** Writes one file per configuration table into `dir`. Returns the files written and their record counts. */
export async function exportConfig(p: Platform, dir: string): Promise<{ table: string; file: string; records: number }[]> {
  mkdirSync(dir, { recursive: true });
  const written = [];
  for (const t of configTables(p)) {
    const fields = exportedFields(t);
    const rows = (await p.records.find(t.name, {})).sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    const records = rows.map((r) => stable(Object.fromEntries(fields.map((f) => [f.name, r[f.name] ?? null]))) as Row);
    const file: ConfigFile = { format: CONFIG_FORMAT, table: t.name, module: t.module ?? '', records };
    const path = join(dir, `${t.name}.json`);
    writeFileSync(path, JSON.stringify(file, null, 2) + '\n');
    written.push({ table: t.name, file: path, records: records.length });
  }
  return written;
}

export interface ConfigChange {
  table: string;
  id: string;
  action: 'add' | 'change' | 'remove';
  /** For add and change: the fields to write. */
  values?: Row;
  /** For change: the names of the fields that differ. */
  fields?: string[];
}

export interface ConfigPlan {
  changes: ConfigChange[];
  unchanged: number;
  /** Records here that are not in the export, per table; removed only with prune. */
  kept: { table: string; id: string }[];
  /** Configuration tables without a file in the folder; left as they are. */
  skippedTables: string[];
  warnings: string[];
}

function readFile(dir: string, name: string): ConfigFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  } catch {
    throw new ConfigError(`${name} is not valid JSON`);
  }
  const f = parsed as Partial<ConfigFile>;
  if (!f || typeof f !== 'object' || f.format !== CONFIG_FORMAT || typeof f.table !== 'string' || !Array.isArray(f.records)) {
    throw new ConfigError(`${name} is not a Servry configuration file (format ${CONFIG_FORMAT})`);
  }
  if (`${f.table}.json` !== name) throw new ConfigError(`${name} holds table '${f.table}'; the file must be named ${f.table}.json`);
  return f as ConfigFile;
}

/** Reads the folder and works out what an import would change. Changes nothing. */
export async function planImport(p: Platform, dir: string, opts: { prune?: boolean } = {}): Promise<ConfigPlan> {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    throw new ConfigError(`The folder ${dir} cannot be read`);
  }
  const tables = configTables(p);
  const configNames = new Set(tables.map((t) => t.name));
  const files = new Map<string, ConfigFile>();
  for (const name of names) {
    const file = readFile(dir, name);
    if (!configNames.has(file.table)) {
      throw new ConfigError(
        p.schema.has(file.table) ? `Table '${file.table}' is not configuration and cannot be imported` : `Unknown table '${file.table}' (is its module loaded?)`,
      );
    }
    files.set(file.table, file);
  }
  const plan: ConfigPlan = { changes: [], unchanged: 0, kept: [], skippedTables: [], warnings: [] };
  for (const t of tables) {
    const file = files.get(t.name);
    if (!file) {
      plan.skippedTables.push(t.name);
      continue;
    }
    const allowed = new Map(exportedFields(t).map((f) => [f.name, f]));
    const seen = new Set<string>();
    for (const [i, record] of file.records.entries()) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new ConfigError(`${t.name}.json: record ${i + 1} is not an object`);
      const id = record.id;
      if (typeof id !== 'string' || !id) throw new ConfigError(`${t.name}.json: record ${i + 1} has no id`);
      if (seen.has(id)) throw new ConfigError(`${t.name}.json: id '${id}' appears twice`);
      seen.add(id);
      const values: Row = {};
      for (const [key, value] of Object.entries(record)) {
        if (key === 'id') continue;
        const f = allowed.get(key);
        if (!f) throw new ConfigError(`${t.name}.json: '${key}' in record '${id}' is not a field that can be imported`);
        values[key] = value;
        // A reference to a record that is not configuration and does not exist here is left empty.
        if (f.type === 'reference' && value !== null && f.ref && !configNames.has(f.ref) && !(await p.records.load(f.ref, String(value)))) {
          values[key] = null;
          plan.warnings.push(`${t.name} '${id}': ${key} refers to ${f.ref} '${String(value)}', which does not exist here; it is left empty`);
        }
      }
      const existing = await p.records.load(t.name, id);
      if (!existing) {
        plan.changes.push({ table: t.name, id, action: 'add', values });
        continue;
      }
      const changed = Object.keys(values).filter((k) => !same(values[k], existing[k]));
      if (!changed.length) plan.unchanged++;
      else plan.changes.push({ table: t.name, id, action: 'change', fields: changed, values: Object.fromEntries(changed.map((k) => [k, values[k]])) });
    }
    for (const r of await p.records.find(t.name, {})) {
      const id = String(r.id);
      if (seen.has(id)) continue;
      if (opts.prune) plan.changes.push({ table: t.name, id, action: 'remove' });
      else plan.kept.push({ table: t.name, id });
    }
  }
  return plan;
}

/** Applies a plan in one transaction, through RecordService (timeline and events as for any change). */
export async function applyImport(p: Platform, plan: ConfigPlan): Promise<void> {
  const order = configTables(p).map((t) => t.name);
  // Adds and changes in dependency order; removals in reverse, so references go before what they point to.
  const writes = plan.changes.filter((c) => c.action !== 'remove').sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table));
  const removals = plan.changes.filter((c) => c.action === 'remove').sort((a, b) => order.indexOf(b.table) - order.indexOf(a.table));
  await p.store.transaction(async () => {
    for (const c of writes) {
      if (c.action === 'add') await p.records.create(SYSTEM_SUBJECT, c.table, { ...c.values, id: c.id });
      else await p.records.update(SYSTEM_SUBJECT, c.table, c.id, c.values);
    }
    for (const c of removals) await p.records.delete(SYSTEM_SUBJECT, c.table, c.id);
  });
}

/** A readable summary of a plan. */
export function formatPlan(plan: ConfigPlan, opts: { prune?: boolean } = {}): string {
  const lines: string[] = [];
  const sign = { add: '+', change: '~', remove: '-' } as const;
  for (const c of plan.changes) lines.push(`${sign[c.action]} ${c.table} ${c.id}${c.fields ? `  (${c.fields.join(', ')})` : ''}`);
  if (plan.kept.length) {
    lines.push(`${plan.kept.length} record(s) here are not in the export and stay${opts.prune ? '' : ' (use --prune to remove them)'}:`);
    for (const k of plan.kept) lines.push(`  ${k.table} ${k.id}`);
  }
  for (const t of plan.skippedTables) lines.push(`No file for ${t}; left as it is.`);
  for (const w of plan.warnings) lines.push(`Warning: ${w}`);
  const n = (a: ConfigChange['action']) => plan.changes.filter((c) => c.action === a).length;
  lines.push(`${n('add')} to add, ${n('change')} to change, ${n('remove')} to remove, ${plan.unchanged} unchanged.`);
  return lines.join('\n');
}
