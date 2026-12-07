// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ComputeContext, Row, TableDef } from '@servry/core';
import { calendarFromPolicy, evaluateSla, targetMinutes } from '@servry/core';

const external = [
  { name: 'external_source', type: 'string', label: 'External source' },
  { name: 'external_id', type: 'string', label: 'External ID' },
] as const;

export const CASE_STATUSES = [
  { value: 'new', label: 'New' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'awaiting_customer', label: 'Awaiting customer' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export const OPEN_STATUSES = ['new', 'in_progress', 'awaiting_customer'];

async function sla(row: Row, ctx: ComputeContext, kind: 'response' | 'resolution') {
  const policy = row.sla_policy ? await ctx.lookup('sla_policy', row.sla_policy) : undefined;
  const date = (v: unknown) => (v ? new Date(String(v)) : null);
  if (row.status === 'cancelled') {
    return { status: 'none', percent: null, due: null, remaining_minutes: null, target_minutes: null };
  }
  return evaluateSla({
    start: new Date(row.created_at),
    due: date(kind === 'response' ? row.response_due : row.resolution_due),
    targetMinutes: targetMinutes(policy, row.priority, kind),
    completedAt: kind === 'response' ? date(row.first_response_at ?? row.resolved_at) : date(row.resolved_at),
    pausedAt: kind === 'resolution' ? date(row.sla_paused_at) : null,
    pausedMinutes: kind === 'resolution' ? Number(row.sla_paused_minutes ?? 0) : 0,
    now: ctx.now,
    calendar: calendarFromPolicy(policy),
    warnPercent: Number(policy?.warn_percent ?? 75),
  });
}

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
  {
    name: 'case',
    label: 'Cases',
    display: 'number',
    search: ['number', 'subject'],
    // Cases are work items: they appear in "my work" and the group queues, earliest resolution deadline first.
    task: {
      assignedTo: 'assigned_to',
      group: 'assignment_group',
      status: 'status',
      open: OPEN_STATUSES,
      priority: 'priority',
      due: 'resolution_due',
    },
    fields: [
      { name: 'number', type: 'string', label: 'Number', system: true },
      { name: 'subject', type: 'string', label: 'Subject', required: true },
      { name: 'description', type: 'text', label: 'Description' },
      {
        name: 'account',
        type: 'reference',
        ref: 'account',
        label: 'Account',
        // A case belongs to an account, a contact, or both (checked in hooks.ts).
        default: (ctx: { attrs: Record<string, unknown> }) => ctx.attrs.primary_account_id ?? null,
      },
      {
        name: 'contact',
        type: 'reference',
        ref: 'contact',
        label: 'Contact',
        default: (ctx: { attrs: Record<string, unknown> }) =>
          Array.isArray(ctx.attrs.contact_ids) ? (ctx.attrs.contact_ids[0] ?? null) : null,
      },
      { name: 'contract', type: 'reference', ref: 'contract', label: 'Contract', system: true },
      {
        name: 'priority',
        type: 'choice',
        label: 'Priority',
        required: true,
        default: '3',
        choices: [
          { value: '1', label: '1 - Critical' },
          { value: '2', label: '2 - High' },
          { value: '3', label: '3 - Normal' },
          { value: '4', label: '4 - Low' },
        ],
      },
      { name: 'status', type: 'choice', label: 'Status', required: true, default: 'new', choices: CASE_STATUSES },
      {
        name: 'channel',
        type: 'choice',
        label: 'Channel',
        default: 'portal',
        choices: [
          { value: 'portal', label: 'Portal' },
          { value: 'email', label: 'Email' },
          { value: 'phone', label: 'Phone' },
          { value: 'chat', label: 'Chat' },
          { value: 'api', label: 'API' },
        ],
      },
      {
        name: 'category',
        type: 'choice',
        label: 'Category',
        default: 'question',
        choices: [
          { value: 'question', label: 'Question' },
          { value: 'incident', label: 'Incident' },
          { value: 'request', label: 'Request' },
          { value: 'billing', label: 'Billing' },
          { value: 'complaint', label: 'Complaint' },
        ],
      },
      { name: 'assignment_group', type: 'reference', ref: 'group', label: 'Assignment group' },
      { name: 'assigned_to', type: 'reference', ref: 'user', label: 'Assigned to' },
      { name: 'confidential', type: 'boolean', label: 'Confidential', default: false },
      { name: 'resolution_notes', type: 'text', label: 'Resolution notes' },
      { name: 'sla_policy', type: 'reference', ref: 'sla_policy', label: 'SLA policy', system: true },
      { name: 'response_due', type: 'datetime', label: 'Response due', system: true },
      { name: 'resolution_due', type: 'datetime', label: 'Resolution due', system: true },
      { name: 'first_response_at', type: 'datetime', label: 'First response', system: true },
      { name: 'resolved_at', type: 'datetime', label: 'Resolved at', system: true },
      { name: 'closed_at', type: 'datetime', label: 'Closed at', system: true },
      { name: 'sla_paused_at', type: 'datetime', label: 'SLA paused since', system: true },
      { name: 'sla_paused_minutes', type: 'integer', label: 'SLA paused (working minutes)', system: true, default: 0 },
    ],
    computed: [
      { name: 'response_sla', type: 'json', label: 'Response SLA', compute: (row, ctx) => sla(row, ctx, 'response') },
      { name: 'resolution_sla', type: 'json', label: 'Resolution SLA', compute: (row, ctx) => sla(row, ctx, 'resolution') },
    ],
  },
  {
    name: 'case_note',
    label: 'Notes',
    fields: [
      { name: 'case', type: 'reference', ref: 'case', label: 'Case', required: true },
      {
        name: 'kind',
        type: 'choice',
        label: 'Kind',
        required: true,
        default: 'comment',
        choices: [
          { value: 'comment', label: 'Reply (visible to customer)' },
          { value: 'work_note', label: 'Internal note' },
        ],
      },
      { name: 'body', type: 'text', label: 'Text', required: true },
    ],
  },
];
