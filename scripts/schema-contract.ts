// SPDX-License-Identifier: AGPL-3.0-or-later
// The schema contract: every stored field of every table of every module, with its type, reference target and
// choice values, as released installations hold data in them. scripts/schema-contract.test.ts (part of `npm test`)
// fails when the code drops a field, changes its type or reference, or drops a choice value, unless
// scripts/schema-contract.json lists that change under `retired` together with the numbered migration that
// carries the data over. See docs/migrations.md, "No data loss".
//
//   node scripts/schema-contract.ts            shows what differs from the contract
//   node scripts/schema-contract.ts --write    records new tables, fields and choice values in the contract
//
// --write only adds. It refuses to remove anything from the contract that `retired` does not explain.

import { readFileSync, writeFileSync } from 'node:fs';
import { createPlatform, loadAllModules } from '../apps/server/src/app.ts';

export const CONTRACT_FILE = new URL('./schema-contract.json', import.meta.url);

export interface FieldContract {
  type: string;
  ref?: string;
  choices?: string[];
}

/** A breaking change that is allowed because a migration carries the data over. */
export interface Retirement {
  table: string;
  field: string;
  /** 'removed', 'type' (type or reference target changed) or 'choice:<value>' (a choice value removed). */
  change: string;
  /** The migration that moves the data, as '<module>:<number>', for example 'case-management:0003'. */
  migration: string;
  /** Why, and where the data went. */
  reason: string;
}

export interface Contract {
  tables: Record<string, Record<string, FieldContract>>;
  retired: Retirement[];
}

export interface Current {
  tables: Record<string, Record<string, FieldContract>>;
  /** Every numbered migration of every module, as '<module>:<number>'. */
  migrations: Set<string>;
}

/** The stored fields of every table of every module of this distribution. */
export async function currentSchema(): Promise<Current> {
  const modules = await loadAllModules();
  const p = await createPlatform({ modules });
  try {
    const tables: Current['tables'] = {};
    for (const t of [...p.schema.all()].sort((a, b) => a.name.localeCompare(b.name))) {
      const fields: Record<string, FieldContract> = {};
      for (const f of t.fields) {
        const c: FieldContract = { type: f.type };
        if (f.ref) c.ref = f.ref;
        if (f.choices) c.choices = f.choices.map((x) => x.value);
        fields[f.name] = c;
      }
      tables[t.name] = fields;
    }
    const migrations = new Set(modules.flatMap((m) => (m.migrations ?? []).map((x) => `${m.name}:${String(x.number).padStart(4, '0')}`)));
    return { tables, migrations };
  } finally {
    await p.close();
  }
}

export function readContract(): Contract {
  return JSON.parse(readFileSync(CONTRACT_FILE, 'utf8')) as Contract;
}

/** Breaking changes against the contract that `retired` does not explain with an existing migration. */
export function breakingChanges(contract: Contract, current: Current): string[] {
  const problems: string[] = [];
  const retired = (table: string, field: string, change: string) =>
    contract.retired.find((r) => r.table === table && r.field === field && r.change === change);
  const explained = (table: string, field: string, change: string): boolean => {
    const r = retired(table, field, change);
    if (!r) return false;
    if (!current.migrations.has(r.migration)) {
      problems.push(`${table}.${field} (${change}): migration '${r.migration}' named in retired does not exist`);
    }
    if (!String(r.reason ?? '').trim()) problems.push(`${table}.${field} (${change}): retired needs a reason`);
    return true;
  };
  for (const [table, fields] of Object.entries(contract.tables)) {
    const now = current.tables[table];
    for (const [field, before] of Object.entries(fields)) {
      const after = now?.[field];
      if (!after) {
        if (!explained(table, field, 'removed')) problems.push(`${table}.${field} was removed${now ? '' : ' (the whole table is gone)'}`);
        continue;
      }
      if ((after.type !== before.type || after.ref !== before.ref) && !explained(table, field, 'type')) {
        const show = (c: FieldContract) => (c.ref ? `${c.type} → ${c.ref}` : c.type);
        problems.push(`${table}.${field} changed from ${show(before)} to ${show(after)}`);
      }
      for (const value of before.choices ?? []) {
        if (after.choices && !after.choices.includes(value) && !explained(table, field, `choice:${value}`)) {
          problems.push(`${table}.${field} no longer offers the choice value '${value}'`);
        }
      }
    }
  }
  return problems;
}

/** Additions the contract does not record yet: new tables, fields and choice values. */
export function additions(contract: Contract, current: Current): string[] {
  const out: string[] = [];
  for (const [table, fields] of Object.entries(current.tables)) {
    for (const [field, now] of Object.entries(fields)) {
      const before = contract.tables[table]?.[field];
      if (!before) out.push(`${table}.${field}`);
      else for (const v of now.choices ?? []) if (!(before.choices ?? []).includes(v)) out.push(`${table}.${field} choice '${v}'`);
    }
  }
  return out;
}

/** The contract with the current schema recorded; only for use when breakingChanges() is empty. */
export function updated(contract: Contract, current: Current): Contract {
  return { tables: current.tables, retired: contract.retired };
}

if (import.meta.main) {
  const contract = readContract();
  const current = await currentSchema();
  const problems = breakingChanges(contract, current);
  const added = additions(contract, current);
  for (const p of problems) console.error(`breaking: ${p}`);
  for (const a of added) console.log(`new: ${a}`);
  if (process.argv.includes('--write')) {
    if (problems.length) {
      console.error('Not written: explain each breaking change in "retired" with its migration first (docs/migrations.md).');
      process.exit(1);
    }
    writeFileSync(CONTRACT_FILE, `${JSON.stringify(updated(contract, current), null, 2)}\n`);
    console.log(`Wrote ${CONTRACT_FILE.pathname}`);
  } else if (!problems.length && !added.length) {
    console.log('The schema matches the contract.');
  }
  process.exit(problems.length ? 1 : 0);
}
