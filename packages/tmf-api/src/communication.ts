// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF681 Communication Management v4 (the release in the official mirror; no v5 published): the messages of a case,
// read-only. Two Servry sources become one collection:
// - replies on a case (case_note of kind 'comment'), id 'note-<id>', messageType 'caseReply';
// - email in and out (mail_message, email module), id 'email-<id>', messageType 'email'.
// Internal notes are never communication and are not shown, not even to staff. Everything is read through
// RecordService, so a requester sees only the replies on their own cases and email stays staff-only.

import { ForbiddenError, NotFoundError, ValidationError } from '@servry/core';
import type { Platform, Row, Subject } from '@servry/core';
import { has, listParts, parseFields, parsePaging, selectFields, sendList, tmfRoute, type ListPart, type TmfContext } from './base.ts';
import { COMMUNICATION_MESSAGE_PATH, TROUBLE_TICKET_PATH, hrefOf } from './paths.ts';

export const NOTE_PREFIX = 'note-';
export const EMAIL_PREFIX = 'email-';

/** Email status in Servry to the CommunicationMessageStateType of TMF681 v4. */
export const MAIL_STATE: Record<string, string> = {
  received: 'completed',
  sent: 'completed',
  pending: 'initial',
  failed: 'inProgress',
  ignored: 'cancelled',
  dead: 'failed',
};

const MESSAGE_TYPES = new Set(['caseReply', 'email']);
const STATES = new Set(['initial', 'inProgress', 'completed', 'cancelled', 'failed']);

const refs = (row: Row): Record<string, string | null> => (row._refs ?? {}) as Record<string, string | null>;
const str = (name: string, value: unknown) => ({ name, value: String(value), valueType: 'string', '@type': 'Characteristic' });

/** A reply on a case as a CommunicationMessage. */
function fromNote(row: Row): Record<string, unknown> {
  const m: Record<string, unknown> = { id: `${NOTE_PREFIX}${row.id}`, href: hrefOf(COMMUNICATION_MESSAGE_PATH, `${NOTE_PREFIX}${row.id}`) };
  m.messageType = 'caseReply';
  if (has(row, 'body')) m.content = row.body;
  if (has(row, 'created_at')) {
    m.sendTime = row.created_at;
    m.sendTimeComplete = row.created_at;
  }
  m.state = 'completed';
  if (has(row, 'created_by')) {
    const sender: Record<string, unknown> = { id: String(row.created_by) };
    const name = refs(row).created_by;
    if (name) sender.name = name;
    sender['@type'] = 'Sender';
    m.sender = sender;
  }
  const chars = [];
  if (has(row, 'case')) {
    const number = refs(row).case;
    if (number) chars.push(str('troubleTicketId', number), str('troubleTicketHref', hrefOf(TROUBLE_TICKET_PATH, number)));
  }
  if (chars.length) m.characteristic = chars;
  m['@type'] = 'CommunicationMessage';
  return m;
}

/** An email as a CommunicationMessage. Addresses only; the raw message never leaves Servry. */
function fromEmail(row: Row): Record<string, unknown> {
  const m: Record<string, unknown> = { id: `${EMAIL_PREFIX}${row.id}`, href: hrefOf(COMMUNICATION_MESSAGE_PATH, `${EMAIL_PREFIX}${row.id}`) };
  m.messageType = 'email';
  if (has(row, 'subject')) m.subject = row.subject;
  if (has(row, 'body')) m.content = row.body;
  if (has(row, 'status')) m.state = MAIL_STATE[String(row.status)] ?? 'initial';
  const sentAt = has(row, 'sent_at') ? row.sent_at : row.direction === 'in' && has(row, 'created_at') ? row.created_at : null;
  if (sentAt) {
    m.sendTime = sentAt;
    m.sendTimeComplete = sentAt;
  }
  if (has(row, 'next_attempt_at') && row.status !== 'sent') m.scheduledSendTime = row.next_attempt_at;
  if (has(row, 'attempts')) m.tryTimes = Number(row.attempts);
  if (has(row, 'from_address')) m.sender = { email: row.from_address, '@type': 'Sender' };
  if (Array.isArray(row.to_addresses) && row.to_addresses.length) {
    m.receiver = row.to_addresses.map((a) => ({ email: String(a), '@type': 'Receiver' }));
  }
  const chars = [];
  if (has(row, 'direction')) chars.push(str('direction', row.direction === 'in' ? 'inbound' : 'outbound'));
  if (has(row, 'case')) {
    const number = refs(row).case;
    if (number) chars.push(str('troubleTicketId', number), str('troubleTicketHref', hrefOf(TROUBLE_TICKET_PATH, number)));
  }
  if (has(row, 'message_id')) chars.push(str('messageId', row.message_id));
  if (chars.length) m.characteristic = chars;
  m['@type'] = 'CommunicationMessage';
  return m;
}

/** The email table exists only when the email module is on. */
const hasEmail = (p: Platform): boolean => p.schema.all().some((t) => t.name === 'mail_message');

/** One message by its TMF id; unknown, invisible and internal notes are all 404. */
async function readMessage(p: Platform, s: Subject, id: string): Promise<Record<string, unknown>> {
  try {
    if (id.startsWith(NOTE_PREFIX)) {
      const row = await p.records.get(s, 'case_note', id.slice(NOTE_PREFIX.length));
      if (row.kind !== 'comment') throw new NotFoundError();
      return fromNote(row);
    }
    if (id.startsWith(EMAIL_PREFIX) && hasEmail(p)) return fromEmail(await p.records.get(s, 'mail_message', id.slice(EMAIL_PREFIX.length)));
  } catch (err) {
    if (err instanceof ForbiddenError) throw new NotFoundError();
    throw err;
  }
  throw new NotFoundError();
}

export function communicationRoutes() {
  return [
    tmfRoute('GET', COMMUNICATION_MESSAGE_PATH, async (ctx: TmfContext) => {
      const { platform: p, subject: s, query } = ctx;
      const fields = parseFields(query);
      const { offset, limit } = parsePaging(query);
      const type = query.get('messageType');
      if (type !== null && !MESSAGE_TYPES.has(type)) throw new ValidationError(`Unknown messageType '${type}': use caseReply or email`);
      const state = query.get('state');
      if (state !== null && !STATES.has(state)) throw new ValidationError(`Unknown state '${state}'`);
      // Replies are always completed; email states map back to Servry statuses.
      const noteWanted = type !== 'email' && (state === null || state === 'completed');
      const mailFilter: Record<string, unknown> = {};
      if (state !== null) mailFilter.status = Object.keys(MAIL_STATE).filter((k) => MAIL_STATE[k] === state);
      const mailWanted = type !== 'caseReply' && hasEmail(p);

      // Replies first, then email, each newest first: offset and limit run over the two lists in that order.
      const list = (table: string, filter: Record<string, unknown>) => (o: number, l: number) =>
        p.records.list(s, table, { filter, sort: 'created_at', order: 'desc', offset: o, limit: l });
      const parts: ListPart<Record<string, unknown>>[] = [];
      if (noteWanted) parts.push({ fetch: list('case_note', { kind: 'comment' }), map: fromNote });
      if (mailWanted) parts.push({ fetch: list('mail_message', mailFilter), map: fromEmail });
      const { items, total } = await listParts(parts, offset, limit);
      sendList(ctx, items.map((m) => selectFields(m, fields)), total);
    }),
    tmfRoute('GET', `${COMMUNICATION_MESSAGE_PATH}/:id`, async (ctx: TmfContext) => {
      const fields = parseFields(ctx.query);
      return selectFields(await readMessage(ctx.platform, ctx.subject, ctx.params.id), fields);
    }),
  ];
}
