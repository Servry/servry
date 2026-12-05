// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../web');

async function start(t: { after: (fn: () => void) => void }, dev = true) {
  const p = await createPlatform(await testDb());
  await p.seed();
  const server = createServer(p, { dev, webRoot });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const call = async (path: string, opts: { user?: string; token?: string; method?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.user) headers['x-servry-user'] = opts.user;
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { p, base, port, call };
}

/** Ruw verzoek zonder normalisatie van het pad door fetch. */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

test('Zonder inlog geen toegang; health is open', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('/api/health')).status, 200);
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/t/case')).status, 401);
  assert.equal((await call('/api/me', { user: 'bestaat-niet' })).status, 401);
  assert.equal((await call('/api/me', { user: 'system' })).status, 401, 'de systeemgebruiker kan niet inloggen');
});

test('De gebruikerswisselaar werkt alleen in ontwikkelmodus', async (t) => {
  const { call } = await start(t, false);
  assert.equal((await call('/api/me', { user: 'u-anne' })).status, 401);
  assert.equal((await call('/api/dev/users')).status, 404);
});

test('API-tokens: uitgeven door beheerder, inloggen met Bearer', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('/api/users/u-pieter/token', { method: 'POST', user: 'u-fatima' })).status, 403);
  const issued = await call('/api/users/u-pieter/token', { method: 'POST', user: 'u-anne' });
  assert.equal(issued.status, 200);
  const me = await call('/api/me', { token: issued.json.token });
  assert.equal(me.json.subject.id, 'u-pieter');
  assert.deepEqual((await call('/api/t/case', { token: issued.json.token })).json.rows.map((r: any) => r.number).sort(), ['CS0000001', 'CS0000007']);
  assert.equal((await call('/api/me', { token: 'servry_onzin' })).status, 401);
});

test('Metadata laat alleen zien wat de gebruiker mag', async (t) => {
  const { call } = await start(t);
  const pieter = (await call('/api/meta', { user: 'u-pieter' })).json;
  assert.ok(pieter.tables.case);
  assert.ok(!pieter.tables.crm_connector);
  assert.ok(!pieter.tables.group);
  assert.ok(!pieter.tables.case.readable.includes('assignment_group'));
  assert.ok(pieter.tables.case.canCreate);
  const anne = (await call('/api/meta', { user: 'u-anne' })).json;
  assert.ok(anne.tables.crm_connector);
  assert.ok(anne.modules.some((m: any) => m.name === 'case-management'));
});

test('Uitleg van rechten: eigen records, waarden afgeschermd, anderen alleen voor beheerders', async (t) => {
  const { call } = await start(t);
  const e = await call('/api/access/explain?table=case&id=case-1&action=read', { user: 'u-pieter' });
  assert.equal(e.status, 200);
  assert.equal(e.json.allowed, true);
  assert.ok(e.json.policies.every((p: any) => p.roleMatch), 'klant ziet alleen regels die voor hem gelden');
  assert.match(JSON.stringify(e.json), /confidential \(•••\)/);
  assert.equal((await call('/api/access/explain?table=case&id=case-3&action=read', { user: 'u-pieter' })).status, 404);
  assert.equal((await call('/api/access/explain?table=case&id=case-1&action=read&user=u-eva', { user: 'u-pieter' })).status, 403);
  const forEva = await call('/api/access/explain?table=case&id=case-1&action=read&user=u-eva', { user: 'u-anne' });
  assert.equal(forEva.json.allowed, false);
  assert.match(forEva.json.reason, /standaard weigeren/);
});

test('Foutafhandeling: onbekende tabel, verkeerde methode, ongeldige JSON, validatie', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('/api/t/bestaat_niet', { user: 'u-anne' })).status, 404);
  assert.equal((await call('/api/t/case', { user: 'u-anne', method: 'PUT', body: {} })).status, 405);
  assert.equal((await call('/api/t/case', { user: 'u-anne', method: 'POST', body: '{kapot' })).status, 400);
  const invalid = await call('/api/t/case', { user: 'u-fatima', method: 'POST', body: { subject: '' , account: 'a-zorg' } });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.json.details.fields.subject);
  const created = await call('/api/t/case', { user: 'u-fatima', method: 'POST', body: { subject: 'Via de API', account: 'a-zorg', contact: 'c-eva' } });
  assert.equal(created.status, 201);
  assert.equal(created.json._refs.account, 'Zorggroep Oost');
});

test('Statische bestanden: UI met beveiligingsheaders, geen path traversal', async (t) => {
  const { call, port } = await start(t);
  const index = await call('/');
  assert.equal(index.status, 200);
  assert.match(index.text, /<title>Servry<\/title>/);
  assert.match(index.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  assert.match((await call('/cases/123')).text, /<title>Servry<\/title>/, 'SPA-fallback');
  for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/../../package.json', '/..%5c..%5cpackage.json']) {
    const res = await rawGet(port, path);
    assert.ok(!res.body.includes('"workspaces"'), `${path} mag de root package.json niet tonen`);
  }
});

test('Klantzaak van melding tot opvolging: status en reactie zichtbaar, werknotitie intern', async (t) => {
  const { call } = await start(t);
  const subject = 'Glasvezelverbinding valt weg';
  const reaction = 'De verbinding is hersteld. Kun je bevestigen dat alles weer werkt?';
  const workNote = 'Interne controle afgerond. Houd de lijn vandaag in de gaten.';
  const created = await call('/api/t/case', {
    user: 'u-linda',
    method: 'POST',
    body: { subject, account: 'a-bouw', priority: '2', category: 'incident' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'new');
  assert.equal(created.json.created_by, 'u-linda');
  const id = created.json.id as string;
  const detail = `/api/t/case/${encodeURIComponent(id)}`;

  const queued = await call('/api/t/case?limit=100', { user: 'u-fatima' });
  assert.equal(queued.status, 200);
  assert.ok(queued.json.rows.some((row: { id: string }) => row.id === id));
  const updated = await call(detail, {
    user: 'u-fatima', method: 'PATCH', body: { status: 'in_progress' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.status, 'in_progress');

  for (const [kind, body] of [['comment', reaction], ['work_note', workNote]]) {
    const posted = await call('/api/t/case_note', {
      user: 'u-fatima', method: 'POST', body: { case: id, body, kind },
    });
    assert.equal(posted.status, 201);
  }

  const notesPath = `/api/t/case_note?${new URLSearchParams({ filter: JSON.stringify({ case: id }) })}`;
  const staffNotes = await call(notesPath, { user: 'u-fatima' });
  assert.equal(staffNotes.status, 200);
  assert.deepEqual(new Set(staffNotes.json.rows.map((row: { body: string }) => row.body)), new Set([reaction, workNote]));
  const customerNotes = await call(notesPath, { user: 'u-linda' });
  assert.equal(customerNotes.status, 200);
  assert.deepEqual(customerNotes.json.rows.map((row: { body: string }) => row.body), [reaction]);

  const customer = await call(detail, { user: 'u-linda' });
  assert.equal(customer.status, 200);
  assert.equal(customer.json.status, 'in_progress');
  const timeline = await call(`${detail}/timeline`, { user: 'u-linda' });
  assert.equal(timeline.status, 200);
  assert.match(timeline.text, /"status":\{"from":"new","to":"in_progress"\}/);
  assert.ok(!timeline.text.includes(workNote));
  assert.equal((await call(detail, { user: 'u-eva' })).status, 404);
});
