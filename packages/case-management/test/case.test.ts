// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform, coreModule } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';

/** Platform met voorbeelddata en een vaste klok: maandag 30 november 2026, 11:00 in Amsterdam. */
function setup() {
  let now = new Date('2026-11-30T10:00:00Z');
  const p = new Platform({ modules: [coreModule, caseManagementModule], clock: () => now });
  p.seed();
  const as = (id: string) => p.subjectFor(id)!;
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  return { p, as, advance };
}

const numbers = (rows: { number?: string }[]) => rows.map((r) => r.number).sort();
const status = (e: any) => e.status;

test('Elke rol ziet precies de juiste zaken', () => {
  const { p, as } = setup();
  const list = (u: string) => numbers(p.records.list(as(u), 'case', { limit: 200 }).rows);
  assert.equal(list('u-sam').length, 8, 'casemanager ziet alles, ook vertrouwelijk');
  assert.ok(!list('u-fatima').includes('CS0000006'), 'agent van een andere groep ziet vertrouwelijke zaak niet');
  assert.ok(list('u-joris').includes('CS0000006'), 'agent van de groep ziet de vertrouwelijke zaak wel');
  assert.deepEqual(list('u-pieter'), ['CS0000001', 'CS0000007'], 'klant ziet alleen eigen zaken');
  assert.deepEqual(list('u-linda'), ['CS0000001', 'CS0000002', 'CS0000007'], 'klantbeheerder ziet ook onderliggend account, niet vertrouwelijk');
  assert.deepEqual(list('u-eva'), ['CS0000003', 'CS0000004', 'CS0000008']);
  assert.throws(() => p.records.get(as('u-eva'), 'case', 'case-1'), (e: any) => e.status === 404);
});

test('Klanten zien geen interne velden en geen interne notities', () => {
  const { p, as } = setup();
  const c = p.records.get(as('u-pieter'), 'case', 'case-1');
  for (const f of ['assignment_group', 'confidential', 'sla_paused_at', 'sla_policy', 'contract']) assert.equal(c[f], undefined, f);
  assert.ok(c.resolution_sla && c.response_sla);
  const notes = p.records.list(as('u-pieter'), 'case_note', { filter: { case: 'case-1' } }).rows;
  assert.equal(notes.length, 2);
  assert.ok(notes.every((n) => n.kind === 'comment'));
  assert.equal(p.records.list(as('u-fatima'), 'case_note', { filter: { case: 'case-1' } }).total, 3);
  assert.throws(() => p.records.list(as('u-pieter'), 'case', { filter: { assignment_group: 'g-support' } }), (e: any) => e.status === 403);
});

test('Klant meldt een zaak: standaardwaarden, portaal en SLA via het contract van het hoofdaccount', () => {
  const { p, as } = setup();
  const c = p.records.create(as('u-pieter'), 'case', { subject: 'Printer doet het niet', priority: '3' });
  assert.equal(c.account, 'a-bouw-zwolle');
  assert.equal(c.contact, 'c-pieter');
  assert.equal(c.channel, 'portal');
  assert.match(c.number, /^CS\d{7}$/);
  const full = p.records.load('case', c.id)!;
  assert.equal(full.contract, 'k-bouw');
  assert.equal(full.sla_policy, 'sla-zilver');
  // Zilver P3: reactie binnen 240 werkminuten (07:00–20:00): maandag 11:00 + 4u = 15:00 lokaal
  assert.equal(full.response_due, '2026-11-30T14:00:00.000Z');
});

test('Klant kan geen P1 melden en geen zaak voor een ander account', () => {
  const { p, as } = setup();
  assert.throws(() => p.records.create(as('u-pieter'), 'case', { subject: 'Alles ligt plat', priority: '1' }), (e: any) => e.status === 403);
  assert.throws(() => p.records.create(as('u-pieter'), 'case', { subject: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  assert.throws(() => p.records.create(as('u-pieter'), 'case', { subject: 'X', assignment_group: 'g-support' }), /niet invullen/);
});

test('Zonder contract geldt het standaard SLA-beleid', () => {
  const { p, as } = setup();
  const c = p.records.create(as('u-fatima'), 'case', { subject: 'Vraag', account: 'a-gemeente', contact: 'c-mark' });
  const full = p.records.load('case', c.id)!;
  assert.equal(full.contract, null);
  assert.equal(full.sla_policy, 'sla-brons');
});

test('Wachten op klant pauzeert de oplos-SLA; een reactie van de klant hervat hem', () => {
  const { p, as, advance } = setup();
  const before = p.records.load('case', 'case-1')!;
  p.records.update(as('u-fatima'), 'case', 'case-1', { status: 'awaiting_customer' });
  const paused = p.records.get(as('u-fatima'), 'case', 'case-1');
  assert.equal(paused.resolution_sla.status, 'paused');
  advance(120);
  p.records.create(as('u-pieter'), 'case_note', { case: 'case-1', body: 'Hier is de informatie.' });
  const after = p.records.load('case', 'case-1')!;
  assert.equal(after.status, 'in_progress');
  assert.equal(after.sla_paused_at, null);
  assert.equal(after.sla_paused_minutes, 120);
  assert.equal(new Date(after.resolution_due).getTime() - new Date(before.resolution_due).getTime(), 120 * 60_000);
});

test('Eerste reactie van een medewerker zet first_response_at', () => {
  const { p, as } = setup();
  assert.equal(p.records.load('case', 'case-2')!.first_response_at, null);
  p.records.create(as('u-fatima'), 'case_note', { case: 'case-2', kind: 'work_note', body: 'Intern: even uitzoeken.' });
  assert.equal(p.records.load('case', 'case-2')!.first_response_at, null, 'interne notitie telt niet als reactie');
  p.records.create(as('u-fatima'), 'case_note', { case: 'case-2', body: 'We zoeken het uit.' });
  assert.equal(p.records.load('case', 'case-2')!.first_response_at, '2026-11-30T10:00:00.000Z');
});

test('Agents: eigen groep bijwerken en doorzetten mag, andermans groep niet', () => {
  const { p, as } = setup();
  assert.throws(() => p.records.update(as('u-fatima'), 'case', 'case-3', { priority: '2' }), (e: any) => e.status === 403);
  const moved = p.records.update(as('u-fatima'), 'case', 'case-1', { assignment_group: 'g-enterprise', assigned_to: null });
  assert.equal(moved.assignment_group, 'g-enterprise');
  assert.throws(() => p.records.update(as('u-fatima'), 'case', 'case-1', { priority: '1' }), (e: any) => e.status === 403);
  assert.throws(() => p.records.update(as('u-fatima'), 'case', 'case-2', { confidential: true }), /niet wijzigen: confidential/);
});

test('Gesloten zaken zijn op slot, behalve voor casemanagers', () => {
  const { p, as } = setup();
  assert.throws(() => p.records.update(as('u-fatima'), 'case', 'case-7', { subject: 'X' }), (e: any) => e.status === 403);
  const e = p.access.explain(as('u-fatima'), 'case', 'update', p.records.load('case', 'case-7')!);
  assert.match(e.reason, /cm\.case\.closed\.locked/);
  assert.equal(p.records.update(as('u-sam'), 'case', 'case-7', { subject: 'Nieuwe gebruiker aangemaakt' }).subject, 'Nieuwe gebruiker aangemaakt');
});

test('Bedrijfsregels: oplossing verplicht, behandelaar moet lid van de groep zijn', () => {
  const { p, as } = setup();
  assert.throws(() => p.records.update(as('u-fatima'), 'case', 'case-1', { status: 'resolved' }), /oplossing/);
  const ok = p.records.update(as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Cache gewist.' });
  assert.equal(ok.status, 'resolved');
  assert.ok(p.records.load('case', 'case-1')!.resolved_at);
  assert.throws(() => p.records.update(as('u-sam'), 'case', 'case-2', { assignment_group: 'g-support', assigned_to: 'u-joris' }), /geen lid/);
});

test('Klant kan alleen een opgeloste zaak sluiten of heropenen', () => {
  const { p, as } = setup();
  assert.throws(() => p.records.update(as('u-pieter'), 'case', 'case-1', { status: 'closed' }), /alleen sluiten of heropenen/);
  p.records.update(as('u-fatima'), 'case', 'case-1', { status: 'resolved', resolution_notes: 'Opgelost.' });
  const closed = p.records.update(as('u-pieter'), 'case', 'case-1', { status: 'closed' });
  assert.equal(closed.status, 'closed');
  assert.throws(() => p.records.update(as('u-pieter'), 'case', 'case-1', { description: 'nog iets' }), (e: any) => status(e) === 403);
});

test('Klantbeheerder beheert contactpersonen binnen eigen accounts, zonder beheerdersrechten uit te delen', () => {
  const { p, as } = setup();
  const c = p.records.create(as('u-linda'), 'contact', { name: 'Nieuwe Collega', account: 'a-bouw-zwolle', email: 'collega@bouwgroep-noord.test' });
  assert.equal(c.account, 'a-bouw-zwolle');
  assert.throws(() => p.records.create(as('u-linda'), 'contact', { name: 'X', account: 'a-zorg' }), (e: any) => e.status === 403);
  assert.throws(() => p.records.create(as('u-linda'), 'contact', { name: 'X', account: 'a-bouw', is_account_admin: true }), /niet invullen/);
  assert.throws(() => p.records.create(as('u-pieter'), 'contact', { name: 'X', account: 'a-bouw-zwolle' }), (e: any) => e.status === 403);
  assert.throws(() => p.records.update(as('u-linda'), 'contact', c.id, { account: 'a-zorg' }), (e: any) => e.status === 400 || e.status === 403);
});
