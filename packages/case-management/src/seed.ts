// SPDX-License-Identifier: AGPL-3.0-or-later
// Voorbeelddata met fictieve organisaties en personen, voor demo en ontwikkeling.

import type { Platform } from '@servry/core';
import { SYSTEM_SUBJECT } from '@servry/core';

export async function seed(p: Platform): Promise<void> {
  const S = SYSTEM_SUBJECT;
  const r = p.records;
  const now = p.now().getTime();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const H = 60;
  const D = 24 * H;

  await r.create(S, 'user', { id: 'u-linda', name: 'Linda Smit', email: 'linda@bouwgroep-noord.test', kind: 'customer' });
  await r.create(S, 'user', { id: 'u-pieter', name: 'Pieter Visser', email: 'pieter@bouwgroep-noord.test', kind: 'customer' });
  await r.create(S, 'user', { id: 'u-eva', name: 'Eva Mulder', email: 'eva@zorggroep-oost.test', kind: 'customer' });

  await r.create(S, 'account', { id: 'a-bouw', name: 'Bouwgroep Noord', industry: 'Bouw', website: 'https://bouwgroep-noord.test' });
  await r.create(S, 'account', { id: 'a-bouw-zwolle', name: 'Bouwgroep Noord – Zwolle', parent: 'a-bouw', industry: 'Bouw' });
  await r.create(S, 'account', { id: 'a-zorg', name: 'Zorggroep Oost', industry: 'Zorg', notes: 'Bedrijfskritisch: roostersysteem' });
  await r.create(S, 'account', { id: 'a-gemeente', name: 'Gemeente Lindewaard', industry: 'Overheid' });

  await r.create(S, 'contact', { id: 'c-linda', name: 'Linda Smit', email: 'linda@bouwgroep-noord.test', account: 'a-bouw', user: 'u-linda', is_account_admin: true });
  await r.create(S, 'contact', { id: 'c-pieter', name: 'Pieter Visser', email: 'pieter@bouwgroep-noord.test', account: 'a-bouw-zwolle', user: 'u-pieter' });
  await r.create(S, 'contact', { id: 'c-eva', name: 'Eva Mulder', email: 'eva@zorggroep-oost.test', account: 'a-zorg', user: 'u-eva' });
  await r.create(S, 'contact', { id: 'c-mark', name: 'Mark de Boer', email: 'mark@lindewaard.test', account: 'a-gemeente' });

  await r.create(S, 'contract', {
    id: 'k-bouw',
    name: 'Supportcontract Bouwgroep Noord',
    account: 'a-bouw',
    sla_policy: 'sla-zilver',
    start_date: '2026-01-01',
    end_date: '2027-12-31',
    covers_child_accounts: true,
  });
  await r.create(S, 'contract', {
    id: 'k-zorg',
    name: 'Zorggroep Oost 24x7',
    account: 'a-zorg',
    sla_policy: 'sla-goud',
    start_date: '2026-03-01',
    end_date: '2028-02-29',
  });

  const cases = [
    {
      id: 'case-1',
      subject: 'Kan niet inloggen op het portaal',
      description: 'Sinds vanochtend krijg ik een foutmelding bij het inloggen.',
      account: 'a-bouw-zwolle',
      contact: 'c-pieter',
      priority: '2',
      status: 'in_progress',
      category: 'incident',
      assignment_group: 'g-support',
      assigned_to: 'u-fatima',
      created_at: ago(3 * H),
      created_by: 'u-pieter',
      first_response_at: ago(2.5 * H),
    },
    {
      id: 'case-2',
      subject: 'Facturen van oktober ontbreken',
      description: 'In het overzicht staan de facturen van oktober niet.',
      account: 'a-bouw',
      contact: 'c-linda',
      priority: '3',
      status: 'new',
      category: 'billing',
      created_at: ago(1 * H),
      created_by: 'u-linda',
    },
    {
      id: 'case-3',
      subject: 'Koppeling met roostersysteem valt steeds weg',
      description: 'De synchronisatie stopt elke paar uur. Diensten worden niet bijgewerkt.',
      account: 'a-zorg',
      contact: 'c-eva',
      priority: '1',
      status: 'in_progress',
      channel: 'phone',
      category: 'incident',
      assignment_group: 'g-enterprise',
      assigned_to: 'u-joris',
      created_at: ago(50),
      created_by: 'u-joris',
      first_response_at: ago(45),
    },
    {
      id: 'case-4',
      subject: 'Vraag over gebruikersrechten voor teamleiders',
      description: 'Kunnen teamleiders alleen hun eigen afdeling zien?',
      account: 'a-zorg',
      contact: 'c-eva',
      priority: '4',
      status: 'awaiting_customer',
      category: 'question',
      assignment_group: 'g-enterprise',
      assigned_to: 'u-joris',
      created_at: ago(2 * D),
      created_by: 'u-eva',
      first_response_at: ago(2 * D - 30),
      sla_paused_at: ago(1 * D),
    },
    {
      id: 'case-5',
      subject: 'Rapportage exporteren naar spreadsheet',
      account: 'a-gemeente',
      contact: 'c-mark',
      priority: '3',
      status: 'resolved',
      channel: 'email',
      category: 'request',
      assignment_group: 'g-support',
      assigned_to: 'u-fatima',
      resolution_notes: 'Uitgelegd hoe de export werkt via het menu Rapportages.',
      created_at: ago(4 * D),
      created_by: 'u-fatima',
      first_response_at: ago(4 * D - 60),
      resolved_at: ago(1 * D),
    },
    {
      id: 'case-6',
      subject: 'Personeelsdossier per abuis gedeeld',
      description: 'Een dossier is met de verkeerde afdeling gedeeld. Graag met spoed intrekken.',
      account: 'a-bouw',
      contact: 'c-linda',
      priority: '2',
      status: 'in_progress',
      category: 'incident',
      confidential: true,
      assignment_group: 'g-enterprise',
      assigned_to: 'u-joris',
      created_at: ago(5 * H),
      created_by: 'u-sam',
      first_response_at: ago(4.5 * H),
    },
    {
      id: 'case-7',
      subject: 'Nieuwe gebruiker aanmaken',
      account: 'a-bouw-zwolle',
      contact: 'c-pieter',
      priority: '4',
      status: 'closed',
      category: 'request',
      assignment_group: 'g-support',
      assigned_to: 'u-fatima',
      resolution_notes: 'Gebruiker aangemaakt.',
      created_at: ago(10 * D),
      created_by: 'u-pieter',
      first_response_at: ago(10 * D - 90),
      resolved_at: ago(9 * D),
      closed_at: ago(8 * D),
    },
    {
      id: 'case-8',
      subject: 'Storing in het meldingssysteem',
      description: 'Meldingen komen niet meer binnen bij de nachtdienst.',
      account: 'a-zorg',
      contact: 'c-eva',
      priority: '2',
      status: 'new',
      category: 'incident',
      created_at: ago(26 * H),
      created_by: 'u-eva',
    },
  ];
  for (const c of cases) await r.create(S, 'case', { ...c, updated_at: c.created_at, updated_by: c.created_by });

  const notes = [
    { case: 'case-1', kind: 'comment', body: 'We kijken ernaar. Welke browser gebruik je?', created_by: 'u-fatima', created_at: ago(2.5 * H) },
    { case: 'case-1', kind: 'comment', body: 'Chrome, de nieuwste versie.', created_by: 'u-pieter', created_at: ago(2 * H) },
    { case: 'case-1', kind: 'work_note', body: 'Lijkt op het sessieprobleem van vorige week. Logs opgevraagd.', created_by: 'u-fatima', created_at: ago(1.5 * H) },
    { case: 'case-4', kind: 'comment', body: 'Dat kan. Wil je laten weten welke afdelingen het betreft?', created_by: 'u-joris', created_at: ago(1 * D) },
    { case: 'case-3', kind: 'work_note', body: 'Leverancier roostersysteem gebeld; zij onderzoeken hun kant.', created_by: 'u-joris', created_at: ago(30) },
  ];
  for (const n of notes) await r.create(S, 'case_note', { ...n, updated_at: n.created_at, updated_by: n.created_by });
}
