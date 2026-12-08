// SPDX-License-Identifier: AGPL-3.0-or-later
// Case Management module (CSM): customer cases with contracts, SLAs and a customer-portal access model.

import { fileURLToPath } from 'node:url';
import type { ServryModule } from '@servry/core';
import { tables } from './tables.ts';
import { policies } from './policies.ts';
import { enrichCustomer, hooks } from './hooks.ts';
import { seed } from './seed.ts';
import { caseMetrics } from './metrics.ts';
import { migrations } from './migrations/index.ts';

export { tables, CASE_STATUSES, OPEN_STATUSES } from './tables.ts';
export { policies } from './policies.ts';
export { ancestors, computeDues, enrichCustomer, findContract } from './hooks.ts';
export { caseMetrics } from './metrics.ts';
export { ScenarioError, findScenario, loadScenario, scenarios } from './scenarios/index.ts';
export type { Scenario, ScenarioResult } from './scenarios/index.ts';

export const caseManagementModule: ServryModule = {
  name: 'case-management',
  label: 'Case Management',
  version: '0.1.0',
  description: 'Accounts, contacts, contracts, cases with SLAs and a customer portal',
  summary: 'Handle customer questions and complaints, with SLAs per contract and a customer portal where everyone sees only what they may.',
  docs: 'packages/case-management/README.md',
  web: { dir: fileURLToPath(new URL('../web/', import.meta.url)) },
  dependsOn: ['core'],
  tables,
  migrations,
  policies,
  hooks,
  subjectEnrichers: [enrichCustomer],
  seed,
  metrics: caseMetrics,
};
