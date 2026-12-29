// SPDX-License-Identifier: AGPL-3.0-or-later
// Notifications (T20): who gets which notification, nobody about a record they may not read, and everyone sees and
// marks only their own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer, notify } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../core/test/helpers/db.ts';

async function setup(t: { after: (fn: () => void) => void }) {
  let now = new Date('2026-12-07T09:00:00Z');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule], clock: () => now });
  await p.seed();
  // The sample data assigns cases too; start every test without notifications.
  await p.store.run('DELETE FROM "notification"');
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = async (user: string, method: string, path: string, body?: unknown) => {
    now = new Date(now.getTime() + 60_000);
    const r = await fetch(`${base}${path}`, { method, headers: { 'x-servry-user': user, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  const mine = async (user: string) => (await api(user, 'GET', '/api/notifications')).json as { items: any[]; unread: number };
  const kinds = async (user: string) => (await mine(user)).items.map((n) => `${n.kind}:${n.record_id}`).sort();
  return { p, api, mine, kinds };
}

async function newCase(p: Platform, fields: Record<string, unknown> = {}) {
  return p.records.create(SYSTEM_SUBJECT, 'case', {
    subject: 'Printer offline',
    account: 'a-bouw',
    contact: 'c-linda',
    priority: '3',
    assignment_group: 'g-support',
    ...fields,
  });
}

test('assignment, status changes and replies reach the other party, never the actor', async (t) => {
  const { p, api, mine, kinds } = await setup(t);
  const c = await newCase(p);
  const id = String(c.id);

  // Anne assigns the case to Fatima: Fatima is notified, Anne is not.
  assert.equal((await api('u-anne', 'PATCH', `/api/t/case/${id}`, { assigned_to: 'u-fatima' })).status, 200);
  assert.deepEqual(await kinds('u-fatima'), [`assigned:${id}`]);
  assert.deepEqual(await kinds('u-anne'), []);
  const first = (await mine('u-fatima')).items[0];
  assert.equal(first.title, `Assigned to you: ${c.number} Printer offline`);
  assert.equal(first.actor, 'u-anne');
  assert.equal(first.record_table, 'case');

  // Fatima changes the status: the requester (Linda) hears about it; Fatima herself does not.
  assert.equal((await api('u-fatima', 'PATCH', `/api/t/case/${id}`, { status: 'in_progress' })).status, 200);
  assert.deepEqual(await kinds('u-linda'), [`status_changed:${id}`]);
  assert.match((await mine('u-linda')).items[0].title, /is now In progress$/);
  assert.deepEqual(await kinds('u-fatima'), [`assigned:${id}`]);

  // A staff reply reaches the requester; an internal note reaches nobody.
  await api('u-fatima', 'POST', '/api/t/case_note', { case: id, kind: 'comment', body: 'We are on it.' });
  await api('u-fatima', 'POST', '/api/t/case_note', { case: id, kind: 'work_note', body: 'Internal.' });
  assert.deepEqual(await kinds('u-linda'), [`reply:${id}`, `status_changed:${id}`]);

  // The requester's reply reaches the assignee.
  assert.equal((await api('u-linda', 'POST', '/api/t/case_note', { case: id, body: 'Thanks!' })).status, 201);
  assert.deepEqual(await kinds('u-fatima'), [`assigned:${id}`, `reply:${id}`]);
  assert.equal((await mine('u-fatima')).unread, 2);
});

test('nobody is notified about a record they may not read', async (t) => {
  const { p, api, kinds } = await setup(t);
  // A confidential case: the requester may not read it, so a reply or status change does not reach her.
  const c = await newCase(p, { confidential: true, assigned_to: 'u-fatima' });
  const id = String(c.id);
  await api('u-fatima', 'POST', '/api/t/case_note', { case: id, kind: 'comment', body: 'Confidential reply.' });
  await api('u-fatima', 'PATCH', `/api/t/case/${id}`, { status: 'in_progress' });
  assert.deepEqual(await kinds('u-linda'), []);
  // Joris (another group) may not read a confidential case of Support: notify() refuses, whoever asks.
  assert.equal(await notify(p, { user: 'u-joris', kind: 'assigned', table: 'case', record: c, title: 'x' }), null);
  // An inactive user gets nothing either.
  await p.records.update(SYSTEM_SUBJECT, 'user', 'u-joris', { active: false });
  const open = await newCase(p);
  assert.equal(await notify(p, { user: 'u-joris', kind: 'assigned', table: 'case', record: open, title: 'x' }), null);
  assert.ok(await notify(p, { user: 'u-fatima', kind: 'assigned', table: 'case', record: open, title: 'x' }));
});

test('everyone sees and marks only their own notifications', async (t) => {
  const { p, api, mine } = await setup(t);
  const c = await newCase(p);
  await api('u-anne', 'PATCH', `/api/t/case/${c.id}`, { assigned_to: 'u-fatima' });
  await api('u-anne', 'PATCH', `/api/t/case/${c.id}`, { status: 'in_progress' });
  const [n] = (await mine('u-fatima')).items;

  // Others cannot read, mark or change it; not even through the generic table API.
  assert.equal((await api('u-joris', 'GET', `/api/t/notification/${n.id}`)).status, 404);
  assert.equal((await api('u-linda', 'POST', `/api/notifications/${n.id}/read`)).status, 404);
  assert.equal((await api('u-joris', 'GET', '/api/t/notification')).json.rows.filter((x: any) => x.user === 'u-fatima').length, 0);
  assert.equal((await api('u-fatima', 'PATCH', `/api/t/notification/${n.id}`, { title: 'changed' })).status, 403);
  assert.equal((await api('u-fatima', 'POST', '/api/t/notification', { user: 'u-joris', kind: 'reply', record_table: 'case', record_id: 'x', title: 'spoof' })).status, 403);

  const read = await api('u-fatima', 'POST', `/api/notifications/${n.id}/read`);
  assert.equal(read.status, 200);
  assert.ok(read.json.read_at);
  assert.equal((await mine('u-fatima')).unread, 1, 'the assignment is still unread');
  assert.equal((await api('u-fatima', 'GET', '/api/notifications?unread=1')).json.items.length, 1);

  await api('u-fatima', 'PATCH', `/api/t/case/${c.id}`, { status: 'awaiting_customer' });
  await api('u-fatima', 'PATCH', `/api/t/case/${c.id}`, { assigned_to: null });
  await api('u-anne', 'PATCH', `/api/t/case/${c.id}`, { assigned_to: 'u-fatima' });
  assert.equal((await mine('u-fatima')).unread, 2);
  assert.deepEqual((await api('u-fatima', 'POST', '/api/notifications/read-all')).json, { marked: 2 });
  assert.equal((await mine('u-fatima')).unread, 0);
  assert.equal((await mine('u-linda')).unread, 2, 'Linda’s notifications are untouched');
});

test('the email preference is per user and only takes true or false', async (t) => {
  const { p, api } = await setup(t);
  assert.deepEqual((await api('u-fatima', 'GET', '/api/notifications/preferences')).json, { email: false });
  assert.deepEqual((await api('u-fatima', 'PUT', '/api/notifications/preferences', { email: true })).json, { email: true });
  assert.equal((await p.records.load('user', 'u-fatima'))!.notify_email, true);
  assert.equal((await p.records.load('user', 'u-joris'))!.notify_email, false);
  assert.equal((await api('u-fatima', 'PUT', '/api/notifications/preferences', { email: 'yes' })).status, 400);
  assert.equal((await api('u-fatima', 'PUT', '/api/notifications/preferences', { email: true, roles: ['admin'] })).status, 400);
  assert.deepEqual((await p.records.load('user', 'u-fatima'))!.roles, ['agent']);
});
