// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract and access tests for TMF681 Communication (communicationMessage), TMF683 Party Interaction
// (partyInteraction) and TMF623 SLA Management (sla, slaViolation). All read-only, under the same policies as the
// REST API. The email part of TMF681 is tested in apps/server/test/tmf-communication.test.ts (needs the email module).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_SUBJECT } from '@servry/core';
import { start } from './helpers/server.ts';

const MSG = '/tmf-api/communicationManagement/v4/communicationMessage';
const PI = '/tmf-api/partyInteraction/v5/partyInteraction';
const SLA = '/tmf-api/slaManagement/v2/sla';
const VIOL = '/tmf-api/slaManagement/v2/slaViolation';
const TT = '/tmf-api/troubleTicket/v5/troubleTicket';
const ORG = '/tmf-api/partyManagement/v5/organization';
const IND = '/tmf-api/partyManagement/v5/individual';

const char = (m: any, name: string) => m.characteristic?.find((c: any) => c.name === name)?.value;

test('TMF681: replies on a case are communication messages; internal notes never are', async (t) => {
  const { p, call } = await start(t);
  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'VPN drops', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  const reply = await p.records.create({ ...SYSTEM_SUBJECT }, 'case_note', { case: c.id, kind: 'comment', body: 'Which client version?' });
  const internal = await p.records.create(SYSTEM_SUBJECT, 'case_note', { case: c.id, kind: 'work_note', body: 'Old client, probably.' });

  const res = await call(`${MSG}/note-${reply.id}`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const m = res.json;
  assert.equal(m.id, `note-${reply.id}`);
  assert.equal(m.href, `${MSG}/note-${reply.id}`);
  assert.equal(m['@type'], 'CommunicationMessage');
  assert.equal(m.messageType, 'caseReply');
  assert.equal(m.content, 'Which client version?');
  assert.equal(m.state, 'completed');
  assert.equal(typeof m.sendTime, 'string');
  assert.equal(char(m, 'troubleTicketId'), c.number);
  assert.equal(char(m, 'troubleTicketHref'), `${TT}/${c.number}`);
  // Only attributes of the TMF681 v4 CommunicationMessage.
  const allowed = new Set(['id', 'href', 'content', 'description', 'logFlag', 'messageType', 'priority', 'scheduledSendTime', 'sendTime', 'sendTimeComplete', 'subject', 'tryTimes', 'attachment', 'characteristic', 'receiver', 'sender', 'state', '@baseType', '@schemaLocation', '@type']);
  for (const k of Object.keys(m)) assert.ok(allowed.has(k), `unexpected attribute ${k}`);

  // Internal notes are not communication: 404 for staff too, and never in a list.
  assert.equal((await call(`${MSG}/note-${internal.id}`, { user: 'u-sam' })).status, 404);
  const all = await call(`${MSG}?limit=1000`, { user: 'u-sam' });
  assert.ok(all.json.every((x: any) => x.messageType === 'caseReply'));
  assert.ok(!all.json.some((x: any) => x.id === `note-${internal.id}`));
  assert.equal(all.headers.get('x-total-count'), String(all.json.length));
});

test('TMF681: a requester sees only the replies on their own cases', async (t) => {
  const { p, call } = await start(t);
  const mine = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Mine', account: 'a-zorg', contact: 'c-eva', priority: '3' });
  const theirs = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Theirs', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  const a = await p.records.create(SYSTEM_SUBJECT, 'case_note', { case: mine.id, kind: 'comment', body: 'For Eva' });
  const b = await p.records.create(SYSTEM_SUBJECT, 'case_note', { case: theirs.id, kind: 'comment', body: 'For Pieter' });
  const list = await call(`${MSG}?limit=1000`, { user: 'u-eva' });
  assert.equal(list.status, 200);
  assert.ok(list.json.some((m: any) => m.id === `note-${a.id}`));
  assert.ok(!list.json.some((m: any) => m.id === `note-${b.id}`));
  assert.ok(list.json.every((m: any) => ['CS0000003', 'CS0000004', 'CS0000008', mine.number].includes(char(m, 'troubleTicketId'))));
  assert.equal((await call(`${MSG}/note-${b.id}`, { user: 'u-eva' })).status, 404);
  assert.equal((await call(`${MSG}/email-${b.id}`, { user: 'u-eva' })).status, 404, 'no email without the email module');
  assert.equal((await call(`${MSG}/unknown`, { user: 'u-eva' })).status, 404);
});

test('TMF681: filters, paging and fields', async (t) => {
  const { call } = await start(t);
  const all = await call(`${MSG}?limit=1000`, { user: 'u-sam' });
  const total = all.json.length;
  assert.ok(total >= 3);
  const page = await call(`${MSG}?offset=1&limit=2&fields=content`, { user: 'u-sam' });
  assert.deepEqual(page.json.map((m: any) => m.id), all.json.slice(1, 3).map((m: any) => m.id));
  assert.deepEqual(Object.keys(page.json[0]).sort(), ['@type', 'content', 'href', 'id']);
  assert.equal(page.headers.get('x-total-count'), String(total));
  assert.equal((await call(`${MSG}?messageType=email`, { user: 'u-sam' })).json.length, 0);
  assert.equal((await call(`${MSG}?messageType=caseReply&limit=1000`, { user: 'u-sam' })).json.length, total);
  assert.equal((await call(`${MSG}?state=failed`, { user: 'u-sam' })).json.length, 0);
  assert.equal((await call(`${MSG}?messageType=sms`, { user: 'u-sam' })).status, 400);
  assert.equal((await call(`${MSG}?state=sleeping`, { user: 'u-sam' })).status, 400);
  assert.equal((await call(MSG)).status, 401);
});

test('TMF683: each case is an inbound interaction through its channel, linked to the trouble ticket', async (t) => {
  const { p, call } = await start(t);
  const c = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Roster sync', description: 'Stops every hour', account: 'a-zorg', contact: 'c-eva', priority: '2', channel: 'phone' });
  const res = await call(`${PI}/${c.number}`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const i = res.json;
  assert.equal(i['@type'], 'PartyInteraction');
  assert.equal(i.href, `${PI}/${c.number}`);
  assert.equal(i.direction, 'inbound');
  assert.equal(i.reason, 'Roster sync');
  assert.equal(i.description, 'Stops every hour');
  assert.equal(i.status, 'opened');
  assert.equal(i.interactionDate.startDateTime, c.created_at);
  assert.equal(i.interactionDate.endDateTime, undefined);
  assert.equal(i.relatedChannel[0].channel.id, 'phone');
  assert.equal(i.relatedChannel[0]['@type'], 'RelatedChannel');
  assert.deepEqual(
    i.relatedParty.map((r: any) => [r.role, r.partyOrPartyRole.href]),
    [['customer', `${ORG}/a-zorg`], ['reporter', `${IND}/c-eva`]],
  );
  assert.equal(i.interactionItem[0].item.entity.href, `${TT}/${c.number}`);
  assert.equal(i.interactionItem[0].item.entity['@referredType'], 'TroubleTicket');
  const allowed = new Set(['id', 'href', 'relatedChannel', 'direction', 'reason', 'interactionDate', 'description', 'status', 'statusChangeDate', 'creationDate', 'lastUpdate', 'relatedParty', 'attachment', 'note', 'interactionItem', 'interactionRelationship', 'externalIdentifier', '@type', '@baseType', '@schemaLocation']);
  for (const k of Object.keys(i)) assert.ok(allowed.has(k), `unexpected attribute ${k}`);

  // Resolving completes the interaction and closes its period.
  await p.records.update(SYSTEM_SUBJECT, 'case', String(c.id), { status: 'resolved', resolution_notes: 'Restarted the sync.' });
  const done = (await call(`${PI}/${c.number}`, { user: 'u-sam' })).json;
  assert.equal(done.status, 'completed');
  assert.equal(typeof done.interactionDate.endDateTime, 'string');

  // Filters.
  const byChannel = await call(`${PI}?relatedChannel.channel.id=phone&limit=1000`, { user: 'u-sam' });
  assert.ok(byChannel.json.length >= 1 && byChannel.json.every((x: any) => x.relatedChannel[0].channel.id === 'phone'));
  const completed = await call(`${PI}?status=completed&limit=1000`, { user: 'u-sam' });
  assert.ok(completed.json.some((x: any) => x.id === c.number) && completed.json.every((x: any) => x.status === 'completed'));
  assert.equal((await call(`${PI}?direction=outbound`, { user: 'u-sam' })).json.length, 0);
  assert.equal((await call(`${PI}?status=asleep`, { user: 'u-sam' })).status, 400);
  assert.equal((await call(`${PI}?colour=red`, { user: 'u-sam' })).status, 400);
});

test('TMF683: interactions follow case access; read-only', async (t) => {
  const { p, call } = await start(t);
  const theirs = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Theirs', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '3' });
  const secret = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Secret', account: 'a-zorg', contact: 'c-eva', priority: '3', confidential: true });
  const list = await call(`${PI}?limit=1000`, { user: 'u-eva' });
  assert.ok(list.json.length > 0);
  assert.ok(list.json.every((i: any) => i.relatedParty[0].partyOrPartyRole.id === 'a-zorg'));
  assert.equal((await call(`${PI}/${theirs.number}`, { user: 'u-eva' })).status, 404);
  assert.equal((await call(`${PI}/${secret.number}`, { user: 'u-eva' })).status, 404);
  // An auditor may read only number, subject and status: nothing else appears.
  const audit = (await call(`${PI}/${theirs.number}`, { user: 'u-audit' })).json;
  assert.equal(audit.reason, 'Theirs');
  assert.equal(audit.relatedParty, undefined);
  assert.equal(audit.relatedChannel, undefined);
  assert.equal((await call(PI, { user: 'u-sam', method: 'POST', body: { reason: 'x' } })).status, 405);
});

test('TMF623: SLA policies with one rule per priority and deadline', async (t) => {
  const { call } = await start(t);
  const res = await call(`${SLA}/sla-brons`, { user: 'u-sam' });
  assert.equal(res.status, 200);
  const s = res.json;
  assert.equal(s['@type'], 'SLA');
  assert.equal(s.href, `${SLA}/sla-brons`);
  assert.equal(s.name, 'Bronze');
  assert.equal(s.state, 'active');
  const rule = s.rule.find((r: any) => r.id === 'p1-response');
  assert.deepEqual(
    { metric: rule.metric, unit: rule.unit, referenceValue: rule.referenceValue, operator: rule.operator },
    { metric: 'responseTime', unit: 'businessMinutes', referenceValue: '120', operator: '.le' },
  );
  assert.equal(s.rule.length, 8);
  const goud = (await call(`${SLA}/sla-goud`, { user: 'u-sam' })).json;
  assert.ok(goud.rule.every((r: any) => r.unit === 'minutes'), '24x7 policies count plain minutes');
  const list = await call(`${SLA}?fields=name`, { user: 'u-sam' });
  assert.ok(list.json.length >= 3);
  assert.equal((await call(`${SLA}/unknown`, { user: 'u-sam' })).status, 404);
  assert.equal((await call(SLA, { user: 'u-sam', method: 'POST', body: { name: 'x' } })).status, 405);
});

test('TMF623: open cases past a deadline are SLA violations, like the Prometheus metric', async (t) => {
  const { p, call, advance } = await start(t);
  // Clear the sample data so the counts below are exact.
  for (const row of await p.store.all('SELECT "id" FROM "case"')) await p.store.run('DELETE FROM "case_note" WHERE "case" = ?', [row.id]);
  await p.store.run('DELETE FROM "case"');
  const late = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Late', account: 'a-zorg', contact: 'c-eva', priority: '1' });
  const fine = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Fine', account: 'a-zorg', contact: 'c-eva', priority: '4' });
  const waiting = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Waiting', account: 'a-zorg', contact: 'c-eva', priority: '1' });
  // An agent asks the customer something: that is the first response, and it pauses the resolution SLA.
  const sam = (await p.subjectFor('u-sam'))!;
  await p.records.update(sam, 'case', String(waiting.id), { status: 'awaiting_customer' });
  assert.equal((await call(VIOL, { user: 'u-sam' })).json.length, 0, 'nothing late yet');

  // Zorggroep Oost has the 24x7 Gold policy: after 5 hours priority 1 (15 min / 4 h) is late on both deadlines,
  // priority 4 (4 h / 48 h) only on the first response.
  advance(5 * 60);
  const list = await call(VIOL, { user: 'u-sam' });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.map((v: any) => v.id), [`${late.number}-response`, `${fine.number}-response`, `${late.number}-resolution`]);
  assert.equal(list.headers.get('x-total-count'), '3');
  const v = (await call(`${VIOL}/${late.number}-response`, { user: 'u-sam' })).json;
  assert.equal(v['@type'], 'SLAViolation');
  assert.equal(v.href, `${VIOL}/${late.number}-response`);
  assert.equal(v.date, late.response_due);
  assert.equal(v.sla.href, `${SLA}/sla-goud`);
  assert.equal(v.violation.rule.id, 'p1-response');
  assert.equal(v.violation.operator, '.le');
  assert.ok(Number(v.violation.actualValue) > Number(v.violation.referenceValue));
  assert.match(v.violation.comment, new RegExp(`${TT}/${late.number}`));
  assert.deepEqual(v.relatedParty.map((r: any) => [r.role, r.href]), [['customer', `${ORG}/a-zorg`], ['reporter', `${IND}/c-eva`]]);

  // Paging runs over response and resolution violations as one list.
  const second = await call(`${VIOL}?offset=1&limit=2`, { user: 'u-sam' });
  assert.deepEqual(second.json.map((x: any) => x.id), [`${fine.number}-response`, `${late.number}-resolution`]);
  assert.equal(second.headers.get('x-total-count'), '3');
  assert.deepEqual((await call(`${VIOL}?offset=2&limit=5`, { user: 'u-sam' })).json.map((x: any) => x.id), [`${late.number}-resolution`]);

  // Filter on the SLA; unknown filters are refused.
  assert.equal((await call(`${VIOL}?sla.id=sla-goud`, { user: 'u-sam' })).json.length, 3);
  assert.equal((await call(`${VIOL}?sla.id=sla-brons`, { user: 'u-sam' })).json.length, 0);
  assert.equal((await call(`${VIOL}?colour=red`, { user: 'u-sam' })).status, 400);

  // A first response ends the response violation; a deadline that has not passed is 404.
  await p.records.update(sam, 'case', String(late.id), { status: 'in_progress' });
  assert.equal((await call(`${VIOL}/${late.number}-response`, { user: 'u-sam' })).status, 404);
  assert.equal((await call(`${VIOL}/${fine.number}-resolution`, { user: 'u-sam' })).status, 404);
  assert.equal((await call(`${VIOL}/${waiting.number}-resolution`, { user: 'u-sam' })).status, 404, 'waiting for the customer pauses the SLA');
  assert.equal((await call(`${VIOL}/nonsense`, { user: 'u-sam' })).status, 404);
});

test('TMF623: violations follow case access; requesters do not see internal SLA policies on them', async (t) => {
  const { p, call, advance } = await start(t);
  const theirs = await p.records.create(SYSTEM_SUBJECT, 'case', { subject: 'Theirs', account: 'a-bouw-zwolle', contact: 'c-pieter', priority: '1' });
  advance(3 * 24 * 60);
  const staff = await call(`${VIOL}?limit=1000`, { user: 'u-sam' });
  assert.ok(staff.json.some((v: any) => v.id === `${theirs.number}-response`));
  const eva = await call(`${VIOL}?limit=1000`, { user: 'u-eva' });
  assert.ok(eva.json.length > 0);
  assert.ok(eva.json.every((v: any) => v.relatedParty[0].id === 'a-zorg'));
  assert.ok(eva.json.every((v: any) => v.sla === undefined), 'the SLA policy of a case is internal');
  assert.equal((await call(`${VIOL}/${theirs.number}-response`, { user: 'u-eva' })).status, 404);
});
