// SPDX-License-Identifier: AGPL-3.0-or-later
// ETag and If-Match on records (#114): a save based on an outdated version is refused instead of overwriting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, PreconditionFailedError, type Platform } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb, testDbKind } from '../../../packages/core/test/helpers/db.ts';

async function start(t: { after: (fn: () => void) => void }) {
  const p = await createPlatform(await testDb());
  t.after(() => p.close());
  await p.seed();
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (method: string, path: string, user: string, body?: unknown, ifMatch?: string) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'x-servry-user': user, 'content-type': 'application/json', ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, etag: res.headers.get('etag'), json: (await res.json()) as any };
  };
}

test('PATCH with If-Match saves only on the version that was read; without it nothing changes for integrations', async (t) => {
  const call = await start(t);
  const path = '/api/t/case/case-3';
  const read = await call('GET', path, 'u-sam');
  assert.match(read.etag ?? '', /^"[\w-]{27}"$/);
  assert.equal((await call('GET', path, 'u-sam')).etag, read.etag, 'stable while nothing changes');

  const saved = await call('PATCH', path, 'u-sam', { subject: 'First' }, read.etag!);
  assert.equal(saved.status, 200);
  assert.notEqual(saved.etag, read.etag);
  assert.equal((await call('GET', path, 'u-sam')).etag, saved.etag, 'the answer to PATCH has the new version');

  const stale = await call('PATCH', path, 'u-sam', { subject: 'Second' }, read.etag!);
  assert.equal(stale.status, 412);
  assert.equal((await call('GET', path, 'u-sam')).json.subject, 'First');

  // Every form of the header: a list, a weak tag from a compressing proxy, any version, and a malformed one.
  assert.equal((await call('PATCH', path, 'u-sam', { subject: 'Third' }, `"x", W/${saved.etag}`)).status, 200);
  assert.equal((await call('PATCH', path, 'u-sam', { subject: 'Fourth' }, '*')).status, 200);
  assert.equal((await call('PATCH', path, 'u-sam', { subject: 'Fifth' }, 'abc')).status, 400);
  assert.equal((await call('PATCH', path, 'u-sam', { subject: 'Sixth' })).status, 200);

  const created = await call('POST', '/api/t/case', 'u-sam', { subject: 'New', account: 'a-zorg', contact: 'c-eva' });
  assert.equal(created.status, 201);
  assert.equal((await call('GET', `/api/t/case/${created.json.id}`, 'u-sam')).etag, created.etag);
});

test('the version covers what the user may read: a hidden change neither shows nor blocks, and permissions come first', async (t) => {
  const call = await start(t);
  const path = '/api/t/case/case-3';
  // case-3 belongs to a group Fatima is not in: 403, not 412.
  assert.equal((await call('PATCH', path, 'u-fatima', { subject: 'X' }, '"outdated"')).status, 403);

  const customer = await call('GET', path, 'u-eva');
  assert.equal(customer.status, 200);
  assert.ok(!('assignment_group' in customer.json), 'the test needs a field the customer cannot read');
  const staff = await call('GET', path, 'u-sam');
  assert.equal((await call('PATCH', path, 'u-sam', { assignment_group: null }, staff.etag!)).status, 200);
  assert.equal((await call('GET', path, 'u-eva')).etag, customer.etag);
  assert.notEqual((await call('GET', path, 'u-sam')).etag, staff.etag);
});

test('two processes that save the same version at the same time: one wins, the other is refused', async (t) => {
  let target = await testDb();
  if (testDbKind() === 'sqlite') {
    const dir = mkdtempSync(join(tmpdir(), 'servry-etag-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    target = { db: join(dir, 'servry.db'), dbOptions: {} };
  }
  const a = await createPlatform(target);
  await a.seed();
  // SQLite waits for a lock inside the process, so there the two saves share one platform.
  const b = testDbKind() === 'sqlite' ? a : await createPlatform(target);
  t.after(async () => {
    await a.close();
    if (b !== a) await b.close();
  });
  const save = async (p: Platform, subject: string, version: string) =>
    p.records.update((await p.subjectFor('u-sam'))!, 'case', 'case-3', { subject }, { ifVersion: [version] });
  for (let i = 0; i < 10; i++) {
    const s = (await a.subjectFor('u-sam'))!;
    const version = a.records.version('case', await a.records.get(s, 'case', 'case-3'));
    const results = await Promise.allSettled([save(a, `a${i}`, version), save(b, `b${i}`, version)]);
    const refused = results.filter((r) => r.status === 'rejected');
    assert.equal(refused.length, 1, `round ${i}`);
    assert.ok((refused[0] as PromiseRejectedResult).reason instanceof PreconditionFailedError, String((refused[0] as PromiseRejectedResult).reason));
  }
});
