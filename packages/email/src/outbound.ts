// SPDX-License-Identifier: AGPL-3.0-or-later
// Outgoing email (T18). A change to a case puts a rendered message in the mail outbox (`mail_message`, direction
// 'out') inside the same database transaction; a background sender delivers it through the SMTP relay. When the
// sender fails, the message is tried again with back-off; a permanent refusal (5xx) gives up at once.

import type { HookContext, Platform, Row, Subject, TableHooks } from '@servry/core';
import { Lease, SYSTEM_SUBJECT, backoffMs, buildMessage, isEmailAddress, log, sendMail, smtpFromEnv, SmtpError } from '@servry/core';
import type { Envelope } from '@servry/core';

export type MailEvent = 'case_created' | 'reply' | 'resolved';

/** Where outgoing mail goes. The default sends through SMTP when SERVRY_SMTP_HOST is set. */
export interface MailTransport {
  send(envelope: Envelope, raw: string): Promise<string>;
}

let override: MailTransport | null | undefined;
let fromEnv: MailTransport | null | undefined;

/** Replaces the transport (tests); null turns sending off, undefined returns to the environment variables. */
export function setMailTransport(t: MailTransport | null | undefined): void {
  override = t;
}

export function mailTransport(): MailTransport | null {
  if (override !== undefined) return override;
  if (fromEnv === undefined) {
    const config = smtpFromEnv();
    fromEnv = config ? { send: (envelope, raw) => sendMail(config, envelope, raw) } : null;
  }
  return fromEnv;
}

/** Above this line in a reply, the text is new; inbound mail is cut at the line. */
export const REPLY_MARKER = '##- Please type your reply above this line -##';

export const DEFAULT_TEMPLATES: Record<MailEvent, { subject: string; body: string }> = {
  case_created: {
    subject: 'We received your request: {{case.subject}}',
    body: 'Dear {{contact.name}},\n\nThank you for your message. We registered it as case {{case.number}} and will get back to you.\n\nYou can reply to this email to add information to the case.',
  },
  reply: {
    subject: 'New reply on your case: {{case.subject}}',
    body: 'Dear {{contact.name}},\n\n{{note.body}}\n\nYou can reply to this email to answer.',
  },
  resolved: {
    subject: 'Your case has been resolved: {{case.subject}}',
    body: 'Dear {{contact.name}},\n\nWe resolved case {{case.number}}:\n\n{{case.resolution_notes}}\n\nIf the problem is not solved, reply to this email and the case opens again.',
  },
};

/** Fills in {{case.number}}, {{contact.name}} and the like; unknown placeholders become empty. Plain text only. */
export function renderTemplate(template: string, values: Record<string, Record<string, unknown> | undefined>): string {
  return template.replace(/\{\{\s*([a-z_]+)\.([a-z_]+)\s*\}\}/g, (_m, obj: string, field: string) => {
    const v = values[obj]?.[field];
    return v === null || v === undefined ? '' : String(v);
  });
}

/** The number tag that links replies to the case, as in "[CS0000123] Subject". */
export const caseTag = (number: unknown): string => `[${String(number)}]`;

async function templateFor(p: Platform, event: MailEvent): Promise<{ subject: string; body: string } | null> {
  const rows = await p.records.find('mail_template', { event });
  const own = rows.find((r) => r.active !== false);
  if (own) return { subject: String(own.subject ?? ''), body: String(own.body ?? '') };
  // A template that exists but is switched off turns the message off.
  if (rows.length) return null;
  return DEFAULT_TEMPLATES[event];
}

/** The inbox to send from: the one the case's last email came in through, otherwise the first active inbox. */
async function inboxFor(p: Platform, caseId: string): Promise<Row | undefined> {
  const incoming = await p.store.all(
    `SELECT "inbox" FROM "mail_message" WHERE "case" = ? AND "direction" = 'in' AND "inbox" IS NOT NULL ORDER BY "created_at" DESC, "id" DESC`,
    [caseId],
  );
  for (const r of incoming) {
    const inbox = await p.records.load('mail_inbox', String(r.inbox));
    if (inbox?.active) return inbox;
  }
  const all = await p.store.all(`SELECT "id" FROM "mail_inbox" ORDER BY "created_at", "id"`, []);
  for (const r of all) {
    const inbox = await p.records.load('mail_inbox', String(r.id));
    if (inbox?.active) return inbox;
  }
  return undefined;
}

/** Message-IDs of the case's mail, oldest first, for In-Reply-To and References. */
async function thread(p: Platform, caseId: string): Promise<string[]> {
  const rows = await p.store.all(`SELECT "message_id" FROM "mail_message" WHERE "case" = ? AND "message_id" IS NOT NULL ORDER BY "created_at", "id"`, [caseId]);
  return rows.map((r) => String(r.message_id));
}

/** Renders and queues one message about a case to its contact. Does nothing when sending is off or nobody can receive it. */
export async function enqueue(p: Platform, event: MailEvent, c: Row, note?: Row): Promise<void> {
  if (!mailTransport()) return;
  if (!c.contact) return;
  const contact = await p.records.load('contact', String(c.contact));
  const to = contact?.email ? String(contact.email).trim() : '';
  if (!contact || !isEmailAddress(to)) return;
  const template = await templateFor(p, event);
  if (!template) return;
  const inbox = await inboxFor(p, String(c.id));
  if (!inbox || !isEmailAddress(String(inbox.address))) {
    log.warn('Not sending case email: no active mail inbox with a valid address');
    return;
  }
  const values = { case: c, contact, note, inbox };
  const tag = caseTag(c.number);
  let subject = renderTemplate(template.subject, values).trim();
  if (!subject.includes(tag)) subject = `${tag} ${subject}`;
  const text = `${REPLY_MARKER}\n\n${renderTemplate(template.body, values)}`;
  const ids = await thread(p, String(c.id));
  const from = { address: String(inbox.address), name: String(inbox.display_name ?? inbox.name ?? '') || undefined };
  const { raw, messageId } = buildMessage({
    from,
    to: [{ address: to, name: String(contact.name ?? '') || undefined }],
    subject: subject.slice(0, 900),
    text,
    inReplyTo: ids.at(-1),
    references: ids.slice(-20),
    // RFC 3834: an automatic message; well-behaved auto-responders do not answer it.
    headers: { 'Auto-Submitted': 'auto-generated' },
    date: p.now(),
  });
  await p.records.create(SYSTEM_SUBJECT, 'mail_message', {
    direction: 'out',
    status: 'pending',
    template: event,
    case: c.id,
    note: note?.id ?? null,
    inbox: inbox.id,
    message_id: messageId,
    from_address: from.address,
    to_addresses: [to],
    subject,
    body: text,
    raw,
    attempts: 0,
    next_attempt_at: p.now().toISOString(),
  });
}

const isStaff = (s: Subject): boolean => !s.system && s.roles.includes('staff');

/** The web address of Servry for links in mail: SERVRY_PUBLIC_URL, for example https://servry.example.org. */
function publicUrl(): string | null {
  const raw = process.env.SERVRY_PUBLIC_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin + u.pathname.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

/**
 * Emails a notification (T20) to a staff member who asked for it (user.notify_email). Requesters are not emailed
 * here: they already get the case mail above, and a second message would only repeat it.
 */
export async function enqueueNotification(p: Platform, n: Row): Promise<void> {
  if (!mailTransport()) return;
  const user = await p.records.load('user', String(n.user));
  if (!user || user.kind !== 'staff' || user.notify_email !== true || user.active === false) return;
  const to = String(user.email ?? '').trim();
  if (!isEmailAddress(to)) return;
  const caseId = n.record_table === 'case' ? String(n.record_id) : null;
  const inbox = await inboxFor(p, caseId ?? '');
  if (!inbox || !isEmailAddress(String(inbox.address))) return;
  const base = publicUrl();
  const link = base ? `\n\n${base}/#/t/${encodeURIComponent(String(n.record_table))}/${encodeURIComponent(String(n.record_id))}` : '';
  const from = { address: String(inbox.address), name: String(inbox.display_name ?? inbox.name ?? '') || undefined };
  const subject = String(n.title).slice(0, 900);
  const text = `${String(n.title)}${link}\n\nYou get this email because email notifications are on in your Servry settings.`;
  const { raw, messageId } = buildMessage({
    from,
    to: [{ address: to, name: String(user.name ?? '') || undefined }],
    subject,
    text,
    headers: { 'Auto-Submitted': 'auto-generated' },
    date: p.now(),
  });
  await p.records.create(SYSTEM_SUBJECT, 'mail_message', {
    direction: 'out',
    status: 'pending',
    template: 'notification',
    case: caseId,
    inbox: inbox.id,
    message_id: messageId,
    from_address: from.address,
    to_addresses: [to],
    subject,
    body: text,
    raw,
    attempts: 0,
    next_attempt_at: p.now().toISOString(),
  });
}

export const outboundHooks: Record<string, TableHooks> = {
  notification: {
    afterCreate: async ({ platform: p, row }: HookContext) => enqueueNotification(p, row),
  },
  case: {
    // A case opened by email gets its confirmation from the inbound handler, as an answer to that email.
    afterCreate: async ({ platform: p, row, subject: s }: HookContext) => {
      if (s.via !== 'email') await enqueue(p, 'case_created', row);
    },
    afterUpdate: async ({ platform: p, row, prev }: HookContext) => {
      if (prev && prev.status !== 'resolved' && row.status === 'resolved') await enqueue(p, 'resolved', row);
    },
  },
  case_note: {
    // A reply that staff wrote, in the workspace, the REST API or through MCP. Not the customer's own notes, and
    // not notes made from an incoming email.
    afterCreate: async ({ platform: p, row, subject: s }: HookContext) => {
      if (row.kind !== 'comment' || !isStaff(s) || s.via === 'email') return;
      const c = await p.records.load('case', String(row.case));
      if (c) await enqueue(p, 'reply', c, row);
    },
  },
};

// ---------------------------------------------------------------------------------------------------------
// Sending

export interface MailSenderOptions {
  intervalMs?: number;
  maxAttempts?: number;
  batchSize?: number;
  /** Sent messages keep their raw text this many days; after that only the record stays. */
  retentionDays?: number;
  leaseMs?: number;
  owner?: string;
}

export interface MailSendResult {
  sent: number;
  failed: number;
  dead: number;
}

export class MailSender {
  readonly name = 'email-outbox';
  private p: Platform;
  private opts: MailSenderOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<MailSendResult> | null = null;
  readonly lease: Lease;

  constructor(p: Platform, opts: MailSenderOptions = {}) {
    this.p = p;
    this.opts = opts;
    this.lease = new Lease(p.store, 'email.outbox', { durationMs: opts.leaseMs, owner: opts.owner, now: () => p.now() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush().catch((err) => log.error('Sending email failed', { error: err })), this.opts.intervalMs ?? 5000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
    await this.lease.release().catch((err: unknown) => log.warn('Releasing the email outbox lease failed', { error: err }));
  }

  /** Sends every message that is due, when this process holds the lease. */
  flush(): Promise<MailSendResult> {
    if (!this.running) this.running = this.send().finally(() => (this.running = null));
    return this.running;
  }

  private async send(): Promise<MailSendResult> {
    const result: MailSendResult = { sent: 0, failed: 0, dead: 0 };
    const transport = mailTransport();
    if (!transport || !(await this.lease.acquire())) return result;
    const p = this.p;
    const now = p.now();
    const rows = await p.store.all(
      `SELECT "id" FROM "mail_message" WHERE "direction" = 'out' AND "status" IN ('pending', 'failed') AND "next_attempt_at" <= ? ORDER BY "next_attempt_at", "id" LIMIT ?`,
      [now.toISOString(), Math.max(1, Math.min(this.opts.batchSize ?? 50, 500))],
    );
    let renewed = Date.now();
    for (const { id } of rows) {
      if (Date.now() - renewed > this.lease.durationMs / 3) {
        if (!(await this.lease.acquire())) break;
        renewed = Date.now();
      }
      const m = await p.records.load('mail_message', String(id));
      if (!m || !['pending', 'failed'].includes(String(m.status))) continue;
      const stamp = p.now().toISOString();
      try {
        const to = Array.isArray(m.to_addresses) ? m.to_addresses.map(String) : [];
        const reply = await transport.send({ from: String(m.from_address), to }, String(m.raw ?? ''));
        await p.records.update(SYSTEM_SUBJECT, 'mail_message', String(id), { status: 'sent', sent_at: stamp, last_error: null, server_reply: reply });
        result.sent++;
      } catch (err) {
        const attempts = Number(m.attempts ?? 0) + 1;
        const permanent = err instanceof SmtpError && err.permanent;
        const error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
        if (permanent || attempts >= (this.opts.maxAttempts ?? 10)) {
          await p.records.update(SYSTEM_SUBJECT, 'mail_message', String(id), { status: 'dead', attempts, last_error: error });
          log.warn(`Email ${String(id)} given up after ${attempts} attempt(s)`);
          result.dead++;
        } else {
          const next = new Date(now.getTime() + Math.max(backoffMs(attempts), 30_000)).toISOString();
          await p.records.update(SYSTEM_SUBJECT, 'mail_message', String(id), { status: 'failed', attempts, last_error: error, next_attempt_at: next });
          result.failed++;
        }
      }
    }
    await this.cleanup(now);
    return result;
  }

  private lastCleanup = 0;

  /** Drops the raw text of sent messages after the retention period (default 30 days), once an hour. */
  private async cleanup(now: Date): Promise<void> {
    if (now.getTime() - this.lastCleanup < 3_600_000) return;
    this.lastCleanup = now.getTime();
    const before = new Date(now.getTime() - (this.opts.retentionDays ?? 30) * 86_400_000).toISOString();
    await this.p.store.run(`UPDATE "mail_message" SET "raw" = NULL WHERE "status" = 'sent' AND "raw" IS NOT NULL AND "sent_at" < ?`, [before]);
  }
}
