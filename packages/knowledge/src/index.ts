// SPDX-License-Identifier: AGPL-3.0-or-later
// Knowledge module: articles in Markdown for staff and requesters, linked to cases (T21).

import { fileURLToPath } from 'node:url';
import type { PolicyInput, ServryModule, TableDef, TableHooks } from '@servry/core';
import { SYSTEM_SUBJECT, ValidationError } from '@servry/core';

export const ARTICLE_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'retired', label: 'Retired' },
];

export const tables: TableDef[] = [
  {
    name: 'kb_article',
    label: 'Knowledge articles',
    display: 'title',
    search: ['title', 'body', 'category'],
    fields: [
      { name: 'title', type: 'string', label: 'Title', required: true },
      // Markdown. The web workspace renders it without ever interpreting HTML (web/markdown.js).
      { name: 'body', type: 'text', label: 'Text (Markdown)' },
      { name: 'status', type: 'choice', label: 'Status', required: true, default: 'draft', choices: ARTICLE_STATUSES },
      {
        name: 'audience',
        type: 'choice',
        label: 'Audience',
        required: true,
        default: 'internal',
        choices: [
          { value: 'internal', label: 'Internal (staff only)' },
          { value: 'public', label: 'Public (requesters too)' },
        ],
      },
      { name: 'category', type: 'string', label: 'Category' },
      // Goes up by one whenever the title or text changes.
      { name: 'version', type: 'integer', label: 'Version', system: true, default: 1 },
      { name: 'published_at', type: 'datetime', label: 'Published at', system: true },
    ],
  },
  {
    name: 'kb_article_case',
    label: 'Article links',
    fields: [
      { name: 'article', type: 'reference', ref: 'kb_article', label: 'Article', required: true },
      { name: 'case', type: 'reference', ref: 'case', label: 'Case', required: true },
    ],
  },
];

/** What requesters may read of a published public article. */
const PUBLIC_FIELDS = ['id', 'title', 'body', 'status', 'audience', 'category', 'version', 'published_at', 'updated_at'];

export const policies: PolicyInput[] = [
  {
    id: 'knowledge.article.staff.read',
    description: 'Staff read every article, drafts and retired ones included.',
    table: 'kb_article',
    actions: ['read'],
    roles: ['staff'],
  },
  {
    id: 'knowledge.article.staff.write',
    description: 'Staff write and change articles.',
    table: 'kb_article',
    actions: ['create', 'update'],
    roles: ['staff'],
  },
  {
    id: 'knowledge.article.requester.read',
    description: 'Requesters read published public articles.',
    table: 'kb_article',
    actions: ['read'],
    roles: ['customer'],
    when: { status: 'published', audience: 'public' },
    fields: { read: PUBLIC_FIELDS },
  },
  {
    id: 'knowledge.link.staff',
    description: 'Staff link articles to cases and remove links.',
    table: 'kb_article_case',
    actions: ['read', 'create', 'delete'],
    roles: ['staff'],
  },
  {
    id: 'knowledge.link.requester.read',
    description: 'Requesters see which articles are linked to a case, when they may read both.',
    table: 'kb_article_case',
    actions: ['read'],
    roles: ['customer'],
    when: { case: { $can: 'read' }, article: { $can: 'read' } },
  },
];

const articleHooks: TableHooks = {
  beforeCreate: ({ row, now }) => {
    row.version = 1;
    if (row.status === 'published') row.published_at = now.toISOString();
  },
  beforeUpdate: ({ row, prev, now }) => {
    if (row.title !== prev!.title || row.body !== prev!.body) row.version = Number(prev!.version ?? 1) + 1;
    if (row.status === 'published' && prev!.status !== 'published') row.published_at = now.toISOString();
  },
};

const linkHooks: TableHooks = {
  beforeCreate: async ({ row, platform }) => {
    if (!row.article || !row.case) return; // validation reports the missing field
    const existing = await platform.records.find('kb_article_case', { article: row.article, case: row.case });
    if (existing.length) throw new ValidationError('This article is already linked to the case');
  },
};

export const hooks: Record<string, TableHooks> = { kb_article: articleHooks, kb_article_case: linkHooks };

/** Fictional sample articles for the demo. */
async function seed(p: Parameters<NonNullable<ServryModule['seed']>>[0]): Promise<void> {
  const S = SYSTEM_SUBJECT;
  await p.records.create(S, 'kb_article', {
    id: 'kb-portal-password',
    title: 'Resetting your portal password',
    category: 'Portal',
    audience: 'public',
    status: 'published',
    body: [
      'Forgot your password? You can set a new one yourself.',
      '',
      '1. Open the sign-in page and choose **Forgot password**.',
      '2. Enter the email address of your account.',
      '3. Follow the link in the email within *one hour*.',
      '',
      'Still stuck? Reply to your case and an agent will help.',
    ].join('\n'),
  });
  await p.records.create(S, 'kb_article', {
    id: 'kb-p1-escalation',
    title: 'Escalation procedure for critical cases',
    category: 'Procedures',
    audience: 'internal',
    status: 'published',
    body: [
      '## When',
      '',
      'A case with priority **1 - Critical**, or a customer that reports an outage of a whole site.',
      '',
      '## Steps',
      '',
      '- Assign the case to yourself and set the status to *In progress*.',
      '- Inform the duty manager of your group.',
      '- Post an update on the case at least every hour.',
    ].join('\n'),
  });
  await p.records.create(S, 'kb_article', {
    id: 'kb-printer-draft',
    title: 'Printer shows "offline"',
    category: 'Hardware',
    audience: 'public',
    status: 'draft',
    body: 'Check that the printer and the computer are on the same network, then restart the printer.',
  });
  await p.records.create(S, 'kb_article_case', { article: 'kb-portal-password', case: 'case-1' });
}

export const knowledgeModule: ServryModule = {
  name: 'knowledge',
  label: 'Knowledge base',
  version: '0.1.0',
  description: 'Knowledge articles in Markdown for staff and requesters, linked to cases',
  summary: 'Write down answers once: internal procedures for staff and published articles that requesters can read themselves.',
  docs: 'packages/knowledge/README.md',
  web: { dir: fileURLToPath(new URL('../web/', import.meta.url)) },
  dependsOn: ['core', 'case-management'],
  tables,
  policies,
  hooks,
  seed,
};
