// SPDX-License-Identifier: AGPL-3.0-or-later
// The access model of customer data, as readable data. The rule ids keep the prefix `cm.` from before the split from
// Case Management, because people and tools refer to them (access explanations, audits).
// Roles: agent, case_manager (stored), staff/customer (user kind), customer_admin (derived from the contact).

import type { PolicyInput } from '@servry/core';

const STAFF = ['agent', 'case_manager'];

export const policies: PolicyInput[] = [
  // Accounts
  {
    id: 'cm.account.staff.read',
    description: 'Agents and case managers see all accounts.',
    table: 'account',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.account.manager.write',
    description: 'Case managers manage accounts.',
    table: 'account',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.account.customer.read',
    description: 'Customers see their own account(s); customer administrators also see the child accounts.',
    table: 'account',
    actions: ['read'],
    roles: ['customer'],
    when: { id: { $in: '$user.account_ids' } },
    fields: { read: ['id', 'name', 'parent', 'website', 'phone'] },
  },

  // Contacts
  {
    id: 'cm.contact.staff.read',
    description: 'Agents and case managers see all contacts.',
    table: 'contact',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.contact.manager.write',
    description: 'Case managers manage contacts.',
    table: 'contact',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.contact.customer.read',
    description: 'Customers see the contacts of their own account(s), and always their own contact record.',
    table: 'contact',
    actions: ['read'],
    roles: ['customer'],
    when: { $or: [{ account: { $in: '$user.account_ids' } }, { id: { $in: '$user.contact_ids' } }] },
    fields: { read: ['id', 'name', 'email', 'phone', 'account', 'is_account_admin'] },
  },
  {
    id: 'cm.contact.customer-admin.manage',
    description:
      'Customer administrators add and change contacts, only within their own accounts. They cannot make anyone an administrator.',
    table: 'contact',
    actions: ['create', 'update'],
    roles: ['customer_admin'],
    when: { account: { $in: '$user.admin_account_ids' } },
    fields: { write: ['name', 'email', 'phone', 'account'] },
  },

  // Contracts (determine the SLA policy)
  {
    id: 'cm.contract.staff.read',
    description: 'Agents and case managers see all contracts.',
    table: 'contract',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.contract.manager.write',
    description: 'Case managers manage contracts.',
    table: 'contract',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.contract.customer.read',
    description: 'Customers see the contracts of their own account(s) and their own personal contracts.',
    table: 'contract',
    actions: ['read'],
    roles: ['customer'],
    when: { $or: [{ account: { $in: '$user.account_ids' } }, { contact: { $in: '$user.contact_ids' } }] },
    fields: { read: ['id', 'name', 'account', 'contact', 'sla_policy', 'start_date', 'end_date', 'active'] },
  },
  {
    id: 'cm.sla_policy.customer.read',
    description: 'Customers see the name and description of SLA policies (for example on their contract).',
    table: 'sla_policy',
    actions: ['read'],
    roles: ['customer'],
    fields: { read: ['id', 'name', 'description'] },
  },
  {
    id: 'cm.user.staff.read',
    description: 'Agents and case managers see all users (customers too), but not their roles.',
    table: 'user',
    actions: ['read'],
    roles: STAFF,
    fields: { read: ['id', 'name', 'email', 'kind', 'active'] },
  },
];
