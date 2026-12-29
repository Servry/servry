// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TableDef } from '@servry/core';

const external = [
  { name: 'external_source', type: 'string', label: 'External source' },
  { name: 'external_id', type: 'string', label: 'External ID' },
] as const;

export const tables: TableDef[] = [
  {
    name: 'account',
    label: 'Accounts',
    display: 'name',
    search: ['name'],
    // Synchronisation looks records up by the CRM's id; without an index that is a table scan per record.
    index: ['external_id'],
    fields: [
      { name: 'name', type: 'string', label: 'Name', required: true },
      { name: 'parent', type: 'reference', ref: 'account', label: 'Parent account' },
      { name: 'industry', type: 'string', label: 'Industry' },
      { name: 'website', type: 'string', label: 'Website' },
      { name: 'phone', type: 'string', label: 'Phone' },
      { name: 'notes', type: 'text', label: 'Internal notes' },
      ...external,
    ],
  },
  {
    name: 'contact',
    label: 'Contacts',
    display: 'name',
    search: ['name', 'email'],
    // Synchronisation looks records up by the CRM's id; without an index that is a table scan per record.
    index: ['external_id'],
    fields: [
      { name: 'name', type: 'string', label: 'Name', required: true },
      { name: 'email', type: 'string', label: 'Email' },
      { name: 'phone', type: 'string', label: 'Phone' },
      // Optional: a consumer is a customer without an organisation (T35).
      { name: 'account', type: 'reference', ref: 'account', label: 'Account' },
      { name: 'user', type: 'reference', ref: 'user', label: 'Portal user' },
      { name: 'is_account_admin', type: 'boolean', label: 'Customer administrator', default: false },
      ...external,
    ],
  },
  {
    name: 'contract',
    label: 'Contracts',
    display: 'name',
    search: ['name'],
    fields: [
      { name: 'name', type: 'string', label: 'Name', required: true },
      // A contract covers an account (and optionally its child accounts) or a single contact, such as a consumer.
      { name: 'account', type: 'reference', ref: 'account', label: 'Account' },
      { name: 'contact', type: 'reference', ref: 'contact', label: 'Contact' },
      { name: 'sla_policy', type: 'reference', ref: 'sla_policy', label: 'SLA policy', required: true },
      { name: 'start_date', type: 'date', label: 'Start date' },
      { name: 'end_date', type: 'date', label: 'End date' },
      { name: 'active', type: 'boolean', label: 'Active', default: true },
      { name: 'covers_child_accounts', type: 'boolean', label: 'Also covers child accounts', default: false },
      ...external,
    ],
  },
];
