// SPDX-License-Identifier: AGPL-3.0-or-later
// Notifications (T20): a short message to one user about a record, such as "case CS0000123 was assigned to you".
// Modules create them from their hooks with notify(); everyone reads and marks only their own. A notification is
// only made when the user may read the record at that moment, so it never reveals a record to someone who may not
// see it.

import type { Platform, Route } from './platform.ts';
import type { PolicyInput } from './access/policy.ts';
import type { FieldDef, Row, TableDef } from './schema.ts';
import { SYSTEM_SUBJECT } from './access/engine.ts';
import { NotFoundError, ValidationError } from './errors.ts';

export const NOTIFICATION_KINDS = [
  { value: 'assigned', label: 'Assigned to you' },
  { value: 'status_changed', label: 'Status changed' },
  { value: 'reply', label: 'New reply' },
];

export type NotificationKind = 'assigned' | 'status_changed' | 'reply';

export const notificationTable: TableDef = {
  name: 'notification',
  label: 'Notifications',
  display: 'title',
  index: ['user'],
  fields: [
    { name: 'user', type: 'reference', ref: 'user', label: 'For', required: true, system: true },
    { name: 'kind', type: 'choice', label: 'Kind', required: true, system: true, choices: NOTIFICATION_KINDS },
    { name: 'record_table', type: 'string', label: 'Table', required: true, system: true },
    { name: 'record_id', type: 'string', label: 'Record', required: true, system: true },
    { name: 'title', type: 'string', label: 'Title', required: true, system: true },
    { name: 'actor', type: 'reference', ref: 'user', label: 'By', system: true },
    { name: 'read_at', type: 'datetime', label: 'Read at' },
  ],
};

/** Added to the user table: whether notifications also go out by email (with the email module and SMTP). */
export const notificationUserFields: FieldDef[] = [{ name: 'notify_email', type: 'boolean', label: 'Email my notifications', default: false }];

export const notificationPolicies: PolicyInput[] = [
  {
    id: 'core.notification.own',
    description: 'Everyone sees their own notifications and marks them as read.',
    table: 'notification',
    actions: ['read', 'update'],
    when: { user: '$user.id' },
    fields: { write: ['read_at'] },
  },
];

export interface NotifyInput {
  user: string | null | undefined;
  kind: NotificationKind;
  table: string;
  record: Row;
  title: string;
  /** Who caused it; nobody is notified about their own action. */
  actor?: string | null;
}

/**
 * Creates a notification when the user exists, is active, is not the actor and may read the record. Returns the
 * notification, or null when none was made. Call it from an after hook, inside the change's transaction.
 */
export async function notify(p: Platform, input: NotifyInput): Promise<Row | null> {
  if (!input.user || input.user === input.actor) return null;
  if (!p.schema.has('notification')) return null;
  const subject = await p.subjectFor(String(input.user));
  if (!subject) return null;
  if (!(await p.access.canRow(subject, input.table, 'read', input.record))) return null;
  return p.records.create(SYSTEM_SUBJECT, 'notification', {
    user: subject.id,
    kind: input.kind,
    record_table: input.table,
    record_id: String(input.record.id),
    title: input.title.length > 200 ? `${input.title.slice(0, 199)}…` : input.title,
    actor: input.actor && input.actor !== SYSTEM_SUBJECT.id ? input.actor : null,
    read_at: null,
  });
}

const LIMIT = 50;

export function notificationRoutes(): Route[] {
  return [
    {
      // The newest notifications of the signed-in user, and how many are unread (for the bell).
      method: 'GET',
      path: '/api/notifications',
      handler: async ({ platform: p, subject, query }) => {
        const unreadOnly = query.get('unread') === '1' || query.get('unread') === 'true';
        const filter = unreadOnly ? { user: subject!.id, read_at: null } : { user: subject!.id };
        const page = await p.records.list(subject!, 'notification', { filter, sort: 'created_at', order: 'desc', limit: LIMIT });
        const unread = await p.records.list(subject!, 'notification', { filter: { user: subject!.id, read_at: null }, limit: 1 });
        return { items: page.rows, unread: unread.total };
      },
    },
    {
      method: 'POST',
      path: '/api/notifications/read-all',
      handler: async ({ platform: p, subject }) => {
        const stamp = p.now().toISOString();
        let marked = 0;
        // In pages, through RecordService: the policy decides, as for one notification.
        for (;;) {
          const page = await p.records.list(subject!, 'notification', { filter: { user: subject!.id, read_at: null }, limit: 200 });
          if (!page.rows.length) break;
          for (const n of page.rows) await p.records.update(subject!, 'notification', String(n.id), { read_at: stamp });
          marked += page.rows.length;
        }
        return { marked };
      },
    },
    {
      method: 'POST',
      path: '/api/notifications/:id/read',
      handler: async ({ platform: p, subject, params }) => {
        const n = await p.records.get(subject!, 'notification', params.id);
        if (n.read_at) return n;
        return p.records.update(subject!, 'notification', params.id, { read_at: p.now().toISOString() });
      },
    },
    {
      // Notification settings of the signed-in user. Only this one field; the rest of the user record stays
      // with administrators and SCIM.
      method: 'GET',
      path: '/api/notifications/preferences',
      handler: async ({ platform: p, subject }) => {
        const user = await p.records.load('user', subject!.id);
        if (!user) throw new NotFoundError();
        return { email: user.notify_email === true };
      },
    },
    {
      method: 'PUT',
      path: '/api/notifications/preferences',
      handler: async ({ platform: p, subject, body }) => {
        const b = body as { email?: unknown } | null;
        if (!b || typeof b !== 'object' || typeof b.email !== 'boolean' || Object.keys(b).some((k) => k !== 'email')) {
          throw new ValidationError("Send {\"email\": true} or {\"email\": false}");
        }
        if (!(await p.records.load('user', subject!.id))) throw new NotFoundError();
        await p.records.update(SYSTEM_SUBJECT, 'user', subject!.id, { notify_email: b.email });
        return { email: b.email };
      },
    },
  ];
}
