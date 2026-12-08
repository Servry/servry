// SPDX-License-Identifier: AGPL-3.0-or-later
// The fictional telecom operator "Kestrel Telecom" that both telecom scenarios share: staff, groups and SLA
// policies. Both scenarios list these records with the same ids, so loading both creates them once.

import type { ScenarioRecord } from './index.ts';

const holidays = ['2026-12-25', '2026-12-26', '2027-01-01', '2027-04-27', '2027-05-05', '2027-12-25', '2027-12-26'];

export function telecomStaff(): ScenarioRecord[] {
  const staff = (id: string, name: string, roles: string[]): ScenarioRecord => ({
    table: 'user',
    data: { id, name, email: `${id.slice(4)}@kestrel-telecom.test`, kind: 'staff', roles },
  });
  const member = (group: string, user: string): ScenarioRecord => ({
    table: 'group_member',
    data: { id: `${group}--${user}`, group, user },
  });
  return [
    staff('tel-marloes', 'Marloes Hendriks', ['case_manager', 'agent']),
    staff('tel-youssef', 'Youssef Amrani', ['agent']),
    staff('tel-lotte', 'Lotte Vermeulen', ['agent']),
    staff('tel-daan', 'Daan Kuipers', ['agent']),
    staff('tel-priya', 'Priya Ramdin', ['agent']),
    staff('tel-bram', 'Bram Willems', ['agent']),
    staff('tel-ingrid', 'Ingrid Postma', ['case_manager', 'agent']),
    { table: 'group', data: { id: 'tel-g-care', name: 'Kestrel Customer Care', description: 'Consumer support by phone, chat and email', manager: 'tel-marloes' } },
    { table: 'group', data: { id: 'tel-g-billing', name: 'Kestrel Billing', description: 'Invoices, payments and refunds', manager: 'tel-marloes' } },
    { table: 'group', data: { id: 'tel-g-field', name: 'Kestrel Field Service', description: 'Installations and repairs at the customer premises', manager: 'tel-ingrid' } },
    { table: 'group', data: { id: 'tel-g-business', name: 'Kestrel Business Support', description: 'Support for business customers', manager: 'tel-ingrid' } },
    { table: 'group', data: { id: 'tel-g-noc', name: 'Kestrel Network Operations', description: 'Network operations centre, around the clock', manager: 'tel-ingrid' } },
    member('tel-g-care', 'tel-marloes'),
    member('tel-g-care', 'tel-youssef'),
    member('tel-g-care', 'tel-lotte'),
    member('tel-g-billing', 'tel-marloes'),
    member('tel-g-billing', 'tel-lotte'),
    member('tel-g-field', 'tel-ingrid'),
    member('tel-g-field', 'tel-daan'),
    member('tel-g-business', 'tel-ingrid'),
    member('tel-g-business', 'tel-priya'),
    member('tel-g-business', 'tel-bram'),
    member('tel-g-noc', 'tel-ingrid'),
    member('tel-g-noc', 'tel-bram'),
    member('tel-g-noc', 'tel-daan'),
    {
      table: 'sla_policy',
      data: {
        id: 'tel-sla-consumer',
        name: 'Kestrel Consumer',
        description: 'Consumer subscriptions: customer care hours',
        schedule: 'business',
        business_start: '08:00',
        business_end: '22:00',
        holidays,
        targets: {
          '1': { response: 60, resolution: 480 },
          '2': { response: 240, resolution: 1440 },
          '3': { response: 480, resolution: 2880 },
          '4': { response: 960, resolution: 4800 },
        },
      },
    },
    {
      table: 'sla_policy',
      data: {
        id: 'tel-sla-consumer-plus',
        name: 'Kestrel Consumer Plus',
        description: 'Consumer subscriptions with the repair guarantee: around the clock',
        schedule: '24x7',
        targets: {
          '1': { response: 30, resolution: 360 },
          '2': { response: 60, resolution: 720 },
          '3': { response: 240, resolution: 1440 },
          '4': { response: 480, resolution: 2880 },
        },
      },
    },
    {
      table: 'sla_policy',
      data: {
        id: 'tel-sla-business',
        name: 'Kestrel Business',
        description: 'Business subscriptions: business hours',
        schedule: 'business',
        holidays,
        targets: {
          '1': { response: 30, resolution: 480 },
          '2': { response: 120, resolution: 960 },
          '3': { response: 240, resolution: 1920 },
          '4': { response: 480, resolution: 2880 },
        },
      },
    },
    {
      table: 'sla_policy',
      data: {
        id: 'tel-sla-business-critical',
        name: 'Kestrel Business Critical',
        description: 'Critical connectivity: around the clock, four-hour fix',
        schedule: '24x7',
        targets: {
          '1': { response: 15, resolution: 240 },
          '2': { response: 30, resolution: 480 },
          '3': { response: 120, resolution: 1440 },
          '4': { response: 240, resolution: 2880 },
        },
      },
    },
  ];
}
