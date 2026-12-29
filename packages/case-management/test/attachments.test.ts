// SPDX-License-Identifier: AGPL-3.0-or-later
// Attachments on cases (T22): access follows the case, downloads are safe, and the size limit holds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DiskStore, Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import { caseManagementModule } from '../src/index.ts';
import { customerDataModule } from '@servry/customer-data';
import { testDb } from '../../core/test/helpers/db.ts';

async function setup(t: { after: (fn: () => void) => void }, opts: { attachments?: boolean } = {}) {
  const p = await Platform.create({ ...(await testDb()), modules: [coreModule, customerDataModule, caseManagementModule], events: { enabled: true } });
  await p.seed();
  const dir = mkdtempSync(join(tmpdir(), 'servry-attachments-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer(p, { dev: true, attachments: opts.attachments === false ? null : { store: new DiskStore(dir), maxBytes: 1024 } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const upload = async (user: string, path: string, name: string | null, body: Buffer | string, type = 'text/plain') => {
    const res = await fetch(`${base}${path}${name === null ? '' : `?name=${encodeURIComponent(name)}`}`, {
      method: 'POST',
      headers: { 'x-servry-user': user, 'content-type': type },
      body,
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const get = (user: string, path: string) => fetch(`${base}${path}`, { headers: { 'x-servry-user': user } });
  const files = () => (readdirSync(join(dir, 'att'), { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name));
  return { p, base, upload, get, files, dir };
}

test('an agent adds a file to a case; readers of the case list and download it, with safe headers', async (t) => {
  const { p, upload, get, files } = await setup(t);
  const up = await upload('u-fatima', '/api/t/case/case-1/attachments', 'screenshot error.html', '<script>alert(1)</script>', 'text/html');
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.file_name, 'screenshot error.html');
  assert.equal(up.json.size, 25);
  assert.equal(up.json.created_by, 'u-fatima');
  assert.match(up.json.sha256, /^[0-9a-f]{64}$/);
  assert.equal(up.json.storage_key, undefined, 'the storage key is never shown');
  assert.equal(files().length, 1);

  // The requester of the case (Pieter) and their customer administrator (Linda) may read the case, so the file too.
  for (const user of ['u-fatima', 'u-pieter', 'u-linda']) {
    const list = (await (await get(user, '/api/t/case/case-1/attachments')).json()) as any;
    assert.deepEqual(list.items.map((i: any) => i.id), [up.json.id], user);
    const dl = await get(user, up.json.url);
    assert.equal(dl.status, 200, user);
    assert.equal(await dl.text(), '<script>alert(1)</script>');
    assert.equal(dl.headers.get('content-disposition'), `attachment; filename="screenshot error.html"; filename*=UTF-8''screenshot%20error.html`);
    assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dl.headers.get('content-security-policy') ?? '', /sandbox/);
  }

  // The case timeline records it; the attachment emits a CloudEvent like any record.
  const tl = await p.records.timeline(SYSTEM_SUBJECT, 'case', 'case-1');
  const added = tl.find((e) => e.kind === 'attachment_added')!;
  assert.equal(added.actor, 'u-fatima');
  assert.equal(added.data.file_name, 'screenshot error.html');
  const events = await p.store.all(`SELECT "type" FROM "_outbox"`);
  assert.ok(events.some((e) => String(e.type).endsWith('attachment.created')));
});

test('no access to an attachment without read permission on the parent record', async (t) => {
  const { p, base, upload, get, files } = await setup(t);
  const up = await upload('u-fatima', '/api/t/case/case-1/attachments', 'contract.pdf', 'pdf-bytes', 'application/pdf');
  const id = up.json.id;
  // Eva is a customer of another account: the case, its list and its file are "not found" for her.
  assert.equal((await get('u-eva', '/api/t/case/case-1/attachments')).status, 404);
  assert.equal((await get('u-eva', `/api/attachments/${id}`)).status, 404);
  assert.equal((await get('u-eva', `/api/attachments/${id}/content`)).status, 404);
  assert.equal((await fetch(`${base}/api/attachments/${id}`, { method: 'DELETE', headers: { 'x-servry-user': 'u-eva' } })).status, 404);
  assert.equal((await upload('u-eva', '/api/t/case/case-1/attachments', 'x.txt', 'x')).status, 404);
  // The attachment table itself is not open to users: only through the parent.
  assert.equal((await get('u-eva', `/api/t/attachment/${id}`)).status, 404);
  assert.equal((await get('u-fatima', `/api/t/attachment/${id}`)).status, 404);
  assert.equal(((await (await get('u-fatima', '/api/t/attachment')).json()) as any).total ?? 0, 0);

  // When the case becomes confidential, a customer loses access to its files as well.
  await p.records.update(SYSTEM_SUBJECT, 'case', 'case-1', { confidential: true });
  assert.equal((await get('u-pieter', `/api/attachments/${id}/content`)).status, 404);
  assert.equal(files().length, 1);
  // Unauthenticated: 401.
  assert.equal((await fetch(`${base}/api/attachments/${id}/content`)).status, 401);
});

test('writing follows update permission on the parent; removing deletes the file', async (t) => {
  const { base, upload, get, files, p } = await setup(t);
  // Linda may read case-1 (customer administrator) but not change it.
  const denied = await upload('u-linda', '/api/t/case/case-1/attachments', 'x.txt', 'x');
  assert.equal(denied.status, 403);
  // Pieter is the requester and may update his own case, so he may attach a file.
  const own = await upload('u-pieter', '/api/t/case/case-1/attachments', 'logfile.txt', 'lines');
  assert.equal(own.status, 201);
  const del = (user: string, id: string) => fetch(`${base}/api/attachments/${id}`, { method: 'DELETE', headers: { 'x-servry-user': user } });
  assert.equal((await del('u-linda', own.json.id)).status, 403);
  assert.equal(files().length, 1);
  assert.equal((await del('u-fatima', own.json.id)).status, 204);
  assert.equal(files().length, 0);
  assert.equal((await get('u-fatima', `/api/attachments/${own.json.id}`)).status, 404);
  const tl = await p.records.timeline(SYSTEM_SUBJECT, 'case', 'case-1');
  assert.ok(tl.some((e) => e.kind === 'attachment_removed' && e.actor === 'u-fatima'));
  // Unknown tables and the attachment table itself are not parents.
  assert.equal((await upload('u-anne', '/api/t/nope/1/attachments', 'x.txt', 'x')).status, 404);
  assert.equal((await upload('u-anne', `/api/t/attachment/${own.json.id}/attachments`, 'x.txt', 'x')).status, 404);
});

test('the size limit, input checks and a server without storage', async (t) => {
  const { upload, files } = await setup(t);
  assert.equal((await upload('u-fatima', '/api/t/case/case-1/attachments', 'big.bin', Buffer.alloc(1025), 'application/octet-stream')).status, 413);
  assert.equal((await upload('u-fatima', '/api/t/case/case-1/attachments', null, 'x')).status, 400, 'a name is required');
  assert.equal((await upload('u-fatima', '/api/t/case/case-1/attachments', 'empty.txt', '')).status, 400);
  const odd = await upload('u-fatima', '/api/t/case/case-1/attachments', '../../etc/passwd', 'x', 'nonsense');
  assert.equal(odd.status, 201);
  assert.equal(odd.json.file_name, 'passwd');
  assert.equal(odd.json.content_type, 'application/octet-stream');
  assert.equal(files().length, 1);

  const off = await setup(t, { attachments: false });
  assert.equal((await off.upload('u-fatima', '/api/t/case/case-1/attachments', 'x.txt', 'x')).status, 503);
  // Listing still works (it needs no storage).
  assert.equal((await off.get('u-fatima', '/api/t/case/case-1/attachments')).status, 200);
});
