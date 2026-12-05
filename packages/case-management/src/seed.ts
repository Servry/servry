// SPDX-License-Identifier: AGPL-3.0-or-later
// Sample data with fictional organisations and people, for the demo and development.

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

  await r.create(S, 'account', { id: 'a-bouw', name: 'Bouwgroep Noord', industry: 'Construction', website: 'https://bouwgroep-noord.test' });
  await r.create(S, 'account', { id: 'a-bouw-zwolle', name: 'Bouwgroep Noord – Zwolle', parent: 'a-bouw', industry: 'Construction' });
  await r.create(S, 'account', { id: 'a-zorg', name: 'Zorggroep Oost', industry: 'Healthcare', notes: 'Business-critical: rostering system' });
  await r.create(S, 'account', { id: 'a-gemeente', name: 'Gemeente Lindewaard', industry: 'Government' });

  await r.create(S, 'contact', { id: 'c-linda', name: 'Linda Smit', email: 'linda@bouwgroep-noord.test', account: 'a-bouw', user: 'u-linda', is_account_admin: true });
  await r.create(S, 'contact', { id: 'c-pieter', name: 'Pieter Visser', email: 'pieter@bouwgroep-noord.test', account: 'a-bouw-zwolle', user: 'u-pieter' });
  await r.create(S, 'contact', { id: 'c-eva', name: 'Eva Mulder', email: 'eva@zorggroep-oost.test', account: 'a-zorg', user: 'u-eva' });
  await r.create(S, 'contact', { id: 'c-mark', name: 'Mark de Boer', email: 'mark@lindewaard.test', account: 'a-gemeente' });

  await r.create(S, 'contract', {
    id: 'k-bouw',
    name: 'Support contract Bouwgroep Noord',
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
      subject: 'Cannot sign in to the portal',
      description: 'Since this morning I get an error when I sign in.',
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
      subject: 'October invoices are missing',
      description: 'The October invoices are not in the overview.',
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
      subject: 'Connection to the rostering system keeps dropping',
      description: 'The synchronisation stops every few hours. Shifts are not updated.',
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
      subject: 'Question about user permissions for team leads',
      description: 'Can team leads see only their own department?',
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
      subject: 'Export a report to a spreadsheet',
      account: 'a-gemeente',
      contact: 'c-mark',
      priority: '3',
      status: 'resolved',
      channel: 'email',
      category: 'request',
      assignment_group: 'g-support',
      assigned_to: 'u-fatima',
      resolution_notes: 'Explained how the export works through the Reports menu.',
      created_at: ago(4 * D),
      created_by: 'u-fatima',
      first_response_at: ago(4 * D - 60),
      resolved_at: ago(1 * D),
    },
    {
      id: 'case-6',
      subject: 'Personnel file shared by mistake',
      description: 'A file was shared with the wrong department. Please revoke access urgently.',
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
      subject: 'Create a new user',
      account: 'a-bouw-zwolle',
      contact: 'c-pieter',
      priority: '4',
      status: 'closed',
      category: 'request',
      assignment_group: 'g-support',
      assigned_to: 'u-fatima',
      resolution_notes: 'User created.',
      created_at: ago(10 * D),
      created_by: 'u-pieter',
      first_response_at: ago(10 * D - 90),
      resolved_at: ago(9 * D),
      closed_at: ago(8 * D),
    },
    {
      id: 'case-8',
      subject: 'Outage in the alerting system',
      description: 'The night shift no longer receives alerts.',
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
    { case: 'case-1', kind: 'comment', body: 'We are looking into it. Which browser do you use?', created_by: 'u-fatima', created_at: ago(2.5 * H) },
    { case: 'case-1', kind: 'comment', body: 'Chrome, the latest version.', created_by: 'u-pieter', created_at: ago(2 * H) },
    { case: 'case-1', kind: 'work_note', body: 'Looks like last week’s session problem. Requested the logs.', created_by: 'u-fatima', created_at: ago(1.5 * H) },
    { case: 'case-4', kind: 'comment', body: 'That is possible. Could you tell us which departments it concerns?', created_by: 'u-joris', created_at: ago(1 * D) },
    { case: 'case-3', kind: 'work_note', body: 'Called the rostering system supplier; they are checking their side.', created_by: 'u-joris', created_at: ago(30) },
  ];
  for (const n of notes) await r.create(S, 'case_note', { ...n, updated_at: n.created_at, updated_by: n.created_by });
}
