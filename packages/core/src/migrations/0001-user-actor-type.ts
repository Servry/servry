// SPDX-License-Identifier: AGPL-3.0-or-later
// T30: users from before the actor_type field are people. The declarative sync added the column empty; this fills it.
// Safe to run again: it only touches rows that are still empty.

import type { Store } from '../db.ts';

export const name = 'user-actor-type';

export async function up(store: Store): Promise<void> {
  await store.run(`UPDATE "user" SET "actor_type" = ? WHERE "actor_type" IS NULL`, ['person']);
}
