// SPDX-License-Identifier: AGPL-3.0-or-later
// Performance of "my work" and the group queues (T17): 100,000 cases, p95 under 1 second.
// Takes a while to fill, so it only runs with SERVRY_PERF=1, for example:
//   SERVRY_PERF=1 node --test packages/case-management/test/work.perf.test.ts
//   SERVRY_PERF=1 scripts/test-db/postgres.sh node --test packages/case-management/test/work.perf.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Platform, SYSTEM_SUBJECT, coreModule, listWork } from '@servry/core';
import type { SqlValue, WorkView } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../core/test/helpers/db.ts';

const CASES = Number(process.env.SERVRY_PERF_CASES ?? 100_000);
const RUNS = 40;
const BATCH = 500;

test(`work lists over ${CASES} cases: p95 under 1 second`, { skip: process.env.SERVRY_PERF !== '1' && 'set SERVRY_PERF=1' }, async () => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule] });
  await p.seed();
  const groups = ['g-support', 'g-enterprise'];
  for (let g = 0; g < 18; g++) await p.records.create(SYSTEM_SUBJECT, 'group', { id: `g-perf-${g}`, name: `Queue ${g}` });
  for (let g = 0; g < 18; g++) groups.push(`g-perf-${g}`);
  const agents = ['u-fatima', 'u-joris', 'u-sam'];
  for (let u = 0; u < 47; u++) agents.push(`u-perf-${u}`);
  for (let u = 3; u < agents.length; u++) await p.records.create(SYSTEM_SUBJECT, 'user', { id: agents[u], name: `Agent ${u}`, kind: 'staff', roles: ['agent'] });

  // Fill directly in the database: going through RecordService for 100,000 cases (SLA, timeline, events) would
  // test the write path, not the lists.
  const def = p.schema.get('case');
  const cols = def.fields.map((f) => f.name);
  const statuses = ['new', 'in_progress', 'awaiting_customer', 'resolved', 'closed'];
  const base = Date.parse('2026-12-01T00:00:00Z');
  let rnd = 42;
  // A small deterministic generator (mulberry32), so every run fills the same data.
  const next = (n: number) => {
    rnd = (rnd + 0x6d2b79f5) | 0;
    let t = Math.imul(rnd ^ (rnd >>> 15), 1 | rnd);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const started = performance.now();
  for (let start = 0; start < CASES; start += BATCH) {
    const params: SqlValue[] = [];
    const rows: string[] = [];
    for (let i = start; i < Math.min(CASES, start + BATCH); i++) {
      const at = new Date(base + i * 1000).toISOString();
      const values: Record<string, SqlValue> = {
        id: `perf-${i}`,
        created_at: at,
        updated_at: at,
        created_by: 'system',
        updated_by: 'system',
        number: `PF${String(i).padStart(7, '0')}`,
        subject: `Performance case ${i}`,
        account: 'a-bouw',
        priority: String(1 + next(4)),
        status: statuses[next(statuses.length)],
        channel: 'api',
        category: 'incident',
        assignment_group: groups[next(groups.length)],
        assigned_to: next(4) === 0 ? null : agents[next(agents.length)],
        confidential: next(10) === 0 ? 1 : 0,
        resolution_due: new Date(base + next(60 * 24 * 3600) * 1000).toISOString(),
        sla_paused_minutes: 0,
      };
      rows.push(`(${cols.map(() => '?').join(', ')})`);
      for (const c of cols) params.push(values[c] ?? null);
    }
    await p.store.run(`INSERT INTO "case" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES ${rows.join(', ')}`, params);
  }
  console.log(`filled ${CASES} cases in ${Math.round(performance.now() - started)} ms`);

  const subjects = { admin: await p.subjectFor('u-anne'), agent: await p.subjectFor('u-fatima'), manager: await p.subjectFor('u-sam') };
  const views: [string, WorkView][] = [
    ['mine', { kind: 'mine' }],
    ['group', { kind: 'group', group: 'g-support' }],
    ['unassigned', { kind: 'unassigned' }],
  ];
  for (const [who, s] of Object.entries(subjects)) {
    for (const [name, view] of views) {
      const times: number[] = [];
      let total = 0;
      for (let r = 0; r < RUNS; r++) {
        const t0 = performance.now();
        const res = await listWork(p, s!, { view, limit: 50, offset: r % 4 === 3 ? 1000 : 0 });
        times.push(performance.now() - t0);
        total = res.total;
      }
      times.sort((a, b) => a - b);
      const p95 = times[Math.ceil(times.length * 0.95) - 1];
      console.log(`${who} ${name}: total ${total}, p50 ${times[RUNS / 2].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
      if (!(who === 'admin' && name === 'mine')) assert.ok(total > 0, `${who} ${name} finds work`);
      assert.ok(p95 < 1000, `${who} ${name}: p95 ${p95.toFixed(0)} ms`);
    }
  }
});
