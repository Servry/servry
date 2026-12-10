// SPDX-License-Identifier: AGPL-3.0-or-later
// Numbered migrations of the core module, in number order. Add a file NNNN-short-name.ts that exports `name` and
// `async up(store)`, and list it here with defineMigration; see docs/migrations.md. A released migration never
// changes.
//
//   import { defineMigration } from '../migrations.ts';
//   import * as m0001 from './0001-convert-sla-state.ts';
//   export const migrations = [defineMigration(new URL('./0001-convert-sla-state.ts', import.meta.url), m0001)];

import { defineMigration, type Migration } from '../migrations.ts';
import * as m0001 from './0001-user-actor-type.ts';

export const migrations: Migration[] = [defineMigration(new URL('./0001-user-actor-type.ts', import.meta.url), m0001)];
