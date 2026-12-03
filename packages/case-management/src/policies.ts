// SPDX-License-Identifier: AGPL-3.0-or-later
// Het complete rechtenmodel van Case Management, als leesbare data.
// Rollen: agent, case_manager (opgeslagen), staff/customer (soort gebruiker), customer_admin (afgeleid uit contactpersoon).

import type { PolicyInput } from '@servry/core';

const STAFF = ['agent', 'case_manager'];

/** Velden van een zaak die klanten mogen zien: geen groep, vertrouwelijkheid of interne SLA-velden. */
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
    description: 'Agents en casemanagers zien alle accounts.',
    table: 'account',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.account.manager.write',
    description: 'Casemanagers beheren accounts.',
    table: 'account',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.account.customer.read',
    description: 'Klanten zien hun eigen account(s); klantbeheerders ook de onderliggende accounts.',
    table: 'account',
    actions: ['read'],
    roles: ['customer'],
    when: { id: { $in: '$user.account_ids' } },
    fields: { read: ['id', 'name', 'parent', 'website', 'phone'] },
  },

  // Contactpersonen
  {
    id: 'cm.contact.staff.read',
    description: 'Agents en casemanagers zien alle contactpersonen.',
    table: 'contact',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.contact.manager.write',
    description: 'Casemanagers beheren contactpersonen.',
    table: 'contact',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.contact.customer.read',
    description: 'Klanten zien de contactpersonen van hun eigen account(s).',
    table: 'contact',
    actions: ['read'],
    roles: ['customer'],
    when: { account: { $in: '$user.account_ids' } },
    fields: { read: ['id', 'name', 'email', 'phone', 'account', 'is_account_admin'] },
  },
  {
    id: 'cm.contact.customer-admin.manage',
    description:
      'Klantbeheerders voegen contactpersonen toe en wijzigen ze, alleen binnen hun eigen accounts. Ze kunnen niemand beheerder maken.',
    table: 'contact',
    actions: ['create', 'update'],
    roles: ['customer_admin'],
    when: { account: { $in: '$user.admin_account_ids' } },
    fields: { write: ['name', 'email', 'phone', 'account'] },
  },

  // Contracten (bepalen het SLA-beleid)
  {
    id: 'cm.contract.staff.read',
    description: 'Agents en casemanagers zien alle contracten.',
    table: 'contract',
    actions: ['read'],
    roles: STAFF,
  },
  {
    id: 'cm.contract.manager.write',
    description: 'Casemanagers beheren contracten.',
    table: 'contract',
    actions: ['create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.contract.customer.read',
    description: 'Klanten zien de contracten van hun eigen account(s).',
    table: 'contract',
    actions: ['read'],
    roles: ['customer'],
    when: { account: { $in: '$user.account_ids' } },
    fields: { read: ['id', 'name', 'account', 'sla_policy', 'start_date', 'end_date', 'active'] },
  },
  {
    id: 'cm.sla_policy.customer.read',
    description: 'Klanten zien naam en omschrijving van SLA-beleid (bijvoorbeeld bij hun contract).',
    table: 'sla_policy',
    actions: ['read'],
    roles: ['customer'],
    fields: { read: ['id', 'name', 'description'] },
  },
  {
    id: 'cm.user.staff.read',
    description: 'Agents en casemanagers zien alle gebruikers (ook klanten), maar niet hun rollen.',
    table: 'user',
    actions: ['read'],
    roles: STAFF,
    fields: { read: ['id', 'name', 'email', 'kind', 'active'] },
  },

  // Zaken
  {
    id: 'cm.case.agent.read',
    description:
      'Agents zien alle niet-vertrouwelijke zaken, plus vertrouwelijke zaken van hun eigen groep of die aan hen zijn toegewezen.',
    table: 'case',
    actions: ['read'],
    roles: ['agent'],
    when: { $or: [{ confidential: false }, { assigned_to: '$user.id' }, { assignment_group: { $in: '$user.groups' } }] },
  },
  {
    id: 'cm.case.agent.create',
    description: 'Agents maken zaken aan (vertrouwelijk maken kan alleen een casemanager).',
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
      'Agents werken zaken bij van hun eigen groep, die aan hen zijn toegewezen, of die nog niemand heeft opgepakt. Doorzetten naar een andere groep mag.',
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
    description: 'Casemanagers mogen alles met zaken, ook vertrouwelijke.',
    table: 'case',
    actions: ['read', 'create', 'update', 'delete'],
    roles: ['case_manager'],
  },
  {
    id: 'cm.case.customer.read-own',
    description: 'Klanten zien hun eigen zaken, zonder interne velden.',
    table: 'case',
    actions: ['read'],
    roles: ['customer'],
    when: { contact: { $in: '$user.contact_ids' }, confidential: false },
    fields: { read: CUSTOMER_CASE_FIELDS },
  },
  {
    id: 'cm.case.customer-admin.read',
    description: 'Klantbeheerders zien alle zaken van hun account(s), inclusief onderliggende accounts.',
    table: 'case',
    actions: ['read'],
    roles: ['customer_admin'],
    when: { account: { $in: '$user.admin_account_ids' }, confidential: false },
    fields: { read: CUSTOMER_CASE_FIELDS },
  },
  {
    id: 'cm.case.customer.create',
    description: 'Klanten melden zaken voor hun eigen account. Prioriteit 1 kent alleen de servicedesk toe.',
    table: 'case',
    actions: ['create'],
    roles: ['customer'],
    when: { account: { $in: '$user.account_ids' }, contact: { $in: '$user.contact_ids' }, priority: { $ne: '1' } },
    fields: { write: ['subject', 'description', 'account', 'contact', 'priority', 'category'] },
  },
  {
    id: 'cm.case.customer.update',
    description: 'Klanten vullen de omschrijving van hun eigen zaken aan en sluiten of heropenen een opgeloste zaak.',
    table: 'case',
    actions: ['update'],
    roles: ['customer'],
    when: { contact: { $in: '$user.contact_ids' }, confidential: false },
    fields: { write: ['description', 'status'] },
  },
  {
    id: 'cm.case.closed.locked',
    description: 'Gesloten en geannuleerde zaken zijn niet meer te wijzigen, behalve door casemanagers.',
    table: 'case',
    actions: ['update'],
    effect: 'deny',
    when: { status: { $in: ['closed', 'cancelled'] } },
    exceptRoles: ['case_manager'],
  },

  // Notities: rechten erven van de zaak via $can
  {
    id: 'cm.note.staff.read',
    description: 'Medewerkers zien alle notities bij zaken die ze mogen zien.',
    table: 'case_note',
    actions: ['read'],
    roles: STAFF,
    when: { case: { $can: 'read' } },
  },
  {
    id: 'cm.note.staff.create',
    description: 'Medewerkers plaatsen reacties en interne notities bij zaken die ze mogen zien.',
    table: 'case_note',
    actions: ['create'],
    roles: STAFF,
    when: { case: { $can: 'read' } },
    fields: { write: ['case', 'kind', 'body'] },
  },
  {
    id: 'cm.note.customer.read',
    description: 'Klanten zien alleen reacties (geen interne notities) bij zaken die ze mogen zien.',
    table: 'case_note',
    actions: ['read'],
    roles: ['customer'],
    when: { case: { $can: 'read' }, kind: 'comment' },
  },
  {
    id: 'cm.note.customer.create',
    description: 'Klanten reageren op zaken die ze mogen zien.',
    table: 'case_note',
    actions: ['create'],
    roles: ['customer'],
    when: { case: { $can: 'read' }, kind: 'comment' },
    fields: { write: ['case', 'body'] },
  },
];
