// SPDX-License-Identifier: AGPL-3.0-or-later
// Demo scenarios (T37): sets of fictional sample data that an installation can load on request, for example to try
// Servry with telecom consumers or business customers. Unlike the module seeds, which only fill an empty database
// in development mode, a scenario can be loaded into an installation that is already in use: every record has a
// fixed id with the scenario's prefix, and a record whose id already exists is left alone. Loading a scenario again
// therefore adds nothing and never overwrites changes made since. Records go through RecordService as the system,
// so the same hooks (numbering, entitlement, SLA deadlines) run as for any other record.

import type { Platform } from '@servry/core';
import { SYSTEM_SUBJECT } from '@servry/core';
import { telecomB2c } from './telecom-b2c.ts';
import { telecomB2b } from './telecom-b2b.ts';
import { managedIt } from './managed-it.ts';

/** One record of a scenario: the table and its fields, always with an id. */
export interface ScenarioRecord {
  table: string;
  data: Record<string, unknown> & { id: string };
}

export interface ScenarioContext {
  /** An ISO time the given number of minutes before now. */
  ago: (minutes: number) => string;
  /** A date (YYYY-MM-DD) the given number of days from today; negative for the past. */
  day: (days: number) => string;
}

export interface Scenario {
  name: string;
  label: string;
  description: string;
  /** The records in creation order: referenced records first. */
  records: (ctx: ScenarioContext) => ScenarioRecord[];
}

export const scenarios: Scenario[] = [telecomB2c, telecomB2b, managedIt];

export class ScenarioError extends Error {}

export function findScenario(name: string): Scenario {
  const s = scenarios.find((x) => x.name === name);
  if (!s) throw new ScenarioError(`Unknown scenario '${name}'. Choose from: ${scenarios.map((x) => x.name).join(', ')}.`);
  return s;
}

export interface ScenarioResult {
  scenario: string;
  created: number;
  existing: number;
  /** Records for a table of a module that is not loaded, such as knowledge articles without the knowledge module. */
  skipped: number;
}

/** Loads a scenario in one transaction and without events, as sample data should not reach event receivers. */
export async function loadScenario(p: Platform, name: string): Promise<ScenarioResult> {
  const scenario = findScenario(name);
  const now = p.now().getTime();
  const ctx: ScenarioContext = {
    ago: (minutes) => new Date(now - minutes * 60_000).toISOString(),
    day: (days) => new Date(now + days * 86_400_000).toISOString().slice(0, 10),
  };
  const result: ScenarioResult = { scenario: scenario.name, created: 0, existing: 0, skipped: 0 };
  await p.events.withoutEvents(() =>
    p.store.transaction(async () => {
      for (const { table, data } of scenario.records(ctx)) {
        if (!p.schema.has(table)) {
          result.skipped++;
          continue;
        }
        if (await p.records.load(table, data.id)) {
          result.existing++;
          continue;
        }
        const audit = table === 'case' || table === 'case_note' ? { updated_at: data.created_at, updated_by: data.created_by } : {};
        await p.records.create(SYSTEM_SUBJECT, table, { ...data, ...audit });
        result.created++;
      }
    }),
  );
  return result;
}
