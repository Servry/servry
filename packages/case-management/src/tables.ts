// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ComputeContext, Row, TableDef } from '@servry/core';
import { calendarFromPolicy, evaluateSla, targetMinutes } from '@servry/core';

const external = [
  { name: 'external_source', type: 'string', label: 'Externe bron' },
  { name: 'external_id', type: 'string', label: 'Extern ID' },
] as const;

export const CASE_STATUSES = [
  { value: 'new', label: 'Nieuw' },
  { value: 'in_progress', label: 'In behandeling' },
  { value: 'awaiting_customer', label: 'Wacht op klant' },
  { value: 'resolved', label: 'Opgelost' },
  { value: 'closed', label: 'Gesloten' },
  { value: 'cancelled', label: 'Geannuleerd' },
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
    fields: [
      { name: 'name', type: 'string', label: 'Naam', required: true },
      { name: 'parent', type: 'reference', ref: 'account', label: 'Hoofdaccount' },
      { name: 'industry', type: 'string', label: 'Branche' },
      { name: 'website', type: 'string', label: 'Website' },
      { name: 'phone', type: 'string', label: 'Telefoon' },
      { name: 'notes', type: 'text', label: 'Interne notities' },
      ...external,
    ],
  },
  {
    name: 'contact',
    label: 'Contactpersonen',
    display: 'name',
    search: ['name', 'email'],
    fields: [
      { name: 'name', type: 'string', label: 'Naam', required: true },
      { name: 'email', type: 'string', label: 'E-mail' },
      { name: 'phone', type: 'string', label: 'Telefoon' },
      { name: 'account', type: 'reference', ref: 'account', label: 'Account', required: true },
      { name: 'user', type: 'reference', ref: 'user', label: 'Portaalgebruiker' },
      { name: 'is_account_admin', type: 'boolean', label: 'Klantbeheerder', default: false },
      ...external,
    ],
  },
  {
    name: 'contract',
    label: 'Contracten',
    display: 'name',
    search: ['name'],
    fields: [
      { name: 'name', type: 'string', label: 'Naam', required: true },
      { name: 'account', type: 'reference', ref: 'account', label: 'Account', required: true },
      { name: 'sla_policy', type: 'reference', ref: 'sla_policy', label: 'SLA-beleid', required: true },
      { name: 'start_date', type: 'date', label: 'Ingangsdatum' },
      { name: 'end_date', type: 'date', label: 'Einddatum' },
      { name: 'active', type: 'boolean', label: 'Actief', default: true },
      { name: 'covers_child_accounts', type: 'boolean', label: 'Geldt ook voor onderliggende accounts', default: false },
      ...external,
    ],
  },
  {
    name: 'case',
    label: 'Zaken',
    display: 'number',
    search: ['number', 'subject'],
    fields: [
      { name: 'number', type: 'string', label: 'Nummer', system: true },
      { name: 'subject', type: 'string', label: 'Onderwerp', required: true },
      { name: 'description', type: 'text', label: 'Omschrijving' },
      {
        name: 'account',
        type: 'reference',
        ref: 'account',
        label: 'Account',
        required: true,
        default: (ctx: { attrs: Record<string, unknown> }) => ctx.attrs.primary_account_id ?? null,
      },
      {
        name: 'contact',
        type: 'reference',
        ref: 'contact',
        label: 'Contactpersoon',
        default: (ctx: { attrs: Record<string, unknown> }) =>
          Array.isArray(ctx.attrs.contact_ids) ? (ctx.attrs.contact_ids[0] ?? null) : null,
      },
      { name: 'contract', type: 'reference', ref: 'contract', label: 'Contract', system: true },
      {
        name: 'priority',
        type: 'choice',
        label: 'Prioriteit',
        required: true,
        default: '3',
        choices: [
          { value: '1', label: '1 - Kritiek' },
          { value: '2', label: '2 - Hoog' },
          { value: '3', label: '3 - Normaal' },
          { value: '4', label: '4 - Laag' },
        ],
      },
      { name: 'status', type: 'choice', label: 'Status', required: true, default: 'new', choices: CASE_STATUSES },
      {
        name: 'channel',
        type: 'choice',
        label: 'Kanaal',
        default: 'portal',
        choices: [
          { value: 'portal', label: 'Portaal' },
          { value: 'email', label: 'E-mail' },
          { value: 'phone', label: 'Telefoon' },
          { value: 'chat', label: 'Chat' },
          { value: 'api', label: 'API' },
        ],
      },
      {
        name: 'category',
        type: 'choice',
        label: 'Categorie',
        default: 'question',
        choices: [
          { value: 'question', label: 'Vraag' },
          { value: 'incident', label: 'Storing' },
          { value: 'request', label: 'Verzoek' },
          { value: 'billing', label: 'Facturatie' },
          { value: 'complaint', label: 'Klacht' },
        ],
      },
      { name: 'assignment_group', type: 'reference', ref: 'group', label: 'Groep' },
      { name: 'assigned_to', type: 'reference', ref: 'user', label: 'Behandelaar' },
      { name: 'confidential', type: 'boolean', label: 'Vertrouwelijk', default: false },
      { name: 'resolution_notes', type: 'text', label: 'Oplossing' },
      { name: 'sla_policy', type: 'reference', ref: 'sla_policy', label: 'SLA-beleid', system: true },
      { name: 'response_due', type: 'datetime', label: 'Reactie uiterlijk', system: true },
      { name: 'resolution_due', type: 'datetime', label: 'Oplossing uiterlijk', system: true },
      { name: 'first_response_at', type: 'datetime', label: 'Eerste reactie', system: true },
      { name: 'resolved_at', type: 'datetime', label: 'Opgelost op', system: true },
      { name: 'closed_at', type: 'datetime', label: 'Gesloten op', system: true },
      { name: 'sla_paused_at', type: 'datetime', label: 'SLA gepauzeerd sinds', system: true },
      { name: 'sla_paused_minutes', type: 'integer', label: 'SLA gepauzeerd (werkminuten)', system: true, default: 0 },
    ],
    computed: [
      { name: 'response_sla', type: 'json', label: 'Reactie-SLA', compute: (row, ctx) => sla(row, ctx, 'response') },
      { name: 'resolution_sla', type: 'json', label: 'Oplos-SLA', compute: (row, ctx) => sla(row, ctx, 'resolution') },
    ],
  },
  {
    name: 'case_note',
    label: 'Notities',
    fields: [
      { name: 'case', type: 'reference', ref: 'case', label: 'Zaak', required: true },
      {
        name: 'kind',
        type: 'choice',
        label: 'Soort',
        required: true,
        default: 'comment',
        choices: [
          { value: 'comment', label: 'Reactie (zichtbaar voor klant)' },
          { value: 'work_note', label: 'Interne notitie' },
        ],
      },
      { name: 'body', type: 'text', label: 'Tekst', required: true },
    ],
  },
];
