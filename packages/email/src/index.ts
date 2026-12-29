// SPDX-License-Identifier: AGPL-3.0-or-later
// Email module (T18): cases by email in, replies and notifications out. Incoming mail arrives from a mail relay
// as a raw message on a webhook with its own token; outgoing mail goes through an SMTP relay. Both use only open
// standards (RFC 5321, 5322, 2045-2047), so any mail server can sit in front.

import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ForbiddenError, NotFoundError, SYSTEM_SUBJECT, UnauthorizedError, sha256 } from '@servry/core';
import type { Platform, PolicyInput, Row, Route, ServryModule, Subject, TableDef } from '@servry/core';
import { receiveMail } from './inbound.ts';
import { MailSender, mailTransport, outboundHooks } from './outbound.ts';

export { receiveMail, replyText, isAutomatic } from './inbound.ts';
export type { InboundOutcome, InboundAction } from './inbound.ts';
export { DEFAULT_TEMPLATES, MailSender, REPLY_MARKER, caseTag, enqueue, mailTransport, renderTemplate, setMailTransport } from './outbound.ts';
export type { MailEvent, MailSendResult, MailSenderOptions, MailTransport } from './outbound.ts';

const EVENTS = [
  { value: 'case_created', label: 'Case created' },
  { value: 'reply', label: 'Reply from the service desk' },
  { value: 'resolved', label: 'Case resolved' },
];

export const tables: TableDef[] = [
  {
    name: 'mail_inbox',
    label: 'Mail inboxes',
    display: 'name',
    config: true,
    fields: [
      { name: 'name', type: 'string', label: 'Name', required: true },
      { name: 'address', type: 'string', label: 'Email address', required: true },
      { name: 'display_name', type: 'string', label: 'Sender name in outgoing mail' },
      { name: 'active', type: 'boolean', label: 'Active', default: true },
      {
        name: 'create_cases',
        type: 'choice',
        label: 'New cases from',
        default: 'known_contacts',
        choices: [
          { value: 'known_contacts', label: 'Known contacts only' },
          { value: 'anyone', label: 'Anyone (unknown senders go to the account below)' },
          { value: 'new_contacts', label: 'Anyone (an unknown sender becomes a new contact, for consumers)' },
          { value: 'never', label: 'Nobody (replies to existing cases only)' },
        ],
      },
      { name: 'account', type: 'reference', ref: 'account', label: 'Account for unknown senders' },
      { name: 'assignment_group', type: 'reference', ref: 'group', label: 'Assignment group for new cases' },
      { name: 'token_hash', type: 'string', label: 'Token (hash)', secret: true },
    ],
  },
  {
    name: 'mail_template',
    label: 'Mail templates',
    display: 'event',
    config: true,
    fields: [
      { name: 'event', type: 'choice', label: 'Event', required: true, choices: EVENTS },
      { name: 'active', type: 'boolean', label: 'Active (inactive turns this message off)', default: true },
      { name: 'subject', type: 'string', label: 'Subject', required: true },
      { name: 'body', type: 'text', label: 'Text', required: true },
    ],
  },
  {
    name: 'mail_message',
    label: 'Email messages',
    display: 'subject',
    search: ['subject', 'from_address'],
    index: ['message_id', 'case'],
    fields: [
      {
        name: 'direction',
        type: 'choice',
        label: 'Direction',
        required: true,
        system: true,
        choices: [
          { value: 'in', label: 'Incoming' },
          { value: 'out', label: 'Outgoing' },
        ],
      },
      {
        name: 'status',
        type: 'choice',
        label: 'Status',
        required: true,
        system: true,
        choices: [
          { value: 'received', label: 'Received' },
          { value: 'ignored', label: 'Ignored' },
          { value: 'pending', label: 'Waiting to be sent' },
          { value: 'sent', label: 'Sent' },
          { value: 'failed', label: 'Failed, will try again' },
          { value: 'dead', label: 'Failed, given up' },
        ],
      },
      { name: 'case', type: 'reference', ref: 'case', label: 'Case', system: true },
      { name: 'note', type: 'reference', ref: 'case_note', label: 'Note', system: true },
      { name: 'inbox', type: 'reference', ref: 'mail_inbox', label: 'Inbox', system: true },
      { name: 'template', type: 'string', label: 'Template', system: true },
      { name: 'message_id', type: 'string', label: 'Message-ID', system: true },
      { name: 'in_reply_to', type: 'string', label: 'In-Reply-To', system: true },
      { name: 'from_address', type: 'string', label: 'From', system: true },
      { name: 'to_addresses', type: 'json', label: 'To', system: true },
      { name: 'subject', type: 'string', label: 'Subject', system: true },
      { name: 'body', type: 'text', label: 'Text sent', system: true },
      // The full message as sent; kept for retries and dropped some time after sending.
      { name: 'raw', type: 'text', label: 'Raw message', system: true, secret: true },
      { name: 'reason', type: 'string', label: 'Why it was ignored', system: true },
      { name: 'attempts', type: 'integer', label: 'Attempts', system: true, default: 0 },
      { name: 'next_attempt_at', type: 'datetime', label: 'Next attempt', system: true },
      { name: 'sent_at', type: 'datetime', label: 'Sent at', system: true },
      { name: 'server_reply', type: 'string', label: 'Reply of the mail server', system: true },
      { name: 'last_error', type: 'string', label: 'Last error', system: true },
    ],
  },
];

export const policies: PolicyInput[] = [
  // Inboxes and templates: only administrators (core.admin.all) see and manage them.
  {
    id: 'email.message.staff.read',
    description: 'Staff see the email of a case, when they may read the case.',
    table: 'mail_message',
    actions: ['read'],
    roles: ['staff'],
    when: { case: { $can: 'read' } },
  },
];

const isAdmin = (s: Subject | null): boolean => !!s?.roles.includes('admin');

/** The active inbox that the bearer token belongs to. */
async function inboxFor(p: Platform, req: IncomingMessage): Promise<Row> {
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) throw new UnauthorizedError('Missing mail inbox token');
  const [inbox] = await p.records.find('mail_inbox', { token_hash: sha256(token) });
  if (!inbox) throw new UnauthorizedError('Invalid mail inbox token');
  if (!inbox.active) throw new ForbiddenError('This mail inbox is turned off');
  return inbox;
}

/** Largest accepted message in bytes: SERVRY_MAIL_MAX_BYTES, default 25 MiB. */
export function maxMailBytes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SERVRY_MAIL_MAX_BYTES || 25 * 1024 * 1024);
  return Number.isInteger(n) && n > 0 ? n : 25 * 1024 * 1024;
}

export const routes: Route[] = [
  {
    method: 'POST',
    path: '/api/mail/inbound',
    auth: 'none',
    body: 'raw',
    maxBody: maxMailBytes(),
    handler: async ({ platform: p, req, body }) => {
      const inbox = await inboxFor(p, req);
      return receiveMail(p, inbox, body as Buffer);
    },
  },
  {
    method: 'POST',
    path: '/api/mail-inboxes/:id/token',
    handler: async ({ platform: p, params, subject }) => {
      if (!isAdmin(subject)) throw new ForbiddenError('Only administrators can issue tokens');
      if (!(await p.records.load('mail_inbox', params.id))) throw new NotFoundError();
      const token = `servry_mail_${randomBytes(24).toString('base64url')}`;
      await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', params.id, { token_hash: sha256(token) });
      return { token, note: 'Store this token: it is shown only once. A new token replaces the previous one.' };
    },
  },
];

export const emailModule: ServryModule = {
  name: 'email',
  label: 'Email',
  version: '0.1.0',
  description: 'Cases by email: incoming mail from a relay opens cases or adds replies; replies and status changes go out through SMTP.',
  summary: 'Let customers open and answer cases by email, and email them replies and resolutions.',
  docs: 'packages/email/README.md',
  dependsOn: ['core', 'customer-data', 'case-management'],
  tables,
  policies,
  routes,
  hooks: outboundHooks,
  // Without SERVRY_SMTP_HOST nothing is queued or sent, so there is no sender to run.
  services: (p) => (mailTransport() ? [new MailSender(p)] : []),
  seed: async (p) => {
    await p.records.create(SYSTEM_SUBJECT, 'mail_inbox', {
      id: 'mail-demo',
      name: 'Support',
      address: 'support@servry.test',
      display_name: 'Servry demo support',
      create_cases: 'known_contacts',
    });
  },
};
