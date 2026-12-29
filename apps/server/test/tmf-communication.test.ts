// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF681 with the email module on: email in and out of a case are communication messages next to the replies.
// Email stays staff-only, like in the REST API; the raw message never appears.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { emailModule } from '@servry/email';
import { tmfApiModule } from '@servry/tmf-api';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const MSG = '/tmf-api/communicationManagement/v4/communicationMessage';

test('TMF681: email of a case for staff, with state, addresses and the ticket; never for requesters', async (t) => {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, emailModule, tmfApiModule] });
  await p.seed();
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, user: string) => {
    const r = await fetch(base + path, { headers: { 'x-servry-user': user } });
    return { status: r.status, json: (await r.json()) as any, total: r.headers.get('x-total-count') };
  };

  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Roster sync', account: 'a-zorg', contact: 'c-eva', priority: '3' });
  const inbound = await p.records.create(SYSTEM_SUBJECT, 'mail_message', {
    direction: 'in',
    status: 'received',
    case: c.id,
    message_id: '<in-1@zorggroep-oost.test>',
    from_address: 'eva@zorggroep-oost.test',
    to_addresses: ['support@servry.test'],
    subject: 'Roster sync',
    body: 'It stopped again.',
    raw: 'From: eva@zorggroep-oost.test\r\n\r\nIt stopped again.',
  });
  const outbound = await p.records.create(SYSTEM_SUBJECT, 'mail_message', {
    direction: 'out',
    status: 'failed',
    case: c.id,
    from_address: 'support@servry.test',
    to_addresses: ['eva@zorggroep-oost.test'],
    subject: `[${c.number}] We received your case`,
    body: 'Thank you.',
    attempts: 2,
    next_attempt_at: '2026-12-01T10:00:00.000Z',
  });

  const inMsg = await call(`${MSG}/email-${inbound.id}`, 'u-sam');
  assert.equal(inMsg.status, 200);
  const m = inMsg.json;
  assert.equal(m.messageType, 'email');
  assert.equal(m.state, 'completed');
  assert.equal(m.subject, 'Roster sync');
  assert.equal(m.content, 'It stopped again.');
  assert.deepEqual(m.sender, { email: 'eva@zorggroep-oost.test', '@type': 'Sender' });
  assert.deepEqual(m.receiver, [{ email: 'support@servry.test', '@type': 'Receiver' }]);
  const chars = Object.fromEntries(m.characteristic.map((x: any) => [x.name, x.value]));
  assert.equal(chars.direction, 'inbound');
  assert.equal(chars.troubleTicketId, c.number);
  assert.equal(chars.messageId, '<in-1@zorggroep-oost.test>');
  assert.ok(!JSON.stringify(m).includes('From: eva'), 'the raw message stays inside Servry');

  const outMsg = (await call(`${MSG}/email-${outbound.id}`, 'u-sam')).json;
  assert.equal(outMsg.state, 'inProgress');
  assert.equal(outMsg.tryTimes, 2);
  assert.equal(outMsg.scheduledSendTime, '2026-12-01T10:00:00.000Z');
  assert.equal(outMsg.sendTime, undefined, 'not sent yet');

  // Lists: replies first, then email; filters on type and state.
  const emails = await call(`${MSG}?messageType=email&limit=100`, 'u-sam');
  assert.deepEqual(emails.json.map((x: any) => x.id).sort(), [`email-${inbound.id}`, `email-${outbound.id}`].sort());
  assert.deepEqual((await call(`${MSG}?messageType=email&state=inProgress`, 'u-sam')).json.map((x: any) => x.id), [`email-${outbound.id}`]);
  const all = await call(`${MSG}?limit=1000`, 'u-sam');
  const firstEmail = all.json.findIndex((x: any) => x.messageType === 'email');
  assert.ok(firstEmail > 0 && all.json.slice(firstEmail).every((x: any) => x.messageType === 'email'));
  assert.equal(all.total, String(all.json.length));

  // Requesters see replies only: email is staff-only (policy email.message.staff.read).
  assert.equal((await call(`${MSG}/email-${inbound.id}`, 'u-eva')).status, 404);
  const eva = await call(`${MSG}?limit=1000`, 'u-eva');
  assert.ok(eva.json.length > 0 && eva.json.every((x: any) => x.messageType === 'caseReply'));
  assert.equal(eva.total, String(eva.json.length));
});
