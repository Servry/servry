// SPDX-License-Identifier: AGPL-3.0-or-later
// Alarm to case (T23): real webhook messages from Alertmanager and Zabbix, deduplication, recovery and tokens.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { alertsModule, parseAlertmanager, parseZabbix, priorityFor } from '../src/index.ts';
import { testDb } from '../../core/test/helpers/db.ts';

const sample = (name: string): unknown => JSON.parse(readFileSync(new URL(`./samples/${name}.json`, import.meta.url), 'utf8'));

async function setup(t: { after: (fn: () => void) => void }) {
  let now = new Date('2026-12-06T10:00:00Z');
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule, alertsModule], clock: () => now, events: { enabled: true } });
  await p.seed();
  const S = SYSTEM_SUBJECT;
  await p.records.update(S, 'account', 'a-zorg', { external_id: 'crm-zorg-oost' });
  await p.records.create(S, 'alert_source', {
    id: 'am',
    name: 'Prometheus',
    kind: 'alertmanager',
    account: 'a-gemeente',
    account_label: 'customer',
    assignment_group: 'g-support',
    resolve_on_recovery: true,
  });
  await p.records.create(S, 'alert_source', {
    id: 'zbx',
    name: 'Zabbix',
    kind: 'zabbix',
    account: 'a-gemeente',
    account_label: 'customer',
    priority_map: { high: '1' },
  });
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const issue = async (id: string) => {
    const res = await fetch(`${base}/api/alert-sources/${id}/token`, { method: 'POST', headers: { 'x-servry-user': 'u-anne' } });
    assert.equal(res.status, 200);
    return ((await res.json()) as any).token as string;
  };
  const tokens = { am: await issue('am'), zbx: await issue('zbx') };
  const post = async (kind: string, token: string | null, body: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}/api/alerts/${kind}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const notes = async (caseId: string) => (await p.records.find('case_note', { case: caseId })).map((n) => String(n.body));
  return { p, base, tokens, post, notes, tick: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)) };
}

test('an Alertmanager message opens one case per alert, deduplicates repeats and resolves on recovery', async (t) => {
  const { p, tokens, post, notes, tick } = await setup(t);
  const first = await post('alertmanager', tokens.am, sample('alertmanager-firing'));
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.deepEqual(first.json.results.map((r: any) => r.action), ['created', 'created']);
  const [web, db] = first.json.results.map((r: any) => r.case);

  const webCase = (await p.records.load('case', web))!;
  assert.equal(webCase.subject, 'High CPU load on web-01.example.test:9100');
  assert.equal(webCase.account, 'a-bouw-zwolle', 'account from the customer label');
  assert.equal(webCase.priority, '1', 'critical → 1');
  assert.equal(webCase.category, 'incident');
  assert.equal(webCase.assignment_group, 'g-support');
  assert.match(String(webCase.description), /CPU load is above 95%/);
  assert.match(String(webCase.description), /Source: http:\/\/prometheus\.example\.test:9090\/graph/);
  const dbCase = (await p.records.load('case', db))!;
  assert.equal(dbCase.account, 'a-gemeente', 'no label: the source account');
  assert.equal(dbCase.priority, '3', 'warning → 3');
  assert.doesNotMatch(String(dbCase.description), /javascript:/, 'only http(s) links are kept');

  // The timeline shows the system made the change via Alertmanager; a CloudEvent went to the outbox.
  const created = (await p.records.timeline(SYSTEM_SUBJECT, 'case', web))[0];
  assert.equal(created.kind, 'created');
  assert.equal(created.data.via, 'alertmanager');
  const outbox = await p.store.all(`SELECT "type" FROM "_outbox"`);
  assert.ok(outbox.some((e) => String(e.type).endsWith('case.created')), JSON.stringify(outbox.map((e) => e.type)));

  // Alertmanager repeats a firing group (repeat_interval): no new case and no new note.
  tick(240);
  const repeat = await post('alertmanager', tokens.am, sample('alertmanager-firing'));
  assert.deepEqual(repeat.json.results.map((r: any) => [r.action, r.case]), [['unchanged', web], ['unchanged', db]]);
  assert.equal((await p.store.all(`SELECT "id" FROM "case" WHERE "id" IN (?, ?)`, [web, db])).length, 2);
  assert.deepEqual(await notes(web), []);

  // Recovery: a note, and this source resolves the case.
  tick(5);
  const resolved = await post('alertmanager', tokens.am, sample('alertmanager-resolved'));
  assert.deepEqual(resolved.json.results, [{ fingerprint: '6f0d3b4f2c1a9e87', action: 'resolved', case: web }]);
  const after = (await p.records.load('case', web))!;
  assert.equal(after.status, 'resolved');
  assert.match(String(after.resolution_notes), /recovered/);
  assert.deepEqual(await notes(web), ['Alert resolved: High CPU load on web-01.example.test:9100']);

  // The same problem again later: the old case is resolved, so a new case opens.
  tick(60);
  const again = sample('alertmanager-firing') as any;
  again.alerts = [{ ...again.alerts[0], startsAt: '2026-12-06T15:10:00.000Z' }];
  const reopened = await post('alertmanager', tokens.am, again);
  assert.equal(reopened.json.results[0].action, 'created');
  assert.notEqual(reopened.json.results[0].case, web);
});

test('a problem that comes back while its case is open gets a note', async (t) => {
  const { p, tokens, post, notes } = await setup(t);
  await p.records.update(SYSTEM_SUBJECT, 'alert_source', 'am', { resolve_on_recovery: false });
  const first = await post('alertmanager', tokens.am, sample('alertmanager-firing'));
  const web = first.json.results[0].case;
  const resolved = await post('alertmanager', tokens.am, sample('alertmanager-resolved'));
  assert.equal(resolved.json.results[0].action, 'noted');
  assert.equal((await p.records.load('case', web))!.status, 'new', 'without resolve_on_recovery the case stays open');
  const back = await post('alertmanager', tokens.am, sample('alertmanager-firing'));
  assert.deepEqual(back.json.results.map((r: any) => r.action), ['noted', 'unchanged']);
  assert.equal(back.json.results[0].case, web);
  // Notes made within the same clock tick have no defined order, so look them up by content.
  const n = await notes(web);
  assert.equal(n.length, 2);
  assert.ok(n.some((x) => /^Alert resolved: High CPU load/.test(x)));
  assert.ok(n.some((x) => /^Alert fired again: High CPU load/.test(x)));
  // A resolved message for an alert Servry never saw changes nothing.
  const unknown = sample('alertmanager-resolved') as any;
  unknown.alerts[0].fingerprint = 'ffffffffffffffff';
  assert.deepEqual((await post('alertmanager', tokens.am, unknown)).json.results, [{ fingerprint: 'ffffffffffffffff', action: 'ignored', case: null }]);
});

test('Zabbix problem, update and recovery messages follow one case', async (t) => {
  const { p, tokens, post, notes } = await setup(t);
  const problem = await post('zabbix', tokens.zbx, sample('zabbix-problem'));
  assert.equal(problem.status, 200, JSON.stringify(problem.json));
  const [r] = problem.json.results;
  assert.equal(r.action, 'created');
  assert.equal(r.fingerprint, 'event-48213');
  const c = (await p.records.load('case', r.case))!;
  assert.equal(c.subject, 'Interface eth0: Link down on switch-07.example.test');
  assert.equal(c.account, 'a-zorg', 'account from the customer tag, by external id');
  assert.equal(c.priority, '1', 'the source maps high → 1');
  assert.match(String(c.description), /Labels: component=network, customer=crm-zorg-oost, host=switch-07\.example\.test/);

  // The same problem message again (an escalation step): nothing new.
  assert.equal((await post('zabbix', tokens.zbx, sample('zabbix-problem'))).json.results[0].action, 'unchanged');
  const update = await post('zabbix', tokens.zbx, sample('zabbix-update'));
  assert.equal(update.json.results[0].action, 'noted');
  const recovery = await post('zabbix', tokens.zbx, sample('zabbix-recovery'));
  assert.deepEqual(recovery.json.results[0], { fingerprint: 'event-48213', action: 'noted', case: r.case });
  assert.equal((await p.records.load('case', r.case))!.status, 'new', 'this source does not resolve cases');
  const n = await notes(r.case);
  assert.equal(n.length, 2);
  assert.ok(n.some((x) => /^Update from zabbix: .*Technician is on the way/s.test(x)));
  assert.ok(n.some((x) => /^Alert resolved/.test(x)));
  const timeline = await p.records.timeline(SYSTEM_SUBJECT, 'case', r.case);
  assert.equal(timeline[0].data.via, 'zabbix');
});

test('tokens: missing, wrong, of the other kind, or of a source that is off', async (t) => {
  const { p, base, tokens, post } = await setup(t);
  const body = sample('alertmanager-firing');
  assert.equal((await post('alertmanager', null, body)).status, 401);
  assert.equal((await post('alertmanager', 'servry_alert_wrong', body)).status, 401);
  assert.equal((await post('alertmanager', tokens.zbx, body)).status, 401, 'a Zabbix token does not work for Alertmanager');
  assert.equal((await post('zabbix', tokens.am, sample('zabbix-problem'))).status, 401);
  // A user's API token is not an alert source token.
  const userToken = await p.issueToken('u-anne');
  assert.equal((await post('alertmanager', userToken, body)).status, 401);
  // A new token replaces the old one.
  const res = await fetch(`${base}/api/alert-sources/am/token`, { method: 'POST', headers: { 'x-servry-user': 'u-anne' } });
  const fresh = ((await res.json()) as any).token;
  assert.equal((await post('alertmanager', tokens.am, body)).status, 401);
  await p.records.update(SYSTEM_SUBJECT, 'alert_source', 'am', { active: false });
  assert.equal((await post('alertmanager', fresh, body)).status, 403);
  // Only administrators issue tokens.
  const agent = await fetch(`${base}/api/alert-sources/am/token`, { method: 'POST', headers: { 'x-servry-user': 'u-fatima' } });
  assert.equal(agent.status, 403);
  assert.equal((await p.store.all(`SELECT "id" FROM "alert_link"`)).length, 0, 'no alert was processed');
});

test('invalid messages are refused, and the link table follows the case permissions', async (t) => {
  const { p, tokens, post } = await setup(t);
  for (const bad of [{}, { version: '3', alerts: [] }, { version: '4', alerts: [{ status: 'firing', labels: {} }] }, { version: '4', alerts: [{ fingerprint: 'x', status: 'pending' }] }]) {
    assert.equal((await post('alertmanager', tokens.am, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await post('alertmanager', tokens.am, { version: '4', alerts: Array.from({ length: 501 }, () => ({})) })).status, 400);
  for (const bad of [{}, { event_id: 'x', event_value: '1' }, { event_id: '1', event_value: '2' }, { event_id: '1', event_value: '1', event_tags: '{not json' }]) {
    assert.equal((await post('zabbix', tokens.zbx, bad)).status, 400, JSON.stringify(bad));
  }
  const created = await post('alertmanager', tokens.am, sample('alertmanager-firing'));
  const caseId = created.json.results[0].case;
  const agent = (await p.subjectFor('u-fatima'))!;
  assert.equal((await p.records.list(agent, 'alert_link', {})).total, 2);
  const customer = (await p.subjectFor('u-linda'))!;
  assert.equal((await p.records.list(customer, 'alert_link', {})).total, 0, 'requesters do not see alert links');
  assert.equal((await p.records.list(customer, 'alert_source', {})).total, 0);
  assert.equal((await p.records.list(agent, 'alert_source', {})).total, 0, 'only administrators see sources');
  assert.ok(caseId);
});

test('parsing and priorities', () => {
  const alerts = parseAlertmanager(sample('alertmanager-firing'));
  assert.equal(alerts[0].startsAt, '2026-12-06T09:58:30.123Z');
  assert.equal(alerts[0].labels.job, 'node', 'common labels are included');
  assert.equal(alerts[1].link, null);
  const [z] = parseZabbix(sample('zabbix-recovery'));
  assert.equal(z.status, 'resolved');
  assert.equal(z.severity, 'high');
  assert.equal(parseZabbix(sample('zabbix-update'))[0].update, true);
  assert.equal(priorityFor({ priority_map: {} }, 'disaster'), '1');
  assert.equal(priorityFor({ priority_map: { warning: '2' } }, 'warning'), '2');
  assert.equal(priorityFor({ priority_map: { warning: '9' } }, 'warning'), '3', 'an invalid mapping falls back');
  assert.equal(priorityFor({ priority_map: {}, default_priority: '4' }, 'unheard-of'), '4');
});
