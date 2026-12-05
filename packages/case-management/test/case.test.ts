// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform, coreModule } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

/** Platform with sample data and a fixed clock: Monday 30 November 2026, 11:00 in Amsterdam. */
async function setup() {
  let now = new Date('2026-11-30T10:00:00Z');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, caseManagementModule], clock: () => now });
  await p.seed();
  const as = async (id: string) => (await p.subjectFor(id))!;
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  return { p, as, advance };
}

const numbers = (rows: { number?: string }[]) => rows.map((r) => r.number).sort();
const status = (e: any) => e.status;

test('Each role sees exactly the right cases', async () => {
  const { p, as } = await setup();
  const list = async (u: string) => numbers((await p.records.list(await as(u), 'case', { limit: 200 })).rows);
  assert.equal((await list('u-sam')).length, 8, 'a case manager sees everything, confidential too');
  assert.ok(!(await list('u-fatima')).includes('CS0000006'), 'an agent of another group does not see the confidential case');
  assert.ok((await list('u-joris')).includes('CS0000006'), 'an agent of the group does see the confidential case');
  assert.deepEqual((await list('u-pieter')), ['CS0000001', 'CS0000007'], 'a customer only sees their own cases');
  assert.deepEqual((await list('u-linda')), ['CS0000001', 'CS0000002', 'CS0000007'], 'a customer admin also sees the child account, not confidential');
  assert.deepEqual((await list('u-eva')), ['CS0000003', 'CS0000004', 'CS0000008']);
  await assert.rejects(async () => await p.records.get(await as('u-eva'), 'case', 'case-1'), (e: any) => e.status === 404);
});

test('Customers see no internal fields and no internal notes', async () => {
  const { p, as } = await setup();
  const c = await p.records.get(await as('u-pieter'), 'case', 'case-1');
  for (const f of ['assignment_group', 'confidential', 'sla_paused_at', 'sla_policy', 'contract']) assert.equal(c[f], undefined, f);
  assert.ok(c.resolution_sla && c.response_sla);
  const notes = (await p.records.list(await as('u-pieter'), 'case_note', { filter: { case: 'case-1' } })).rows;
  assert.equal(notes.length, 2);
  assert.ok(notes.every((n) => n.kind === 'comment'));
  assert.equal((await p.records.list(await as('u-fatima'), 'case_note', { filter: { case: 'case-1' } })).total, 3);
  await assert.rejects(async () => await p.records.list(await as('u-pieter'), 'case', { filter: { assignment_group: 'g-support' } }), (e: any) => e.status === 403);
});

test('A customer reports a case: defaults, portal and SLA through the parent account contract', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-pieter'), 'case', { subject: 'Printer does not work', priority: '3' });
  assert.equal(c.account, 'a-bouw-zwolle');
  assert.equal(c.contact, 'c-pieter');
  assert.equal(c.channel, 'portal');
  assert.match(c.number, /^CS\d{7}$/);
  const full = (await p.records.load('case', c.id))!;
  assert.equal(full.contract, 'k-bouw');
  assert.equal(full.sla_policy, 'sla-zilver');
  // Zilver P3: response within 240 working minutes (07:00–20:00): Monday 11:00 + 4h = 15:00 local
  assert.equal(full.response_due, '2026-11-30T14:00:00.000Z');
});

test('A customer cannot report a P1 or a case for another account', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'Alles ligt plat', priority: '1' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'X', assignment_group: 'g-support' }), /may not fill in/);
});

test('Without a contract the default SLA policy applies', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-fatima'), 'case', { subject: 'Question', account: 'a-gemeente', contact: 'c-mark' });
  const full = (await p.records.load('case', c.id))!;
  assert.equal(full.contract, null);
  assert.equal(full.sla_policy, 'sla-brons');
});

test('Waiting for the customer pauses the resolution SLA; a reply from the customer resumes it', async () => {
  const { p, as, advance } = await setup();
  const before = (await p.records.load('case', 'case-1'))!;
  await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'awaiting_customer' });
  const paused = await p.records.get(await as('u-fatima'), 'case', 'case-1');
  assert.equal(paused.resolution_sla.status, 'paused');
  advance(120);
  await p.records.create(await as('u-pieter'), 'case_note', { case: 'case-1', body: 'Hier is de informatie.' });
  const after = (await p.records.load('case', 'case-1'))!;
  assert.equal(after.status, 'in_progress');
  assert.equal(after.sla_paused_at, null);
  assert.equal(after.sla_paused_minutes, 120);
  assert.equal(new Date(after.resolution_due).getTime() - new Date(before.resolution_due).getTime(), 120 * 60_000);
});

test('The first reply from a staff member sets first_response_at', async () => {
  const { p, as } = await setup();
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, null);
  await p.records.create(await as('u-fatima'), 'case_note', { case: 'case-2', kind: 'work_note', body: 'Internal: looking into it.' });
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, null, 'an internal note does not count as a response');
  await p.records.create(await as('u-fatima'), 'case_note', { case: 'case-2', body: 'We are looking into it.' });
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, '2026-11-30T10:00:00.000Z');
});

test('Agents: updating and reassigning in their own group is allowed, in another group not', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-3', { priority: '2' }), (e: any) => e.status === 403);
  const moved = await p.records.update(await as('u-fatima'), 'case', 'case-1', { assignment_group: 'g-enterprise', assigned_to: null });
  assert.equal(moved.assignment_group, 'g-enterprise');
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-1', { priority: '1' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-2', { confidential: true }), /may not change these fields: confidential/);
});

test('Closed cases are locked, except for case managers', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-7', { subject: 'X' }), (e: any) => e.status === 403);
  const e = await p.access.explain(await as('u-fatima'), 'case', 'update', (await p.records.load('case', 'case-7'))!);
  assert.match(e.reason, /cm\.case\.closed\.locked/);
  assert.equal((await p.records.update(await as('u-sam'), 'case', 'case-7', { subject: 'New user created' })).subject, 'New user created');
});

test('Business rules: resolution required, assignee must be a member of the group', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved' }), /resolution notes/);
  const ok = await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Cache gewist.' });
  assert.equal(ok.status, 'resolved');
  assert.ok((await p.records.load('case', 'case-1'))!.resolved_at);
  await assert.rejects(async () => await p.records.update(await as('u-sam'), 'case', 'case-2', { assignment_group: 'g-support', assigned_to: 'u-joris' }), /not a member/);
});

test('A customer can only close or reopen a resolved case', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-pieter'), 'case', 'case-1', { status: 'closed' }), /only close or reopen/);
  await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Opgelost.' });
  const closed = await p.records.update(await as('u-pieter'), 'case', 'case-1', { status: 'closed' });
  assert.equal(closed.status, 'closed');
  await assert.rejects(async () => await p.records.update(await as('u-pieter'), 'case', 'case-1', { description: 'something else' }), (e: any) => status(e) === 403);
});

test('A customer admin manages contacts within their own accounts, without granting admin rights', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-linda'), 'contact', { name: 'New Colleague', account: 'a-bouw-zwolle', email: 'collega@bouwgroep-noord.test' });
  assert.equal(c.account, 'a-bouw-zwolle');
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-bouw', is_account_admin: true }), /may not fill in/);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'contact', { name: 'X', account: 'a-bouw-zwolle' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.update(await as('u-linda'), 'contact', c.id, { account: 'a-zorg' }), (e: any) => e.status === 400 || e.status === 403);
});
