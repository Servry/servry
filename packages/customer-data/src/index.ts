// SPDX-License-Identifier: AGPL-3.0-or-later
// Customer data module: accounts, contacts and contracts, with the access model that says who sees which customer.
// Every module about customers builds on it; it knows nothing about cases.

import { fileURLToPath } from 'node:url';
import type { ServryModule } from '@servry/core';
import { tables } from './tables.ts';
import { policies } from './policies.ts';
import { enrichCustomer, hooks } from './hooks.ts';
import { seed } from './seed.ts';
import { migrations } from './migrations/index.ts';

export { tables } from './tables.ts';
export { policies } from './policies.ts';
export { ancestors, enrichCustomer, findContactContract, findContract } from './hooks.ts';

export const customerDataModule: ServryModule = {
  name: 'customer-data',
  label: 'Customer data',
  version: '0.1.0',
  description: 'Accounts with a hierarchy, contacts and contracts',
  summary: 'Know who your customers are: organisations with their hierarchy, contacts, consumers and contracts, where everyone sees only what they may.',
  docs: 'packages/customer-data/README.md',
  web: { dir: fileURLToPath(new URL('../web/', import.meta.url)) },
  dependsOn: ['core'],
  tables,
  migrations,
  policies,
  hooks,
  subjectEnrichers: [enrichCustomer],
  seed,
};
