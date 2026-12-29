// SPDX-License-Identifier: AGPL-3.0-or-later
// "My work" and group queues (T17): permissions per table, deadline order across tables, and the views.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, SchemaRegistry, coreModule, createServer, listWork, parseWorkView } from '@servry/core';
import type { ServryModule, Subject, WorkView } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../core/test/helpers/db.ts';

/** A second, test-only table with work items, so the list is shown to work across tables. */
const workOrders: ServryModule = {
  name: 'test-work-orders',
  label: 'Test work orders',
  version: '0.0.0',
  dependsOn: ['core'],
  tables: [
    {
      name: 'work_order',
      label: 'Work orders',
      display: 'title',
      task: { assignedTo: 'assignee', group: 'team', status: 'state', open: ['open'], due: 'due_at' },
      fields: [
        { name: 'title', type: 'string', required: true },
        { name: 'assignee', type: 'reference', ref: 'user' },
        { name: 'team', type: 'reference', ref: 'group' },
        { name: 'state', type: 'choice', default: 'open', choices: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
        { name: 'due_at', type: 'datetime' },
        { name: 'secret_site', type: 'boolean', default: false },
      ],
    },
  ],
  policies: [
    {
      id: 'test.work_order.agent',
      description: 'Agents see work orders that are not on a secret site.',
      table: 'work_order',
      actions: ['read'],
      roles: ['agent'],
      when: { secret_site: false },
    },
    {
      id: 'test.work_order.planner',
      description: 'Planners see every work order, but not the deadline.',
      table: 'work_order',
      actions: ['read'],
      roles: ['planner'],
      fields: { read: ['id', 'title', 'assignee', 'team', 'state'] },
    },
  ],
};

async function setup() {
  const now = new Date('2026-12-02T10:00:00Z');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, workOrders], clock: () => now });
  await p.seed();
  const S = SYSTEM_SUBJECT;
  await p.records.create(S, 'work_order', { id: 'wo-1', title: 'Replace router', assignee: 'u-fatima', team: 'g-support', due_at: '2026-12-01T08:00:00.000Z' });
  await p.records.create(S, 'work_order', { id: 'wo-2', title: 'Check cabling', assignee: 'u-fatima', team: 'g-support', due_at: '2026-12-31T08:00:00.000Z' });
  await p.records.create(S, 'work_order', { id: 'wo-3', title: 'Secret site visit', assignee: 'u-fatima', team: 'g-support', secret_site: true, due_at: '2026-11-01T08:00:00.000Z' });
  await p.records.create(S, 'work_order', { id: 'wo-4', title: 'Finished', assignee: 'u-fatima', team: 'g-support', state: 'done' });
  await p.records.create(S, 'work_order', { id: 'wo-5', title: 'No deadline', team: 'g-support' });
  await p.records.create(S, 'user', { id: 'u-planner', name: 'Planner Example', kind: 'staff', roles: ['planner'] });
  const as = async (id: string) => (await p.subjectFor(id))!;
  return { p, as };
}

const keys = (r: { items: { table: string; id: string }[] }) => r.items.map((i) => `${i.table}/${i.id}`);

/** The same work through RecordService.list on each table: the work list may never differ from it. */
async function expected(p: Platform, s: Subject, view: WorkView): Promise<Set<string>> {
  const out = new Set<string>();
  const specs: [string, string, string, string, string[]][] = [
    ['case', 'assigned_to', 'assignment_group', 'status', ['new', 'in_progress', 'awaiting_customer']],
    ['work_order', 'assignee', 'team', 'state', ['open']],
  ];
  for (const [table, assigned, group, status, open] of specs) {
    const filter: Record<string, unknown> = { [status]: { $in: open } };
    if (view.kind === 'mine') filter[assigned] = s.id;
    else if (view.kind === 'unassigned') filter[assigned] = null;
    else filter[group] = view.group;
    try {
      for (const row of (await p.records.list(s, table, { filter, limit: 200 })).rows) out.add(`${table}/${row.id}`);
    } catch (err: any) {
      if (err.status !== 403) throw err; // may not filter on that field: the table is left out
    }
  }
  return out;
}

test('Work items are exactly the open records the user may read, for every user and view', async () => {
  const { p, as } = await setup();
  const views: WorkView[] = [{ kind: 'mine' }, { kind: 'unassigned' }, { kind: 'group', group: 'g-support' }, { kind: 'group', group: 'g-enterprise' }];
  for (const user of ['u-anne', 'u-sam', 'u-fatima', 'u-joris', 'u-linda', 'u-pieter', 'u-planner']) {
    const s = await as(user);
    for (const view of views) {
      const got = await listWork(p, s, { view, limit: 200 });
      assert.deepEqual(new Set(keys(got)), await expected(p, s, view), `${user} ${JSON.stringify(view)}`);
      assert.equal(got.total, got.items.length);
    }
  }
});

test('My work: across tables, earliest deadline first, nothing closed and nothing hidden', async () => {
  const { p, as } = await setup();
  const mine = await listWork(p, await as('u-fatima'), { view: { kind: 'mine' } });
  assert.deepEqual(keys(mine), ['work_order/wo-1', 'case/case-1', 'work_order/wo-2'], 'sorted by deadline across both tables');
  const [first, second] = mine.items;
  assert.deepEqual(
    { display: first.display, assignedTo: first.assignedTo, group: first.group, status: first.status, due: first.due, priority: first.priority },
    { display: 'Replace router', assignedTo: 'u-fatima', group: 'g-support', status: 'open', due: '2026-12-01T08:00:00.000Z', priority: null },
  );
  assert.equal(second.display, 'CS0000001');
  assert.equal(second.priority, second.record.priority);
  assert.equal(second.due, second.record.resolution_due);
  assert.ok(second.record.resolution_sla, 'the record is presented as RecordService presents it');

  const desc = await listWork(p, await as('u-fatima'), { view: { kind: 'mine' }, order: 'desc' });
  assert.deepEqual(keys(desc), ['work_order/wo-2', 'case/case-1', 'work_order/wo-1']);
  const page = await listWork(p, await as('u-fatima'), { view: { kind: 'mine' }, offset: 1, limit: 1 });
  assert.deepEqual(keys(page), ['case/case-1']);
  assert.equal(page.total, 3);
});

test('Group queues and unassigned work; an empty or unknown group is an empty list', async () => {
  const { p, as } = await setup();
  const sam = await as('u-sam');
  const support = await listWork(p, sam, { view: { kind: 'group', group: 'g-support' }, limit: 200 });
  assert.equal(keys(support).at(-1), 'work_order/wo-5', 'an item without a deadline comes last');
  assert.ok(!keys(support).includes('work_order/wo-3'), 'not the secret site');
  await p.records.create(SYSTEM_SUBJECT, 'group', { id: 'g-empty', name: 'Empty queue' });
  for (const group of ['g-empty', 'g-does-not-exist']) {
    assert.deepEqual(await listWork(p, sam, { view: { kind: 'group', group } }), { items: [], total: 0, offset: 0, limit: 50 });
  }
  const unassigned = await listWork(p, sam, { view: { kind: 'unassigned' }, limit: 200 });
  assert.ok(unassigned.items.every((i) => i.assignedTo === null));
  assert.ok(keys(unassigned).includes('work_order/wo-5'));
});

test('A deadline the user may not read is not used to sort, and is not shown', async () => {
  const { p, as } = await setup();
  const planner = await as('u-planner');
  const queue = await listWork(p, planner, { view: { kind: 'group', group: 'g-support' }, limit: 200 });
  const orders = queue.items.filter((i) => i.table === 'work_order');
  assert.deepEqual(orders.map((i) => i.id), ['wo-1', 'wo-2', 'wo-3', 'wo-5'], 'without a readable deadline the order is by id');
  assert.ok(orders.every((i) => i.due === null && i.record.due_at === undefined));
});

test('The view parameter and the task definition are checked', async () => {
  assert.deepEqual(parseWorkView(null), { kind: 'mine' });
  assert.deepEqual(parseWorkView('group:g-support'), { kind: 'group', group: 'g-support' });
  for (const bad of ['all', 'group:', 'mine ']) assert.throws(() => parseWorkView(bad), (e: any) => e.status === 400, bad);

  const schema = new SchemaRegistry();
  schema.define({ name: 'user', label: 'Users', fields: [] }, 'core');
  schema.define({ name: 'group', label: 'Groups', fields: [] }, 'core');
  schema.define(
    {
      name: 'job',
      label: 'Jobs',
      task: { assignedTo: 'owner', group: 'team', status: 'state', open: ['open'] },
      fields: [
        { name: 'owner', type: 'string' },
        { name: 'team', type: 'reference', ref: 'group' },
        { name: 'state', type: 'choice', choices: [{ value: 'open', label: 'Open' }] },
      ],
    },
    'test',
  );
  assert.throws(() => schema.validateReferences(), /task\.assignedTo must name a reference to 'user'/);
});

test('GET /api/work serves the views with paging, and /api/meta shows which tables hold work items', async (t) => {
  const { p } = await setup();
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string, user = 'u-fatima') => {
    const res = await fetch(base + path, { headers: { 'x-servry-user': user } });
    return { status: res.status, json: (await res.json()) as any };
  };
  const mine = await get('/api/work');
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.json.items.map((i: any) => i.id), ['wo-1', 'case-1', 'wo-2']);
  const page = await get('/api/work?view=group:g-support&limit=1&offset=1&order=desc');
  assert.equal(page.json.items.length, 1);
  assert.equal(page.json.limit, 1);
  assert.equal((await get('/api/work?view=everything')).status, 400);
  assert.equal((await fetch(base + '/api/work')).status, 401);
  const meta = await get('/api/meta');
  assert.equal(meta.json.tables.case.task.due, 'resolution_due');
  assert.equal(meta.json.tables.group.task, null);
});
