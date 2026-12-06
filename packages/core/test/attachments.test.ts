// SPDX-License-Identifier: AGPL-3.0-or-later
// Attachment storage (T22): AWS Signature V4 against the examples in the AWS documentation, the S3 client against a
// local server that checks every signature, and storage on disk.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentsConfigError, DiskStore, S3Store, attachmentsFromEnv, cleanContentType, cleanFileName, contentDisposition, signV4 } from '@servry/core';

// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html (example credentials, not real ones)
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', amzDate: '20130524T000000Z' };
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const HOST = 'examplebucket.s3.amazonaws.com';

test('Signature V4: the GET Object example (with Range)', () => {
  const s = signV4({ ...AWS, method: 'GET', path: '/test.txt', headers: { host: HOST, range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY, 'x-amz-date': AWS.amzDate }, payloadHash: EMPTY });
  assert.equal(
    s.canonicalRequest,
    `GET\n/test.txt\n\nhost:${HOST}\nrange:bytes=0-9\nx-amz-content-sha256:${EMPTY}\nx-amz-date:20130524T000000Z\n\nhost;range;x-amz-content-sha256;x-amz-date\n${EMPTY}`,
  );
  assert.equal(s.stringToSign, 'AWS4-HMAC-SHA256\n20130524T000000Z\n20130524/us-east-1/s3/aws4_request\n7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972');
  assert.equal(s.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(
    s.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
});

test('Signature V4: the PUT Object example (an encoded key and a Date header)', () => {
  const hash = '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072';
  const s = signV4({
    ...AWS,
    method: 'PUT',
    path: '/test$file.text',
    headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', host: HOST, 'x-amz-date': AWS.amzDate, 'x-amz-storage-class': 'REDUCED_REDUNDANCY', 'x-amz-content-sha256': hash },
    payloadHash: hash,
  });
  assert.match(s.canonicalRequest, /^PUT\n\/test%24file\.text\n/);
  assert.equal(s.stringToSign.split('\n')[3], '9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d');
  assert.equal(s.signature, '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
});

test('Signature V4: the GET Bucket Lifecycle and List Objects examples (query strings)', () => {
  const headers = { host: HOST, 'x-amz-content-sha256': EMPTY, 'x-amz-date': AWS.amzDate };
  const lifecycle = signV4({ ...AWS, method: 'GET', path: '/', query: [['lifecycle', '']], headers, payloadHash: EMPTY });
  assert.equal(lifecycle.canonicalRequest.split('\n')[2], 'lifecycle=');
  assert.equal(lifecycle.signature, 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
  // Given out of order: the canonical query string sorts them.
  const list = signV4({ ...AWS, method: 'GET', path: '/', query: [['prefix', 'J'], ['max-keys', '2']], headers, payloadHash: EMPTY });
  assert.equal(list.canonicalRequest.split('\n')[2], 'max-keys=2&prefix=J');
  assert.equal(list.signature, '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
});

test('the S3 client signs PUT, GET and DELETE so that a server can check them', async (t) => {
  const objects = new Map<string, { body: Buffer; type: string }>();
  const seen: string[] = [];
  const keys = { accessKeyId: 'test-access', secretAccessKey: 'test-secret-not-real', region: 'eu-test-1' };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const auth = String(req.headers.authorization ?? '');
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth);
    const url = new URL(req.url!, 'http://x');
    const signedNames = m ? m[4].split(';') : [];
    const headers = Object.fromEntries(signedNames.map((h) => [h, String(req.headers[h] ?? '')]));
    const expected = m
      ? signV4({ ...keys, method: req.method!, path: decodeURIComponent(url.pathname), headers, payloadHash: String(req.headers['x-amz-content-sha256']), amzDate: String(req.headers['x-amz-date']) })
      : null;
    const { createHash } = await import('node:crypto');
    const bodyOk = createHash('sha256').update(body).digest('hex') === req.headers['x-amz-content-sha256'];
    if (!m || m[1] !== keys.accessKeyId || m[3] !== keys.region || expected!.signature !== m[5] || !bodyOk || !signedNames.includes('host')) {
      res.writeHead(403, { 'content-type': 'application/xml' });
      return res.end('<Error><Code>SignatureDoesNotMatch</Code><Message>secret details</Message></Error>');
    }
    seen.push(`${req.method} ${url.pathname}`);
    if (req.method === 'PUT') {
      objects.set(url.pathname, { body, type: String(req.headers['content-type']) });
      res.writeHead(200);
      return res.end();
    }
    const obj = objects.get(url.pathname);
    if (req.method === 'GET') {
      if (!obj) {
        res.writeHead(404);
        return res.end('<Error><Code>NoSuchKey</Code></Error>');
      }
      res.writeHead(200, { 'content-type': obj.type });
      return res.end(obj.body);
    }
    objects.delete(url.pathname);
    res.writeHead(204);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const s3 = new S3Store({ endpoint, bucket: 'servry-test', prefix: 'servry/', ...keys });
  await s3.put('att/0f4c2d1e-aaaa-bbbb', Buffer.from('hello'), 'text/plain');
  assert.deepEqual(await s3.get('att/0f4c2d1e-aaaa-bbbb'), Buffer.from('hello'));
  assert.equal(objects.get('/servry-test/servry/att/0f4c2d1e-aaaa-bbbb')?.type, 'text/plain');
  await s3.delete('att/0f4c2d1e-aaaa-bbbb');
  assert.equal(await s3.get('att/0f4c2d1e-aaaa-bbbb'), null);
  assert.deepEqual(seen, ['PUT /servry-test/servry/att/0f4c2d1e-aaaa-bbbb', 'GET /servry-test/servry/att/0f4c2d1e-aaaa-bbbb', 'DELETE /servry-test/servry/att/0f4c2d1e-aaaa-bbbb', 'GET /servry-test/servry/att/0f4c2d1e-aaaa-bbbb']);

  // A wrong secret: the error names the status and S3 code, not the server's message.
  const wrong = new S3Store({ endpoint, bucket: 'servry-test', ...keys, secretAccessKey: 'other' });
  await assert.rejects(wrong.put('att/x', Buffer.from('x'), 'text/plain'), (err: Error) => {
    assert.equal(err.message, 'S3 PUT failed: HTTP 403 SignatureDoesNotMatch');
    return true;
  });
  await assert.rejects(s3.put('../etc/passwd', Buffer.from('x'), 'text/plain'), /Invalid storage key/);
  assert.throws(() => new S3Store({ endpoint: 'file:///tmp', bucket: 'b-ok', ...keys }), /http\(s\) URL/);
  assert.throws(() => new S3Store({ endpoint, bucket: 'Bad_Bucket', ...keys }), /bucket/);
});

test('disk storage writes, reads and deletes, and refuses keys outside its folder', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-att-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const disk = new DiskStore(dir);
  await disk.put('att/abc-123', Buffer.from('data'), 'text/plain');
  assert.deepEqual(await disk.get('att/abc-123'), Buffer.from('data'));
  await disk.delete('att/abc-123');
  assert.equal(await disk.get('att/abc-123'), null);
  for (const bad of ['../x', '/etc/passwd', 'att/../../x', 'Att/X', 'att//x', '']) {
    await assert.rejects(disk.put(bad, Buffer.from('x'), 'text/plain'), /Invalid storage key/, bad);
  }
});

test('configuration from the environment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'servry-att-env-'));
  try {
    assert.equal(attachmentsFromEnv({}), null);
    assert.match(attachmentsFromEnv({}, dir)!.store.describe, /^disk/);
    assert.equal(attachmentsFromEnv({ SERVRY_ATTACHMENTS_DIR: dir, SERVRY_ATTACHMENTS_MAX_BYTES: '1000' })!.maxBytes, 1000);
    const secretFile = join(dir, 'secret');
    writeFileSync(secretFile, 'from-a-file\n');
    const s3 = attachmentsFromEnv({
      SERVRY_ATTACHMENTS_S3_BUCKET: 'servry',
      SERVRY_ATTACHMENTS_S3_ENDPOINT: 'https://s3.example.test',
      SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID: 'id',
      SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY_FILE: secretFile,
    })!;
    assert.equal(s3.store.describe, 'S3 (https://s3.example.test, bucket servry)');
    assert.throws(() => attachmentsFromEnv({ SERVRY_ATTACHMENTS_S3_BUCKET: 'servry' }), AttachmentsConfigError);
    assert.throws(() => attachmentsFromEnv({ SERVRY_ATTACHMENTS_MAX_BYTES: '-1' }), AttachmentsConfigError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('file names, types and the download header are made safe', () => {
  assert.equal(cleanFileName('C:\\Users\\x\\report.pdf'), 'report.pdf');
  assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
  assert.equal(cleanFileName('a\r\nb"c.txt'), 'abc.txt');
  assert.throws(() => cleanFileName('..'), /file name/);
  assert.throws(() => cleanFileName(null), /file name/);
  assert.equal(cleanContentType('image/png'), 'image/png');
  assert.equal(cleanContentType('text/html; charset=utf-8'), 'text/html');
  assert.equal(cleanContentType('not a type'), 'application/octet-stream');
  assert.equal(cleanContentType(undefined), 'application/octet-stream');
  assert.equal(contentDisposition('Offerte büro "v2".pdf'), `attachment; filename="Offerte b_ro _v2_.pdf"; filename*=UTF-8''Offerte%20b%C3%BCro%20%22v2%22.pdf`);
});
