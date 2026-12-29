// SPDX-License-Identifier: AGPL-3.0-or-later
// Email in and out (T18): cases from mail, replies linked by Message-ID and case number, loop protection, the
// outbox with retries, and who may read the mail log.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, SmtpError, coreModule, createServer, parseMail } from '@servry/core';
import type { Envelope } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { MailSender, REPLY_MARKER, emailModule, replyText, setMailTransport } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

const sample = (name: string): string => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'latin1');

interface Sent {
  envelope: Envelope;
  raw: string;
}

async function setup(t: { after: (fn: () => void) => void }) {
  let now = new Date('2026-12-06T10:00:00Z');
  const sent: Sent[] = [];
  let failNext: Error | null = null;
  setMailTransport({
    send: async (envelope, raw) => {
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      sent.push({ envelope, raw });
      return '250 2.0.0 Ok: queued';
    },
  });
  t.after(() => setMailTransport(undefined));
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, emailModule], clock: () => now });
  await p.seed();
  await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', 'mail-demo', { assignment_group: 'g-support' });
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/api/mail-inboxes/mail-demo/token`, { method: 'POST', headers: { 'x-servry-user': 'u-anne' } });
  assert.equal(res.status, 200);
  const token = ((await res.json()) as { token: string }).token;
  const post = async (raw: string, auth: string | null = token) => {
    const headers: Record<string, string> = { 'content-type': 'message/rfc822' };
    if (auth) headers.authorization = `Bearer ${auth}`;
    const r = await fetch(`${base}/api/mail/inbound`, { method: 'POST', headers, body: Buffer.from(raw, 'latin1') });
    return { status: r.status, json: (await r.json()) as any };
  };
  const api = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { 'x-servry-user': user, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };
  const sender = new MailSender(p, { owner: 'test' });
  return {
    p,
    post,
    api,
    sent,
    sender,
    failOnce: (err: Error) => (failNext = err),
    tick: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)),
    outbox: async () => (await p.records.find('mail_message', { direction: 'out' })) as any[],
  };
}

test('a message from a known contact opens a case and gets a confirmation that answers it', async (t) => {
  const { p, post, sent, sender, outbox } = await setup(t);
  const r = await post(sample('plain-utf8-qp.eml'));
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'created');
  const c = await p.records.load('case', r.json.case);
  assert.equal(c!.subject, 'Printer op de tweede verdieping doet niets – dringend');
  assert.equal(c!.contact, 'c-mark');
  assert.equal(c!.account, 'a-gemeente');
  assert.equal(c!.channel, 'email');
  assert.equal(c!.assignment_group, 'g-support');
  assert.match(String(c!.description), /foutcode E-42/);
  const timeline = await p.records.timeline(SYSTEM_SUBJECT, 'case', String(c!.id));
  assert.equal(timeline.find((e: any) => e.kind === 'created')?.data?.via, 'email');

  const [queued] = await outbox();
  assert.equal(queued.status, 'pending');
  assert.equal(queued.template, 'case_created');
  assert.equal((await sender.flush()).sent, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].envelope, { from: 'support@servry.test', to: ['mark@lindewaard.test'] });
  const mail = parseMail(Buffer.from(sent[0].raw));
  assert.equal(mail.subject, `[${c!.number}] We received your request: ${c!.subject}`);
  assert.deepEqual(mail.inReplyTo, ['a1b2c3@mail.lindewaard.test'], 'answers the customer');
  assert.equal(mail.headers.get('auto-submitted')?.[0], 'auto-generated');
  assert.ok(mail.text.startsWith(REPLY_MARKER));
  assert.match(mail.text, /Dear Mark de Boer/);
  assert.equal((await p.records.load('mail_message', queued.id))!.status, 'sent');

  // The relay delivers the same message again: no second case.
  const again = await post(sample('plain-utf8-qp.eml'));
  assert.equal(again.json.action, 'duplicate');
  assert.equal(again.json.case, c!.id);
  assert.equal((await p.records.find('case', { channel: 'email', contact: 'c-mark' })).filter((x) => x.subject === c!.subject).length, 1);
});

test('replies link by Message-ID or case number, add a note and bring the case back to the desk', async (t) => {
  const { p, post, sent, sender, api } = await setup(t);
  const created = await post(sample('plain-utf8-qp.eml'));
  const caseId = created.json.case as string;
  const number = String((await p.records.load('case', caseId))!.number);
  await sender.flush();
  const ours = parseMail(Buffer.from(sent[0].raw)).messageId!;

  await p.records.update(SYSTEM_SUBJECT, 'case', caseId, { status: 'awaiting_customer' });
  const reply = sample('reply-with-attachment.eml').replace('CASENUMBER', 'CS9999999').replaceAll('REPLYTO', ours);
  const r = await post(reply);
  assert.equal(r.json.action, 'noted', 'the Message-ID wins over a wrong case number');
  assert.equal(r.json.case, caseId);
  const [note] = await p.records.find('case_note', { case: caseId });
  assert.equal(note.kind, 'comment');
  assert.match(String(note.body), /^Email from Mark de Boer <mark@lindewaard\.test>:\n\nHierbij de foto van het display\. Het probleem is er nog steeds\./);
  assert.ok(!String(note.body).includes('wrote:'), 'the quoted history is cut off');
  assert.match(String(note.body), /Attachments in the email \(not stored\):\n- détail display\.pdf \(application\/pdf, 31 bytes\)/);
  assert.equal((await p.records.load('case', caseId))!.status, 'in_progress');
  assert.equal(sent.length, 1, 'no mail back for the customer’s own reply');

  // By case number only.
  const byTag = `From: mark@lindewaard.test\r\nSubject: Re: [${number}] Printer\r\nMessage-ID: <tag-1@lindewaard.test>\r\n\r\nNog een aanvulling.`;
  assert.equal((await post(byTag)).json.case, caseId);

  // A staff reply in the workspace goes out, in the same thread; an internal note does not.
  assert.equal((await api('u-anne', 'POST', '/api/t/case_note', { case: caseId, kind: 'comment', body: 'We sturen een monteur.' })).status, 201);
  assert.equal((await api('u-anne', 'POST', '/api/t/case_note', { case: caseId, kind: 'work_note', body: 'Monteur ingepland.' })).status, 201);
  await sender.flush();
  assert.equal(sent.length, 2);
  const out = parseMail(Buffer.from(sent[1].raw));
  assert.match(out.subject, new RegExp(`^\\[${number}\\] New reply on your case`));
  assert.match(out.text, /We sturen een monteur\./);
  assert.ok(!out.text.includes('Monteur ingepland'));
  assert.ok(out.references.includes('a1b2c3@mail.lindewaard.test') && out.references.includes(ours));

  // Resolving sends the resolution.
  assert.equal((await api('u-anne', 'PATCH', `/api/t/case/${caseId}`, { status: 'resolved', resolution_notes: 'Printer vervangen.' })).status, 200);
  await sender.flush();
  assert.equal(sent.length, 3);
  assert.match(parseMail(Buffer.from(sent[2].raw)).text, /We resolved case .*\n\nPrinter vervangen\./);
});

test('unknown senders, strangers, staff and automatic mail are handled safely', async (t) => {
  const { p, post, sent, sender } = await setup(t);
  const unknown = await post('From: someone@elsewhere.test\r\nSubject: Hallo\r\nMessage-ID: <u-1@elsewhere.test>\r\n\r\nWie ben ik?');
  assert.deepEqual([unknown.json.action, unknown.json.reason], ['ignored', 'the sender is not a known contact']);

  const created = await post(sample('plain-utf8-qp.eml'));
  const caseId = created.json.case as string;
  const number = String((await p.records.load('case', caseId))!.number);
  // Eva is a contact of another account: she cannot add to Mark's case by naming its number.
  const stranger = await post(`From: eva@zorggroep-oost.test\r\nSubject: [${number}] meekijken\r\nMessage-ID: <s-1@zorg.test>\r\n\r\nik ook`);
  assert.deepEqual([stranger.json.action, stranger.json.reason], ['ignored', 'the sender is not a contact of this case']);
  // A staff address becomes an internal note, never a message to the customer.
  const staff = await post(`From: Fatima <fatima@example.test>\r\nSubject: [${number}] intern\r\nMessage-ID: <f-1@example.test>\r\n\r\nIk pak dit op.`);
  assert.equal(staff.json.action, 'noted');
  const notes = await p.records.find('case_note', { case: caseId });
  assert.deepEqual(notes.map((n) => n.kind), ['work_note']);
  // Auto-replies, bounces, list mail and our own address are ignored, so no mail loop starts.
  for (const [headers, reason] of [
    ['Auto-Submitted: auto-replied', 'automatic message (Auto-Submitted)'],
    ['Precedence: bulk', 'automatic message (Precedence)'],
    ['X-Autoreply: yes', 'automatic reply'],
  ]) {
    const r = await post(`From: mark@lindewaard.test\r\n${headers}\r\nSubject: Out of office\r\nMessage-ID: <${reason.length}-${headers.length}@x.test>\r\n\r\nAfwezig.`);
    assert.deepEqual([r.json.action, r.json.reason], ['ignored', reason]);
  }
  const bounce = await post('From: MAILER-DAEMON@lindewaard.test\r\nSubject: Undelivered\r\n\r\nx');
  assert.equal(bounce.json.reason, 'delivery report');
  const self = await post('From: support@servry.test\r\nSubject: loop\r\n\r\nx');
  assert.equal(self.json.reason, 'sent by this inbox itself');
  await sender.flush();
  assert.equal(sent.length, 1, 'only the confirmation of the one new case');

  // An inbox that accepts anyone files unknown senders under its account.
  await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', 'mail-demo', { create_cases: 'anyone', account: 'a-gemeente' });
  const open = await post('From: Burger <burger@example.test>\r\nSubject: Vraag\r\nMessage-ID: <b-1@example.test>\r\n\r\nWanneer is het loket open?');
  assert.equal(open.json.action, 'created');
  const c = await p.records.load('case', open.json.case);
  assert.deepEqual([c!.account, c!.contact], ['a-gemeente', null]);
  assert.match(String(c!.description), /^Email from Burger <burger@example\.test>:/);
  await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', 'mail-demo', { create_cases: 'never' });
  assert.equal((await post('From: mark@lindewaard.test\r\nSubject: Nieuw\r\nMessage-ID: <n-1@x.test>\r\n\r\nx')).json.reason, 'this inbox does not open new cases');
});

test('the webhook needs a valid token and an active inbox, and refuses non-mail and oversized bodies', async (t) => {
  const { p, post } = await setup(t);
  assert.equal((await post(sample('plain-utf8-qp.eml'), null)).status, 401);
  assert.equal((await post(sample('plain-utf8-qp.eml'), 'servry_mail_wrong')).status, 401);
  assert.equal((await post('just text without headers')).status, 400);
  await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', 'mail-demo', { active: false });
  assert.equal((await post(sample('plain-utf8-qp.eml'))).status, 403);
});

test('the outbox retries with back-off and gives up on a permanent refusal', async (t) => {
  const { p, post, sender, sent, failOnce, tick, outbox } = await setup(t);
  await post(sample('plain-utf8-qp.eml'));
  failOnce(new SmtpError('SMTP connection failed: ECONNREFUSED'));
  assert.deepEqual(await sender.flush(), { sent: 0, failed: 1, dead: 0 });
  let [m] = await outbox();
  assert.equal(m.status, 'failed');
  assert.equal(m.attempts, 1);
  assert.deepEqual(await sender.flush(), { sent: 0, failed: 0, dead: 0 }, 'not before the next attempt');
  tick(1);
  assert.deepEqual(await sender.flush(), { sent: 1, failed: 0, dead: 0 });
  assert.equal(sent.length, 1);

  await p.records.update(SYSTEM_SUBJECT, 'contact', 'c-mark', { email: 'gone@lindewaard.test' });
  await post('From: Linda <linda@bouwgroep-noord.test>\r\nSubject: Iets anders\r\nMessage-ID: <l-1@bouw.test>\r\n\r\nx');
  failOnce(new SmtpError('SMTP RCPT TO refused: 550 no such user', 550));
  assert.deepEqual(await sender.flush(), { sent: 0, failed: 0, dead: 1 });
  m = (await outbox()).find((x) => x.status === 'dead');
  assert.match(String(m.last_error), /550/);
});

test('staff read the mail of cases they may read; customers and others do not, and raw mail stays hidden', async (t) => {
  const { post, api } = await setup(t);
  const created = await post(sample('plain-utf8-qp.eml'));
  const caseId = created.json.case as string;
  const asAnne = await api('u-anne', 'GET', `/api/t/mail_message?filter=${encodeURIComponent(JSON.stringify({ case: caseId }))}`);
  assert.equal(asAnne.status, 200);
  assert.equal(asAnne.json.rows.length, 2, 'the incoming mail and the confirmation');
  assert.ok(asAnne.json.rows.every((m: any) => !('raw' in m)), 'the raw message is a secret field');
  const asFatima = await api('u-fatima', 'GET', `/api/t/mail_message?filter=${encodeURIComponent(JSON.stringify({ case: caseId }))}`);
  assert.equal(asFatima.json.rows.length, 2);
  const asLinda = await api('u-linda', 'GET', '/api/t/mail_message');
  assert.equal(asLinda.json.rows?.length ?? 0, 0);
  assert.equal((await api('u-fatima', 'GET', '/api/t/mail_inbox')).json.rows?.length ?? 0, 0, 'inboxes are for administrators');
  assert.equal((await api('u-fatima', 'POST', '/api/mail-inboxes/mail-demo/token')).status, 403);
});

test('replyText keeps the new part of a reply', () => {
  assert.equal(replyText(`Nieuw\n\n${REPLY_MARKER}\noud`), 'Nieuw');
  assert.equal(replyText('Nieuw\n\nOp 6 dec. 2026 schreef Support:\n> oud\n> ouder'), 'Nieuw');
  assert.equal(replyText('> alleen geciteerd'), '');
  assert.equal(replyText('x'.repeat(200_000)).length, 100_000 + 4);
  const started = Date.now();
  replyText(`a${' '.repeat(200_000)}`);
  replyText(`${'wrote'.repeat(50_000)}${' :'.repeat(50_000)}x`);
  assert.ok(Date.now() - started < 1000);
});

test('notifications are emailed to staff who asked for it, not to requesters', async (t) => {
  const { p, post, api, sent, sender } = await setup(t);
  process.env.SERVRY_PUBLIC_URL = 'https://servry.example.org/';
  t.after(() => delete process.env.SERVRY_PUBLIC_URL);
  assert.equal((await api('u-fatima', 'PUT', '/api/notifications/preferences', { email: true })).status, 200);
  await p.records.update(SYSTEM_SUBJECT, 'user', 'u-linda', { notify_email: true });

  const created = await post(sample('plain-utf8-qp.eml'));
  const caseId = created.json.case as string;
  await sender.flush();
  sent.length = 0;
  assert.equal((await api('u-anne', 'PATCH', `/api/t/case/${caseId}`, { assigned_to: 'u-fatima' })).status, 200);
  // Mark replies by email: Fatima, the assignee, is notified of the reply.
  const number = String((await p.records.load('case', caseId))!.number);
  await post(`From: mark@lindewaard.test\r\nSubject: Re: [${number}] Printer\r\nMessage-ID: <n-reply@lindewaard.test>\r\n\r\nNog steeds stuk.`);
  const notes = (await api('u-fatima', 'GET', '/api/notifications')).json.items.filter((n: any) => n.record_id === caseId).map((n: any) => n.kind).sort();
  assert.deepEqual(notes, ['assigned', 'reply']);
  await sender.flush();
  assert.deepEqual(
    sent.map((m) => m.envelope.to[0]),
    ['fatima@example.test', 'fatima@example.test'],
    'two notification mails for Fatima; Linda opted in but is a requester',
  );
  const mail = sent.map((m) => parseMail(Buffer.from(m.raw))).find((m) => m.subject.startsWith('Assigned to you: '))!;
  assert.match(mail.subject, /^Assigned to you: CS\d+ /);
  assert.match(mail.text, new RegExp(`https://servry\\.example\\.org/#/t/case/${caseId}`));
  // Without the preference nothing is emailed.
  await api('u-fatima', 'PUT', '/api/notifications/preferences', { email: false });
  await api('u-anne', 'PATCH', `/api/t/case/${caseId}`, { status: 'awaiting_customer' });
  await sender.flush();
  assert.equal(sent.length, 2);
});

test('new_contacts: an unknown sender becomes a contact without an account, and only they can add to their case', async (t) => {
  const { p, post, sender, sent } = await setup(t);
  await p.records.update(SYSTEM_SUBJECT, 'mail_inbox', 'mail-demo', { create_cases: 'new_contacts' });
  const first = await post('From: Jade Smit <jade@consumer.test>\r\nSubject: Storing\r\nMessage-ID: <j-1@consumer.test>\r\n\r\nMijn internet ligt eruit.');
  assert.equal(first.json.action, 'created');
  const c = (await p.records.load('case', first.json.case))!;
  assert.equal(c.account, null);
  const contact = (await p.records.load('contact', String(c.contact)))!;
  assert.deepEqual([contact.name, contact.email, contact.account], ['Jade Smit', 'jade@consumer.test', null]);
  await sender.flush();
  assert.equal(sent.length, 1, 'the new contact gets the confirmation');

  // A second mail reuses the contact.
  const again = await post('From: jade@consumer.test\r\nSubject: Nog een vraag\r\nMessage-ID: <j-2@consumer.test>\r\n\r\nEn de factuur?');
  assert.equal((await p.records.load('case', again.json.case))!.contact, contact.id);
  assert.equal((await p.records.find('contact', { email: 'jade@consumer.test' })).length, 1);

  // Another consumer without an account cannot add to Jade's case by naming its number.
  const other = await post('From: tim@consumer.test\r\nSubject: hoi\r\nMessage-ID: <t-1@consumer.test>\r\n\r\nx');
  assert.equal(other.json.action, 'created');
  const intrude = await post(`From: tim@consumer.test\r\nSubject: [${String(c.number)}] meelezen\r\nMessage-ID: <t-2@consumer.test>\r\n\r\nx`);
  assert.deepEqual([intrude.json.action, intrude.json.reason], ['ignored', 'the sender is not a contact of this case']);
});
