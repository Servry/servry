// SPDX-License-Identifier: AGPL-3.0-or-later
// Sample customers with fictional organisations and people, for the demo and development.

import type { Platform } from '@servry/core';
import { SYSTEM_SUBJECT } from '@servry/core';

export async function seed(p: Platform): Promise<void> {
  const S = SYSTEM_SUBJECT;
  const r = p.records;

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
}
