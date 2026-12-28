// SPDX-License-Identifier: AGPL-3.0-or-later
// The restore exercise in docs/operations.md: a database backup and a copy of the files, restored into a fresh
// environment, give back the same file, for the same people. For files on disk and in S3-compatible storage.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { attachmentsFromEnv, createServer } from '@servry/core';
import { createPlatform } from '../src/app.ts';

type Env = Record<string, string>;
const FILE = Buffer.from('%PDF-1.7 a fictional quote \u0000\u00ff', 'latin1');
const DIGEST = createHash('sha256').update(FILE).digest('hex');

const listen = async (server: Server) => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

async function start(db: string, env: Env) {
  const platform = await createPlatform({ db });
  if (await platform.isEmpty()) await platform.seed();
  const server = createServer(platform, { dev: true, attachments: attachmentsFromEnv(env) });
  const base = await listen(server);
  const request = (user: string, path: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, headers: { 'x-servry-user': user, ...(init.headers as Record<string, string>) } });
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await platform.close();
  };
  return { request, stop };
}

/** Attach a file, back up, restore into a fresh environment with `restoreFiles`, and check who can download what. */
async function exercise(dir: string, original: Env, restoreFiles: () => Env | Promise<Env>) {
  const db = join(dir, 'servry.db');
  const before = await start(db, original);
  const up = await before.request('u-fatima', '/api/t/case/case-1/attachments?name=quote.pdf', {
    method: 'POST',
    headers: { 'content-type': 'application/pdf' },
    body: FILE,
  });
  assert.equal(up.status, 201);
  const file = (await up.json()) as { url: string; sha256: string };
  assert.equal(file.sha256, DIGEST);
  // First the database, then the files: a file added in between is only an unused copy, never a missing one.
  const source = new DatabaseSync(db);
  source.exec(`VACUUM INTO '${join(dir, 'copy.db')}'`);
  source.close();
  const env = await restoreFiles();
  await before.stop();

  mkdirSync(join(dir, 'fresh'));
  copyFileSync(join(dir, 'copy.db'), join(dir, 'fresh', 'servry.db'));
  const after = await start(join(dir, 'fresh', 'servry.db'), env);
  try {
    for (const user of ['u-fatima', 'u-pieter']) {
      const res = await after.request(user, file.url);
      assert.equal(res.status, 200, user);
      assert.equal(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'), DIGEST, user);
    }
    // Eva works for another customer and may not read the case, so not the file either.
    assert.equal((await after.request('u-eva', '/api/t/case/case-1')).status, 404);
    assert.equal((await after.request('u-eva', file.url)).status, 404);
  } finally {
    await after.stop();
  }
  return { file };
}

const scratch = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-restore-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('restore exercise: a case attachment on disk', async (t) => {
  const dir = scratch(t);
  await exercise(dir, { SERVRY_ATTACHMENTS_DIR: join(dir, 'files') }, () => {
    cpSync(join(dir, 'files'), join(dir, 'restored-files'), { recursive: true });
    rmSync(join(dir, 'files'), { recursive: true });
    return { SERVRY_ATTACHMENTS_DIR: join(dir, 'restored-files') };
  });
});

test('restore exercise: a case attachment in S3-compatible storage', async (t) => {
  const dir = scratch(t);
  const bucket = async (objects: Map<string, Buffer>) => {
    const server = createHttpServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      if (req.method === 'PUT') objects.set(req.url!, Buffer.concat(chunks));
      const body = objects.get(req.url!);
      res.writeHead(body ? 200 : 404).end(req.method === 'GET' ? body : undefined);
    });
    const endpoint = await listen(server);
    t.after(() => (server.closeAllConnections(), void server.close()));
    return {
      objects,
      env: {
        SERVRY_ATTACHMENTS_S3_ENDPOINT: endpoint,
        SERVRY_ATTACHMENTS_S3_BUCKET: 'servry-attachments',
        SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID: 'test-access',
        SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY: 'test-secret-not-real',
      },
    };
  };
  const original = await bucket(new Map());
  await exercise(dir, original.env, async () => {
    assert.equal(original.objects.size, 1);
    const copy = new Map(original.objects);
    original.objects.clear();
    return (await bucket(copy)).env;
  });
});

test('restore exercise: a database restored without its files says so on download', async (t) => {
  const dir = scratch(t);
  await assert.rejects(
    exercise(dir, { SERVRY_ATTACHMENTS_DIR: join(dir, 'files') }, () => ({ SERVRY_ATTACHMENTS_DIR: join(dir, 'empty') })),
    /u-fatima/,
  );
});
