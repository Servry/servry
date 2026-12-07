// SPDX-License-Identifier: AGPL-3.0-or-later
// Incoming email (T18). A mail relay posts the raw message (RFC 5322); Servry links it to a case through the case
// number in the subject or the In-Reply-To/References headers, adds it as a note, or opens a new case when the
// sender is a known contact. Servry does not check SPF or DKIM: that is the relay's job (see docs/email.md).

import type { Platform, Row, Subject } from '@servry/core';
import { SYSTEM_SUBJECT, normalizeAddress, parseMail, type ParsedMail } from '@servry/core';
import { REPLY_MARKER, enqueue } from './outbound.ts';

export type InboundAction = 'created' | 'noted' | 'duplicate' | 'ignored';

export interface InboundOutcome {
  action: InboundAction;
  case: string | null;
  /** Why a message was ignored; safe to show to the relay. */
  reason?: string;
  message: string;
}

const MAX_TEXT = 100_000;
const OPEN = ['new', 'in_progress', 'awaiting_customer', 'resolved'];

/** The new part of a reply: everything above the reply marker, without a trailing quoted block. */
export function replyText(text: string): string {
  let t = text;
  const at = t.indexOf(REPLY_MARKER);
  if (at >= 0) t = t.slice(0, at);
  const lines = t.trimEnd().split('\n');
  while (lines.length && lines.at(-1)!.trimStart().startsWith('>')) lines.pop();
  // The "On <date>, <name> wrote:" line that introduces the quote.
  const intro = lines.at(-1)?.trimEnd() ?? '';
  if (intro.endsWith(':') && /\b(wrote|schreef|écrit|schrieb)\b/i.test(intro)) lines.pop();
  t = lines.join('\n').trim();
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n[…]` : t;
}

/** Automatic mail: auto-replies, bounces and lists (RFC 3834, RFC 2076). Answering these makes mail loops. */
export function isAutomatic(mail: ParsedMail): string | null {
  const h = (name: string) => (mail.headers.get(name)?.[0] ?? '').toLowerCase();
  const auto = h('auto-submitted');
  if (auto && auto !== 'no') return 'automatic message (Auto-Submitted)';
  if (['bulk', 'junk', 'list', 'auto_reply'].includes(h('precedence'))) return 'automatic message (Precedence)';
  if (mail.headers.has('x-autoreply') || mail.headers.has('x-autorespond')) return 'automatic reply';
  if (h('content-type').startsWith('multipart/report')) return 'delivery report';
  const from = mail.from?.address ?? '';
  if (/^(mailer-daemon|postmaster)@/i.test(from)) return 'delivery report';
  return null;
}

const tagPattern = /\[(CS\d{7,12})\]/;

async function caseByNumber(p: Platform, number: string): Promise<Row | undefined> {
  return (await p.records.find('case', { number }))[0];
}

/** The case this message belongs to: by our own Message-IDs first, then by the case number in the subject. */
async function findCase(p: Platform, mail: ParsedMail): Promise<Row | undefined> {
  for (const id of [...mail.inReplyTo, ...mail.references.slice().reverse()]) {
    const [m] = await p.records.find('mail_message', { message_id: id });
    if (m?.case) {
      const c = await p.records.load('case', String(m.case));
      if (c) return c;
    }
  }
  const tag = tagPattern.exec(mail.subject);
  return tag ? caseByNumber(p, tag[1]) : undefined;
}

async function contactsByAddress(p: Platform, address: string): Promise<Row[]> {
  const rows = await p.store.all(`SELECT "id" FROM "contact" WHERE LOWER("email") = ? ORDER BY "created_at", "id"`, [address]);
  const out: Row[] = [];
  for (const r of rows) {
    const c = await p.records.load('contact', String(r.id));
    if (c) out.push(c);
  }
  return out;
}

async function staffByAddress(p: Platform, address: string): Promise<Row | undefined> {
  const rows = await p.store.all(`SELECT "id" FROM "user" WHERE LOWER("email") = ? AND "kind" = ?`, [address, 'staff']);
  for (const r of rows) {
    const user = await p.records.load('user', String(r.id));
    if (user && user.active !== false) return user;
  }
  return undefined;
}

function attachmentList(mail: ParsedMail): string {
  if (!mail.attachments.length) return '';
  const items = mail.attachments.slice(0, 50).map((a) => `- ${a.fileName.replace(/[\r\n]/g, ' ').slice(0, 200)} (${a.contentType}, ${a.size} bytes)`);
  return `\n\nAttachments in the email (not stored):\n${items.join('\n')}`;
}

const sender = (mail: ParsedMail): string => (mail.from!.name ? `${mail.from!.name} <${mail.from!.address}>` : mail.from!.address);

async function record(p: Platform, inbox: Row, mail: ParsedMail, status: string, fields: Record<string, unknown>): Promise<Row> {
  return p.records.create({ ...SYSTEM_SUBJECT, via: 'email' }, 'mail_message', {
    direction: 'in',
    status,
    inbox: inbox.id,
    message_id: mail.messageId,
    in_reply_to: mail.inReplyTo[0] ?? null,
    from_address: mail.from?.address ?? null,
    to_addresses: mail.to.map((a) => a.address).slice(0, 50),
    subject: mail.subject.slice(0, 900),
    ...fields,
  });
}

/**
 * Handles one incoming message for an inbox. Runs under a database lock and in one transaction, so the same message
 * delivered twice (a relay that retries) creates one case.
 */
export async function receiveMail(p: Platform, inbox: Row, raw: Buffer): Promise<InboundOutcome> {
  const mail = parseMail(raw);
  return p.store.withLock('servry.email', () => p.store.transaction(() => handle(p, inbox, mail)), { timeoutMs: 30_000, pollMs: 50 });
}

async function handle(p: Platform, inbox: Row, mail: ParsedMail): Promise<InboundOutcome> {
  // Processing mail is a system process, like the alert webhooks: the rules below decide who may add what, and
  // the timeline records the channel (via: email).
  const actor: Subject = { ...SYSTEM_SUBJECT, via: 'email' };
  if (mail.messageId) {
    const [seen] = await p.records.find('mail_message', { message_id: mail.messageId });
    if (seen) return { action: 'duplicate', case: seen.case ? String(seen.case) : null, message: String(seen.id) };
  }
  const ignore = async (reason: string): Promise<InboundOutcome> => {
    const m = await record(p, inbox, mail, 'ignored', { reason });
    return { action: 'ignored', case: null, reason, message: String(m.id) };
  };
  if (!mail.from) return ignore('no valid sender address');
  const from = normalizeAddress(mail.from.address);
  if (from === normalizeAddress(String(inbox.address))) return ignore('sent by this inbox itself');
  const automatic = isAutomatic(mail);
  if (automatic) return ignore(automatic);

  const text = replyText(mail.text) || '(no text)';
  const contacts = await contactsByAddress(p, from);
  const existing = await findCase(p, mail);

  if (existing && OPEN.includes(String(existing.status))) {
    // Only someone who belongs to the case may add to it: its contact, a contact of the same account, or staff.
    // Contacts without an account (consumers) only ever match their own cases.
    const contact =
      contacts.find((c) => c.id === existing.contact) ?? (existing.account ? contacts.find((c) => c.account === existing.account) : undefined);
    const staff = contact ? undefined : await staffByAddress(p, from);
    if (!contact && !staff) return ignore('the sender is not a contact of this case');
    // A staff member's email becomes an internal note: a forged sender address must not be able to write to the customer.
    const kind = staff ? 'work_note' : 'comment';
    const note = await p.records.create(actor, 'case_note', {
      case: existing.id,
      kind,
      body: `Email from ${sender(mail)}:\n\n${text}${attachmentList(mail)}`,
    });
    // A reply from the customer brings a waiting or resolved case back to the desk.
    if (kind === 'comment') {
      const now = await p.records.load('case', String(existing.id));
      if (now && (now.status === 'awaiting_customer' || now.status === 'resolved')) {
        await p.records.update(actor, 'case', String(existing.id), { status: 'in_progress' });
      }
    }
    const m = await record(p, inbox, mail, 'received', { case: existing.id, note: note.id });
    return { action: 'noted', case: String(existing.id), message: String(m.id) };
  }

  const policy = String(inbox.create_cases ?? 'known_contacts');
  let contact = contacts[0];
  if (policy === 'never') return ignore('this inbox does not open new cases');
  if (!contact && policy === 'new_contacts') {
    // First contact from a consumer: they become a contact, under the inbox's account if it has one.
    const name = String(mail.from.name ?? '').trim() || from;
    contact = await p.records.create(actor, 'contact', { name: name.slice(0, 200), email: from, account: inbox.account ?? null });
  }
  if (!contact && (policy !== 'anyone' || !inbox.account)) return ignore('the sender is not a known contact');
  const subject = mail.subject.replace(tagPattern, '').trim() || '(no subject)';
  const c = await p.records.create(actor, 'case', {
    subject: subject.length > 200 ? `${subject.slice(0, 199)}…` : subject,
    description: `${contact ? '' : `Email from ${sender(mail)}:\n\n`}${text}${attachmentList(mail)}`,
    account: contact ? contact.account : inbox.account,
    contact: contact ? contact.id : null,
    channel: 'email',
    assignment_group: inbox.assignment_group ?? null,
  });
  const m = await record(p, inbox, mail, 'received', { case: c.id });
  // The confirmation is sent here rather than from the case hook, so it answers the customer's message.
  await enqueue(p, 'case_created', c);
  return { action: 'created', case: String(c.id), message: String(m.id) };
}
