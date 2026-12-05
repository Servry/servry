// SPDX-License-Identifier: AGPL-3.0-or-later
// Numbered migrations of the case-management module, in number order. Add a file NNNN-short-name.ts that exports `name` and
// `async up(store)`, and list it here with defineMigration from @servry/core; see docs/migrations.md. A released
// migration never changes.

import type { Migration } from '@servry/core';

export const migrations: Migration[] = [];
