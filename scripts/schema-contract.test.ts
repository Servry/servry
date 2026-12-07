// SPDX-License-Identifier: AGPL-3.0-or-later
// No data loss through a schema change: the code may add tables, fields and choice values, but dropping a field,
// changing its type or reference, or dropping a choice value needs a numbered migration that carries the data
// over, recorded under `retired` in scripts/schema-contract.json. See docs/migrations.md, "No data loss".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { additions, breakingChanges, currentSchema, readContract, type Contract, type Current } from './schema-contract.ts';

test('the schema keeps every field, type and choice value of the contract, or retires it with a migration', async () => {
  const problems = breakingChanges(readContract(), await currentSchema());
  assert.deepEqual(
    problems,
    [],
    'A field, type or choice value that installations hold data in has gone. Keep it (expand, then contract: remove ' +
      'only in a major release), or add a numbered migration that carries the data over and list the change under ' +
      '"retired" in scripts/schema-contract.json (docs/migrations.md, "No data loss").',
  );
});

test('the contract records every table, field and choice value of the code', async () => {
  assert.deepEqual(additions(readContract(), await currentSchema()), [], 'Run `node scripts/schema-contract.ts --write` and commit the result.');
});

test('the check catches drops, type changes and dropped choice values, and accepts them only with a migration', () => {
  const contract: Contract = {
    tables: { case: { status: { type: 'choice', choices: ['new', 'open'] }, account: { type: 'reference', ref: 'account' }, old: { type: 'string' } } },
    retired: [],
  };
  const current: Current = {
    tables: { case: { status: { type: 'choice', choices: ['new'] }, account: { type: 'string' } } },
    migrations: new Set(['case-management:0001']),
  };
  assert.deepEqual(breakingChanges(contract, current), [
    "case.status no longer offers the choice value 'open'",
    'case.account changed from reference → account to string',
    'case.old was removed',
  ]);
  contract.retired = [
    { table: 'case', field: 'status', change: 'choice:open', migration: 'case-management:0001', reason: 'open became new' },
    { table: 'case', field: 'account', change: 'type', migration: 'case-management:0001', reason: 'converted' },
    { table: 'case', field: 'old', change: 'removed', migration: 'case-management:0002', reason: 'moved to new' },
  ];
  assert.deepEqual(breakingChanges(contract, current), ["case.old (removed): migration 'case-management:0002' named in retired does not exist"]);
});
