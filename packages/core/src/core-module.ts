// SPDX-License-Identifier: AGPL-3.0-or-later
// The core module: users, groups and SLA policies. Every other module builds on it.

import { notificationPolicies, notificationRoutes, notificationTable, notificationUserFields } from './notifications.ts';
import type { ServryModule } from './platform.ts';
import { SYSTEM_SUBJECT } from './access/engine.ts';
import { migrations } from './migrations/index.ts';
import { scimPolicies, scimRoutes } from './scim.ts';

export const coreModule: ServryModule = {
  name: 'core',
  label: 'Core',
  version: '0.1.0',
  description: 'Users, groups, permissions and SLA policies',
  summary: 'The engine: records with permissions, an audit timeline and SLAs, driven through the REST API and CloudEvents by people, tools and workflow engines.',
  docs: 'packages/core/README.md',
  migrations,
  tables: [
    {
      name: 'user',
      label: 'Users',
      display: 'name',
      search: ['name', 'email'],
      fields: [
        { name: 'name', type: 'string', label: 'Name', required: true },
        { name: 'email', type: 'string', label: 'Email' },
        {
          name: 'kind',
          type: 'choice',
          label: 'Kind',
          required: true,
          default: 'staff',
          choices: [
            { value: 'staff', label: 'Staff' },
            { value: 'customer', label: 'Customer' },
            { value: 'system', label: 'System' },
          ],
        },
        // Whether a person or an AI agent works under this user (T30). Independent of kind: an agent can work as staff
        // or for a customer. It changes no permissions; it marks the agent's work in the timeline and in events.
        {
          name: 'actor_type',
          type: 'choice',
          label: 'Person or agent',
          required: true,
          default: 'person',
          choices: [
            { value: 'person', label: 'Person' },
            { value: 'agent', label: 'AI agent' },
          ],
        },
        { name: 'roles', type: 'json', label: 'Roles', default: [] },
        { name: 'active', type: 'boolean', label: 'Active', default: true },
        { name: 'api_token_hash', type: 'string', label: 'Token hash', secret: true },
        // The 'sub' claim of the OIDC provider this user signs in with (see docs/sign-in.md). Only administrators see it.
        { name: 'oidc_subject', type: 'string', label: 'OIDC subject' },
        // Set by SCIM provisioning (see docs/scim.md): the user name and the id at the identity provider.
        { name: 'user_name', type: 'string', label: 'User name' },
        { name: 'external_id', type: 'string', label: 'External id' },
        ...notificationUserFields,
      ],
    },
    {
      name: 'group',
      label: 'Groups',
      display: 'name',
      config: true,
      fields: [
        { name: 'name', type: 'string', label: 'Name', required: true },
        { name: 'description', type: 'text', label: 'Description' },
        { name: 'email', type: 'string', label: 'Email' },
        { name: 'manager', type: 'reference', ref: 'user', label: 'Manager' },
        { name: 'external_id', type: 'string', label: 'External id' },
      ],
    },
    {
      name: 'group_member',
      label: 'Group members',
      fields: [
        { name: 'group', type: 'reference', ref: 'group', label: 'Group', required: true },
        { name: 'user', type: 'reference', ref: 'user', label: 'User', required: true },
      ],
    },
    {
      name: 'sla_policy',
      label: 'SLA policies',
      display: 'name',
      config: true,
      fields: [
        { name: 'name', type: 'string', label: 'Name', required: true },
        { name: 'description', type: 'text', label: 'Description' },
        {
          name: 'schedule',
          type: 'choice',
          label: 'Schedule',
          default: 'business',
          choices: [
            { value: 'business', label: 'Business hours' },
            { value: '24x7', label: '24x7' },
          ],
        },
        { name: 'business_start', type: 'string', label: 'Working day starts', default: '08:00' },
        { name: 'business_end', type: 'string', label: 'Working day ends', default: '18:00' },
        { name: 'business_days', type: 'json', label: 'Working days (1=Mon … 7=Sun)', default: [1, 2, 3, 4, 5] },
        { name: 'timezone', type: 'string', label: 'Time zone', default: 'Europe/Amsterdam' },
        { name: 'holidays', type: 'json', label: 'Holidays', default: [] },
        { name: 'targets', type: 'json', label: 'Target times per priority (minutes)', default: {} },
        { name: 'warn_percent', type: 'integer', label: 'Warn from (%)', default: 75 },
        { name: 'is_default', type: 'boolean', label: 'Default', default: false },
        { name: 'active', type: 'boolean', label: 'Active', default: true },
      ],
    },
    {
      // Files on any record. Access follows the parent record (attachments/routes.ts); the contents are in object
      // storage or on disk, never in the database.
      name: 'attachment',
      label: 'Attachments',
      display: 'file_name',
      index: ['parent_id'],
      fields: [
        { name: 'parent_table', type: 'string', label: 'Parent table', required: true, system: true },
        { name: 'parent_id', type: 'string', label: 'Parent record', required: true, system: true },
        { name: 'file_name', type: 'string', label: 'File name', required: true, system: true },
        { name: 'content_type', type: 'string', label: 'Type', system: true },
        { name: 'size', type: 'integer', label: 'Size (bytes)', system: true },
        { name: 'sha256', type: 'string', label: 'SHA-256', system: true },
        { name: 'storage_key', type: 'string', label: 'Storage key', secret: true },
      ],
    },
    notificationTable,
  ],
  routes: [...scimRoutes(), ...notificationRoutes()],
  policies: [
    ...scimPolicies,
    ...notificationPolicies,
    {
      id: 'core.admin.all',
      description: 'Administrators may do everything, on every table.',
      table: '*',
      actions: ['read', 'create', 'update', 'delete'],
      roles: ['admin'],
    },
    {
      id: 'core.user.self',
      description: 'Everyone sees their own user record.',
      table: 'user',
      actions: ['read'],
      when: { id: '$user.id' },
      fields: { read: ['id', 'name', 'email', 'kind', 'roles', 'active'] },
    },
    {
      id: 'core.user.staff-names',
      description: 'Everyone sees the names of staff (for example who handles a case).',
      table: 'user',
      actions: ['read'],
      when: { kind: 'staff', active: true },
      fields: { read: ['id', 'name'] },
    },
    {
      id: 'core.group.staff',
      description: 'Staff see groups and group members.',
      table: 'group',
      actions: ['read'],
      roles: ['staff'],
    },
    {
      id: 'core.group_member.staff',
      description: 'Staff see group members.',
      table: 'group_member',
      actions: ['read'],
      roles: ['staff'],
    },
    {
      id: 'core.sla_policy.staff',
      description: 'Staff see the SLA policies.',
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
    await r.create(S, 'user', { id: 'u-anne', name: 'Anne de Vries', email: 'anne@example.test', kind: 'staff', roles: ['admin'] });
    await r.create(S, 'user', {
      id: 'u-sam',
      name: 'Sam Jansen',
      email: 'sam@example.test',
      kind: 'staff',
      roles: ['case_manager', 'agent'],
    });
    await r.create(S, 'user', { id: 'u-fatima', name: 'Fatima El Amrani', email: 'fatima@example.test', kind: 'staff', roles: ['agent'] });
    await r.create(S, 'user', { id: 'u-joris', name: 'Joris Bakker', email: 'joris@example.test', kind: 'staff', roles: ['agent'] });
    await r.create(S, 'group', { id: 'g-support', name: 'Support NL', description: 'First-line support', manager: 'u-sam' });
    await r.create(S, 'group', { id: 'g-enterprise', name: 'Enterprise Support', description: 'Support for large customers', manager: 'u-sam' });
    await r.create(S, 'group_member', { group: 'g-support', user: 'u-fatima' });
    await r.create(S, 'group_member', { group: 'g-support', user: 'u-sam' });
    await r.create(S, 'group_member', { group: 'g-enterprise', user: 'u-joris' });
    await r.create(S, 'group_member', { group: 'g-enterprise', user: 'u-sam' });
    const holidays = ['2026-12-25', '2026-12-26', '2027-01-01', '2027-04-27', '2027-05-05'];
    await r.create(S, 'sla_policy', {
      id: 'sla-brons',
      name: 'Bronze',
      description: 'Standard: business hours',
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
      name: 'Silver',
      description: 'Extended business hours',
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
      name: 'Gold',
      description: '24x7 for business-critical customers',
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
