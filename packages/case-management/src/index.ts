// SPDX-License-Identifier: AGPL-3.0-or-later
// Module Case Management (CSM): klantzaken met contracten, SLA's en een klantportaal-rechtenmodel.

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

export const caseManagementModule: ServryModule = {
  name: 'case-management',
  label: 'Case Management',
  version: '0.1.0',
  description: 'Accounts, contactpersonen, contracten, zaken met SLA en een klantportaal',
  dependsOn: ['core'],
  tables,
  migrations,
  policies,
  hooks,
  subjectEnrichers: [enrichCustomer],
  seed,
  metrics: caseMetrics,
};
