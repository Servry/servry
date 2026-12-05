// SPDX-License-Identifier: AGPL-3.0-or-later
// De kernmodule: gebruikers, groepen en SLA-beleid. Elke andere module bouwt hierop voort.

import type { ServryModule } from './platform.ts';
import { SYSTEM_SUBJECT } from './access/engine.ts';
import { migrations } from './migrations/index.ts';

export const coreModule: ServryModule = {
  name: 'core',
  label: 'Kern',
  version: '0.1.0',
  description: 'Gebruikers, groepen, rechten en SLA-beleid',
  migrations,
  tables: [
    {
      name: 'user',
      label: 'Gebruikers',
      display: 'name',
      search: ['name', 'email'],
      fields: [
        { name: 'name', type: 'string', label: 'Naam', required: true },
        { name: 'email', type: 'string', label: 'E-mail' },
        {
          name: 'kind',
          type: 'choice',
          label: 'Soort',
          required: true,
          default: 'staff',
          choices: [
            { value: 'staff', label: 'Medewerker' },
            { value: 'customer', label: 'Klant' },
            { value: 'system', label: 'Systeem' },
          ],
        },
        { name: 'roles', type: 'json', label: 'Rollen', default: [] },
        { name: 'active', type: 'boolean', label: 'Actief', default: true },
        { name: 'api_token_hash', type: 'string', label: 'Token-hash', secret: true },
      ],
    },
    {
      name: 'group',
      label: 'Groepen',
      display: 'name',
      fields: [
        { name: 'name', type: 'string', label: 'Naam', required: true },
        { name: 'description', type: 'text', label: 'Omschrijving' },
        { name: 'email', type: 'string', label: 'E-mail' },
        { name: 'manager', type: 'reference', ref: 'user', label: 'Manager' },
      ],
    },
    {
      name: 'group_member',
      label: 'Groepsleden',
      fields: [
        { name: 'group', type: 'reference', ref: 'group', label: 'Groep', required: true },
        { name: 'user', type: 'reference', ref: 'user', label: 'Gebruiker', required: true },
      ],
    },
    {
      name: 'sla_policy',
      label: 'SLA-beleid',
      display: 'name',
      fields: [
        { name: 'name', type: 'string', label: 'Naam', required: true },
        { name: 'description', type: 'text', label: 'Omschrijving' },
        {
          name: 'schedule',
          type: 'choice',
          label: 'Rooster',
          default: 'business',
          choices: [
            { value: 'business', label: 'Kantooruren' },
            { value: '24x7', label: '24x7' },
          ],
        },
        { name: 'business_start', type: 'string', label: 'Werkdag begint', default: '08:00' },
        { name: 'business_end', type: 'string', label: 'Werkdag eindigt', default: '18:00' },
        { name: 'business_days', type: 'json', label: 'Werkdagen (1=ma … 7=zo)', default: [1, 2, 3, 4, 5] },
        { name: 'timezone', type: 'string', label: 'Tijdzone', default: 'Europe/Amsterdam' },
        { name: 'holidays', type: 'json', label: 'Feestdagen', default: [] },
        { name: 'targets', type: 'json', label: 'Doeltijden per prioriteit (minuten)', default: {} },
        { name: 'warn_percent', type: 'integer', label: 'Waarschuwen vanaf (%)', default: 75 },
        { name: 'is_default', type: 'boolean', label: 'Standaard', default: false },
        { name: 'active', type: 'boolean', label: 'Actief', default: true },
      ],
    },
  ],
  policies: [
    {
      id: 'core.admin.all',
      description: 'Beheerders mogen alles, op alle tabellen.',
      table: '*',
      actions: ['read', 'create', 'update', 'delete'],
      roles: ['admin'],
    },
    {
      id: 'core.user.self',
      description: 'Iedereen ziet zijn eigen gebruikersgegevens.',
      table: 'user',
      actions: ['read'],
      when: { id: '$user.id' },
      fields: { read: ['id', 'name', 'email', 'kind', 'roles', 'active'] },
    },
    {
      id: 'core.user.staff-names',
      description: 'Iedereen ziet de namen van medewerkers (bijv. wie een zaak behandelt).',
      table: 'user',
      actions: ['read'],
      when: { kind: 'staff', active: true },
      fields: { read: ['id', 'name'] },
    },
    {
      id: 'core.group.staff',
      description: 'Medewerkers zien groepen en groepsleden.',
      table: 'group',
      actions: ['read'],
      roles: ['staff'],
    },
    {
      id: 'core.group_member.staff',
      description: 'Medewerkers zien groepsleden.',
      table: 'group_member',
      actions: ['read'],
      roles: ['staff'],
    },
    {
      id: 'core.sla_policy.staff',
      description: 'Medewerkers zien het SLA-beleid.',
      table: 'sla_policy',
      actions: ['read'],
      roles: ['staff'],
    },
  ],
  subjectEnrichers: [
    async (subject, platform) => {
      const rows = await platform.store.all(`SELECT "group" FROM "group_member" WHERE "user" = ?`, [subject.id]);
      subject.groups.push(...rows.map((r) => String(r.group)));
    },
  ],
  seed: async (p) => {
    const r = p.records;
    const S = SYSTEM_SUBJECT;
    await r.create(S, 'user', { id: 'u-anne', name: 'Anne de Vries', email: 'anne@voorbeeld.test', kind: 'staff', roles: ['admin'] });
    await r.create(S, 'user', {
      id: 'u-sam',
      name: 'Sam Jansen',
      email: 'sam@voorbeeld.test',
      kind: 'staff',
      roles: ['case_manager', 'agent'],
    });
    await r.create(S, 'user', { id: 'u-fatima', name: 'Fatima El Amrani', email: 'fatima@voorbeeld.test', kind: 'staff', roles: ['agent'] });
    await r.create(S, 'user', { id: 'u-joris', name: 'Joris Bakker', email: 'joris@voorbeeld.test', kind: 'staff', roles: ['agent'] });
    await r.create(S, 'group', { id: 'g-support', name: 'Support NL', description: 'Eerstelijns support', manager: 'u-sam' });
    await r.create(S, 'group', { id: 'g-enterprise', name: 'Enterprise Support', description: 'Support voor grote klanten', manager: 'u-sam' });
    await r.create(S, 'group_member', { group: 'g-support', user: 'u-fatima' });
    await r.create(S, 'group_member', { group: 'g-support', user: 'u-sam' });
    await r.create(S, 'group_member', { group: 'g-enterprise', user: 'u-joris' });
    await r.create(S, 'group_member', { group: 'g-enterprise', user: 'u-sam' });
    const holidays = ['2026-12-25', '2026-12-26', '2027-01-01', '2027-04-27', '2027-05-05'];
    await r.create(S, 'sla_policy', {
      id: 'sla-brons',
      name: 'Brons',
      description: 'Standaard: kantooruren',
      schedule: 'business',
      holidays,
      is_default: true,
      targets: {
        '1': { response: 120, resolution: 960 },
        '2': { response: 240, resolution: 1920 },
        '3': { response: 480, resolution: 2880 },
        '4': { response: 960, resolution: 4800 },
      },
    });
    await r.create(S, 'sla_policy', {
      id: 'sla-zilver',
      name: 'Zilver',
      description: 'Uitgebreide kantooruren',
      schedule: 'business',
      business_start: '07:00',
      business_end: '20:00',
      holidays,
      targets: {
        '1': { response: 60, resolution: 480 },
        '2': { response: 120, resolution: 960 },
        '3': { response: 240, resolution: 1920 },
        '4': { response: 480, resolution: 2880 },
      },
    });
    await r.create(S, 'sla_policy', {
      id: 'sla-goud',
      name: 'Goud',
      description: '24x7 voor bedrijfskritische klanten',
      schedule: '24x7',
      targets: {
        '1': { response: 15, resolution: 240 },
        '2': { response: 30, resolution: 480 },
        '3': { response: 120, resolution: 1440 },
        '4': { response: 240, resolution: 2880 },
      },
    });
  },
};
