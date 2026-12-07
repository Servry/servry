// SPDX-License-Identifier: AGPL-3.0-or-later
// The complete access model of Case Management, as readable data.
// Roles: agent, case_manager (stored), staff/customer (user kind), customer_admin (derived from the contact).

import type { PolicyInput } from '@servry/core';

const STAFF = ['agent', 'case_manager'];

/** Case fields that customers may see: no group, confidentiality or internal SLA fields. */
const CUSTOMER_CASE_FIELDS = [
  'id',
  'number',
  'subject',
  'description',
  'account',
  'contact',
  'priority',
  'status',
  'channel',
  'category',
  'assigned_to',
  'resolution_notes',
  'created_at',
  'updated_at',
  'created_by',
  'response_due',
  'resolution_due',
  'first_response_at',
  'resolved_at',
  'closed_at',
  'response_sla',
  'resolution_sla',
];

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

  // Cases
  {
    id: 'cm.case.agent.read',
    description:
      'Agents see all non-confidential cases, plus confidential cases of their own group or assigned to them.',
    table: 'case',
    actions: ['read'],
    roles: ['agent'],
    when: { $or: [{ confidential: false }, { assigned_to: '$user.id' }, { assignment_group: { $in: '$user.groups' } }] },
  },
  {
    id: 'cm.case.agent.create',
    description: 'Agents create cases (only a case manager can mark a case confidential).',
    table: 'case',
    actions: ['create'],
    roles: ['agent'],
    fields: {
      write: ['subject', 'description', 'account', 'contact', 'priority', 'status', 'channel', 'category', 'assignment_group', 'assigned_to'],
    },
  },
  {
    id: 'cm.case.agent.update',
    description:
      'Agents update cases of their own group, cases assigned to them, or cases nobody has picked up yet. Passing a case to another group is allowed.',
    table: 'case',
    actions: ['update'],
    roles: ['agent'],
    when: {
      $or: [{ assignment_group: { $in: '$user.groups' } }, { assigned_to: '$user.id' }, { assignment_group: { $null: true } }],
    },
    check: {},
    fields: {
      write: [
        'subject',
        'description',
        'contact',
        'priority',
        'status',
        'channel',
        'category',
        'assignment_group',
        'assigned_to',
        'resolution_notes',
      ],
    },
  },
  {
    id: 'cm.case.manager.all',
    description: 'Case managers may do everything with cases, including confidential ones.',
    table: 'case',
    actions: ['read', 'create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.case.customer.read-own',
    description: 'Customers see their own cases, without internal fields.',
    table: 'case',
    actions: ['read'],
    roles: ['customer'],
    when: { contact: { $in: '$user.contact_ids' }, confidential: false },
    fields: { read: CUSTOMER_CASE_FIELDS },
  },
  {
    id: 'cm.case.customer-admin.read',
    description: 'Customer administrators see all cases of their account(s), including child accounts.',
    table: 'case',
    actions: ['read'],
    roles: ['customer_admin'],
    when: { account: { $in: '$user.admin_account_ids' }, confidential: false },
    fields: { read: CUSTOMER_CASE_FIELDS },
  },
  {
    id: 'cm.case.customer.create',
    description:
      'Customers report cases as one of their own contacts, for their own account or, as a consumer, without one. Only the service desk assigns priority 1.',
    table: 'case',
    actions: ['create'],
    roles: ['customer'],
    when: {
      $or: [{ account: { $in: '$user.account_ids' } }, { account: { $null: true } }],
      contact: { $in: '$user.contact_ids' },
      priority: { $ne: '1' },
    },
    fields: { write: ['subject', 'description', 'account', 'contact', 'priority', 'category'] },
  },
  {
    id: 'cm.case.customer.create-first',
    description:
      'A customer who is not a contact yet (a consumer reporting for the first time) reports a case without account or contact; Servry then creates their contact.',
    table: 'case',
    actions: ['create'],
    roles: ['customer'],
    when: { account: { $null: true }, contact: { $null: true }, priority: { $ne: '1' } },
    // account and contact may be sent, but only empty (see when).
    fields: { write: ['subject', 'description', 'account', 'contact', 'priority', 'category'] },
  },
  {
    id: 'cm.case.customer.update',
    description: 'Customers add to the description of their own cases and close or reopen a resolved case.',
    table: 'case',
    actions: ['update'],
    roles: ['customer'],
    when: { contact: { $in: '$user.contact_ids' }, confidential: false },
    fields: { write: ['description', 'status'] },
  },
  {
    id: 'cm.case.closed.locked',
    description: 'Closed and cancelled cases can no longer be changed, except by case managers.',
    table: 'case',
    actions: ['update'],
    effect: 'deny',
    when: { status: { $in: ['closed', 'cancelled'] } },
    exceptRoles: ['case_manager'],
  },

  // Notes: permissions are inherited from the case through $can
  {
    id: 'cm.note.staff.read',
    description: 'Staff see all notes on cases they may see.',
    table: 'case_note',
    actions: ['read'],
    roles: STAFF,
    when: { case: { $can: 'read' } },
  },
  {
    id: 'cm.note.staff.create',
    description: 'Staff post replies and internal notes on cases they may see.',
    table: 'case_note',
    actions: ['create'],
    roles: STAFF,
    when: { case: { $can: 'read' } },
    fields: { write: ['case', 'kind', 'body'] },
  },
  {
    id: 'cm.note.customer.read',
    description: 'Customers see only replies (no internal notes) on cases they may see.',
    table: 'case_note',
    actions: ['read'],
    roles: ['customer'],
    when: { case: { $can: 'read' }, kind: 'comment' },
  },
  {
    id: 'cm.note.customer.create',
    description: 'Customers reply on cases they may see.',
    table: 'case_note',
    actions: ['create'],
    roles: ['customer'],
    when: { case: { $can: 'read' }, kind: 'comment' },
    fields: { write: ['case', 'body'] },
  },
];
