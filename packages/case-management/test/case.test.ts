// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform, coreModule } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

/** Platform met voorbeelddata en een vaste klok: maandag 30 november 2026, 11:00 in Amsterdam. */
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

test('Elke rol ziet precies de juiste zaken', async () => {
  const { p, as } = await setup();
  const list = async (u: string) => numbers((await p.records.list(await as(u), 'case', { limit: 200 })).rows);
  assert.equal((await list('u-sam')).length, 8, 'casemanager ziet alles, ook vertrouwelijk');
  assert.ok(!(await list('u-fatima')).includes('CS0000006'), 'agent van een andere groep ziet vertrouwelijke zaak niet');
  assert.ok((await list('u-joris')).includes('CS0000006'), 'agent van de groep ziet de vertrouwelijke zaak wel');
  assert.deepEqual((await list('u-pieter')), ['CS0000001', 'CS0000007'], 'klant ziet alleen eigen zaken');
  assert.deepEqual((await list('u-linda')), ['CS0000001', 'CS0000002', 'CS0000007'], 'klantbeheerder ziet ook onderliggend account, niet vertrouwelijk');
  assert.deepEqual((await list('u-eva')), ['CS0000003', 'CS0000004', 'CS0000008']);
  await assert.rejects(async () => await p.records.get(await as('u-eva'), 'case', 'case-1'), (e: any) => e.status === 404);
});

test('Klanten zien geen interne velden en geen interne notities', async () => {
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

test('Klant meldt een zaak: standaardwaarden, portaal en SLA via het contract van het hoofdaccount', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-pieter'), 'case', { subject: 'Printer doet het niet', priority: '3' });
  assert.equal(c.account, 'a-bouw-zwolle');
  assert.equal(c.contact, 'c-pieter');
  assert.equal(c.channel, 'portal');
  assert.match(c.number, /^CS\d{7}$/);
  const full = (await p.records.load('case', c.id))!;
  assert.equal(full.contract, 'k-bouw');
  assert.equal(full.sla_policy, 'sla-zilver');
  // Zilver P3: reactie binnen 240 werkminuten (07:00–20:00): maandag 11:00 + 4u = 15:00 lokaal
  assert.equal(full.response_due, '2026-11-30T14:00:00.000Z');
});

test('Klant kan geen P1 melden en geen zaak voor een ander account', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'Alles ligt plat', priority: '1' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'case', { subject: 'X', assignment_group: 'g-support' }), /may not fill in/);
});

test('Zonder contract geldt het standaard SLA-beleid', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-fatima'), 'case', { subject: 'Vraag', account: 'a-gemeente', contact: 'c-mark' });
  const full = (await p.records.load('case', c.id))!;
  assert.equal(full.contract, null);
  assert.equal(full.sla_policy, 'sla-brons');
});

test('Wachten op klant pauzeert de oplos-SLA; een reactie van de klant hervat hem', async () => {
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

test('Eerste reactie van een medewerker zet first_response_at', async () => {
  const { p, as } = await setup();
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, null);
  await p.records.create(await as('u-fatima'), 'case_note', { case: 'case-2', kind: 'work_note', body: 'Intern: even uitzoeken.' });
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, null, 'interne notitie telt niet als reactie');
  await p.records.create(await as('u-fatima'), 'case_note', { case: 'case-2', body: 'We zoeken het uit.' });
  assert.equal((await p.records.load('case', 'case-2'))!.first_response_at, '2026-11-30T10:00:00.000Z');
});

test('Agents: eigen groep bijwerken en doorzetten mag, andermans groep niet', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-3', { priority: '2' }), (e: any) => e.status === 403);
  const moved = await p.records.update(await as('u-fatima'), 'case', 'case-1', { assignment_group: 'g-enterprise', assigned_to: null });
  assert.equal(moved.assignment_group, 'g-enterprise');
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-1', { priority: '1' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-2', { confidential: true }), /may not change these fields: confidential/);
});

test('Gesloten zaken zijn op slot, behalve voor casemanagers', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-7', { subject: 'X' }), (e: any) => e.status === 403);
  const e = await p.access.explain(await as('u-fatima'), 'case', 'update', (await p.records.load('case', 'case-7'))!);
  assert.match(e.reason, /cm\.case\.closed\.locked/);
  assert.equal((await p.records.update(await as('u-sam'), 'case', 'case-7', { subject: 'Nieuwe gebruiker aangemaakt' })).subject, 'Nieuwe gebruiker aangemaakt');
});

test('Bedrijfsregels: oplossing verplicht, behandelaar moet lid van de groep zijn', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved' }), /resolution notes/);
  const ok = await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Cache gewist.' });
  assert.equal(ok.status, 'resolved');
  assert.ok((await p.records.load('case', 'case-1'))!.resolved_at);
  await assert.rejects(async () => await p.records.update(await as('u-sam'), 'case', 'case-2', { assignment_group: 'g-support', assigned_to: 'u-joris' }), /not a member/);
});

test('Klant kan alleen een opgeloste zaak sluiten of heropenen', async () => {
  const { p, as } = await setup();
  await assert.rejects(async () => await p.records.update(await as('u-pieter'), 'case', 'case-1', { status: 'closed' }), /only close or reopen/);
  await p.records.update(await as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Opgelost.' });
  const closed = await p.records.update(await as('u-pieter'), 'case', 'case-1', { status: 'closed' });
  assert.equal(closed.status, 'closed');
  await assert.rejects(async () => await p.records.update(await as('u-pieter'), 'case', 'case-1', { description: 'nog iets' }), (e: any) => status(e) === 403);
});

test('Klantbeheerder beheert contactpersonen binnen eigen accounts, zonder beheerdersrechten uit te delen', async () => {
  const { p, as } = await setup();
  const c = await p.records.create(await as('u-linda'), 'contact', { name: 'Nieuwe Collega', account: 'a-bouw-zwolle', email: 'collega@bouwgroep-noord.test' });
  assert.equal(c.account, 'a-bouw-zwolle');
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.create(await as('u-linda'), 'contact', { name: 'X', account: 'a-bouw', is_account_admin: true }), /may not fill in/);
  await assert.rejects(async () => await p.records.create(await as('u-pieter'), 'contact', { name: 'X', account: 'a-bouw-zwolle' }), (e: any) => e.status === 403);
  await assert.rejects(async () => await p.records.update(await as('u-linda'), 'contact', c.id, { account: 'a-zorg' }), (e: any) => e.status === 400 || e.status === 403);
});
