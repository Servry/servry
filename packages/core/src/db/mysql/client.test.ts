// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { createHash, randomBytes, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import test from 'node:test';
import { createMysqlDriver } from './index.ts';
import { binaryRow, parameters } from './binary.ts';

const flags = 0x0108a20b;
const ok = Buffer.from([0, 0, 0, 2, 0, 0, 0]);
const salt = Buffer.from('12345678abcdefghijkl');
const eof = Buffer.from([254, 0, 0, 2, 0]);

function hello(plugin: string, offered = flags) {
  const lower = Buffer.alloc(2), upper = Buffer.alloc(2);
  lower.writeUInt16LE(offered & 65535);
  upper.writeUInt16LE(offered >>> 16);
  return Buffer.concat([Buffer.from('\x0a8.4\0'), Buffer.alloc(4), salt.subarray(0, 8), Buffer.alloc(1),
    lower, Buffer.from([45,2,0]), upper, Buffer.from([21]), Buffer.alloc(10), salt.subarray(8),
    Buffer.alloc(1), Buffer.from(plugin + '\0')]);
}
function packet(seq: number, data: Buffer) {
  const header = Buffer.alloc(4);
  header.writeUIntLE(data.length, 0, 3); header[3] = seq;
  return Buffer.concat([header, data]);
}
function peer(socket: Socket) {
  const chunks = socket[Symbol.asyncIterator]();
  let buffer = Buffer.alloc(0);
  return async (seq: number) => {
    while (buffer.length < 4 || buffer.length < buffer.readUIntLE(0, 3) + 4) {
      const part = await chunks.next();
      if (part.done) throw new Error('Testverbinding gesloten');
      buffer = Buffer.concat([buffer, part.value]);
    }
    const size = buffer.readUIntLE(0, 3);
    assert.equal(buffer[3], seq);
    const data = buffer.subarray(4, size + 4);
    buffer = buffer.subarray(size + 4);
    return data;
  };
}

async function fake(handler: (socket: Socket) => Promise<void>, work: (url: string) => Promise<void>) {
  const handlers: Promise<void>[] = [];
  let problem: unknown;
  const server = createServer(socket => {
    socket.on('error', () => {});
    handlers.push(handler(socket).catch(error => { problem = error; socket.destroy(); }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await work('mysql://servry@127.0.0.1:' + (server.address() as AddressInfo).port + '/test?ssl-mode=disabled');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await Promise.all(handlers);
    if (problem) throw problem;
  }
}
function field(name: string, type: number, charset = 45) {
  const meta = Buffer.alloc(13);
  meta[0] = 12; meta.writeUInt16LE(charset, 1); meta[7] = type;
  return Buffer.concat([Buffer.from([3]), Buffer.from('def'), Buffer.alloc(3), Buffer.from([name.length]),
    Buffer.from(name), Buffer.from([0]), meta]);
}
function verify(token: Buffer, secret: Buffer, native: boolean) {
  const h = (data: Buffer) => createHash(native ? 'sha1' : 'sha256').update(data).digest();
  const first = h(secret);
  const mask = h(native ? Buffer.concat([salt, h(first)]) : Buffer.concat([h(first), salt]));
  assert.deepEqual(token, Buffer.from(first.map((v, i) => v ^ mask[i])));
}
async function setup(socket: Socket, read: ReturnType<typeof peer>) {
  for (const pattern of [/^SET NAMES utf8mb4 COLLATE utf8mb4_bin$/, /STRICT_ALL_TABLES/]) {
    const cmd = await read(0);
    assert.equal(cmd[0], 3);
    assert.match(cmd.toString('utf8', 1), pattern);
    socket.write(packet(1, ok));
  }
}

for (const modern of [false, true]) {
  test('handshake, auth-switch, statements, LRU and error code with DEPRECATE_EOF=' + modern, async () => {
    const password = randomBytes(12).toString('hex');
    await fake(async s => {
      const read = peer(s);
      s.write(packet(0, hello('caching_sha2_password', modern ? flags : flags & 0xffffff)));
      const auth = await read(1);
      assert.equal(auth.readUInt32LE(0) & 2, 2);
      const start = auth.indexOf(0, 32) + 1;
      verify(auth.subarray(start + 1, start + 1 + auth[start]), Buffer.from(password), false);
      if (modern) s.write(packet(2, Buffer.from([1, 3])));
      else {
        s.write(packet(2, Buffer.concat([Buffer.from('\xfemysql_native_password\0', 'latin1'), salt, Buffer.alloc(1)])));
        verify(await read(3), Buffer.from(password), true);
      }
      s.write(packet(modern ? 3 : 4, ok));
      await setup(s, read);
      const prepare = await read(0);
      assert.equal(prepare[0], 0x16); assert.equal(prepare.toString('utf8', 1), 'SELECT ?');
      const info = Buffer.from([0,8,0,0,0,1,0,1,0,0,0,0]);
      const col = field('val', 253);
      const meta = modern ? [info, col, col] : [info, col, eof, col, eof];
      s.write(Buffer.concat(meta.map((p, i) => packet(i + 1, p))));
      for (let i = 0; i < 2; i++) {
        const execute = await read(0);
        assert.equal(execute[0], 0x17); assert.equal(execute.readUInt32LE(1), 8);
        assert.equal(execute[12], 253);
        assert.equal(execute.toString('utf8', 15), "a'b");
        if (!i) {
          const row = Buffer.from([0,0,3,97,39,98]);
          const terminator = modern ? Buffer.from([254,...ok.subarray(1)]) : eof;
          const rows = modern ? [Buffer.from([1]),col,row,terminator] : [Buffer.from([1]),col,eof,row,terminator];
          s.write(Buffer.concat(rows.map((p, j) => packet(j + 1, p))));
        } else s.write(packet(1, Buffer.concat([Buffer.from([255,0xbd,4]), Buffer.from('#40001gevoelige waarde')])));
      }
      assert.deepEqual(await read(0), Buffer.from([0x19,8,0,0,0]));
      assert.equal((await read(0))[0], 0x16);
      s.write(packet(1, Buffer.from([0,9,0,0,0,0,0,0,0,0,0,0])));
      assert.equal((await read(0))[0], 0x17);
      s.write(packet(1, Buffer.from([0,1,7,2,0,0,0])));
    }, async url => {
      const d = createMysqlDriver(url, 'mysql', { password, statementCacheSize: 1, operationTimeout: 2500 });
      try {
        const c = await d.acquire();
        assert.deepEqual((await c.query('SELECT ?', ["a'b"])).rows, [{ val: "a'b" }]);
        await assert.rejects(c.query('SELECT ?', ["a'b"]), { code: 1213, sqlState: '40001', retryable: true, message: 'MySQL error (1213)' });
        assert.deepEqual(await c.query('INSERT DEFAULT'), { rows: [], affected: 1, insertId: 7 });
        c.release();
      } finally { await d.close(); }
    });
  });
}

test('full authentication without TLS requires explicit RSA permission', async () => {
  const password = randomBytes(12).toString('hex');
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const allow of [false, true]) {
    await fake(async s => {
      const read = peer(s);
      s.write(packet(0, hello('caching_sha2_password')));
      await read(1);
      s.write(packet(2, Buffer.from([1,4])));
      if (!allow) return;
      assert.deepEqual(await read(3), Buffer.from([2]));
      s.write(packet(4, Buffer.concat([Buffer.from([1]), Buffer.from(keys.publicKey.export({ type: 'spki', format: 'pem' }))])));
      const decoded = privateDecrypt(keys.privateKey, await read(5));
      assert.equal(Buffer.from(decoded.map((v, i) => v ^ salt[i % salt.length])).toString(), password + '\0');
      s.write(packet(6, ok)); await setup(s, read);
    }, async url => {
      const d = createMysqlDriver(url, 'mysql', { password, allowPublicKeyRetrieval: allow });
      try {
        if (allow) (await d.acquire()).release();
        else await assert.rejects(d.acquire(), /RSA/);
      } finally { await d.close(); }
    });
  }
});

test('fuzz: invalid lengths, sequence numbers, binary rows and aborted handshakes', async () => {
  for (let i = 0; i < 32; i++) {
    const bytes = createHash('sha256').update(String(i)).digest();
    await fake(async s => {
      if (i === 0) s.write(Buffer.from([10,0,0,0,10]));
      else if (i % 2) s.end(packet(0, bytes.subarray(0, i)));
      else s.end(bytes);
    }, async url => {
      const d = createMysqlDriver(url, 'mysql', { operationTimeout: 200 });
      try { await assert.rejects(d.acquire(), Error); } finally { await d.close(); }
    });
    bytes[0] = 0;
    assert.throws(() => binaryRow(bytes, [{ name: 'v', type: 8, charset: 63, unsigned: false }]), Error);
  }
});

test('A number beyond the safe integer range is sent as DOUBLE, a safe integer as LONGLONG', () => {
  // Header: statement id (4), flags (1), iteration count (4); then the NULL bitmap (1), new-params flag (1), types.
  const types = (v: number) => parameters(1, [v]).subarray(11, 13);
  assert.deepEqual([...types(42)], [8, 0]);
  assert.deepEqual([...types(1e20)], [5, 0]);
  assert.deepEqual([...types(2.5)], [5, 0]);
  assert.equal(parameters(1, [1e20]).subarray(13).readDoubleLE(), 1e20);
});

test('MySQL with TLS, parameters, transactions, FOUND_ROWS and large packets', { skip: !process.env.SERVRY_TEST_MYSQL_URL }, async () => {
  const ca = process.env.SERVRY_TEST_MYSQL_CA;
  const d = createMysqlDriver(process.env.SERVRY_TEST_MYSQL_URL!, 'mysql', { ca: ca && readFileSync(ca), max: 1 });
  try {
    const c = await d.acquire();
    await c.query('CREATE TEMPORARY TABLE servry_test (id INT AUTO_INCREMENT PRIMARY KEY, v VARCHAR(90))');
    await c.query('START TRANSACTION');
    const value = "één ' parameter 🐈";
    const ins = await c.query('INSERT INTO servry_test(v) VALUES (?)', [value]);
    assert.equal(ins.affected, 1); assert.equal(ins.insertId, 1);
    await c.query('SAVEPOINT before_update');
    assert.equal((await c.query('UPDATE servry_test SET v = ? WHERE id = ?', [value, 1])).affected, 1);
    await c.query('DELETE FROM servry_test');
    await c.query('ROLLBACK TO SAVEPOINT before_update');
    assert.deepEqual((await c.query('SELECT v FROM servry_test')).rows, [{ v: value }]);
    await c.query('ROLLBACK');
    const mixed = await c.query('SELECT CAST(? AS SIGNED) AS i, ? AS d, CAST(? AS DECIMAL(6,2)) AS n, CAST(? AS BINARY) AS b, ? AS z',
      [9007199254740993n, 1.25, 12.5, new Uint8Array([0,255]), null]);
    assert.deepEqual(mixed.rows, [{ i: '9007199254740993', d: 1.25, n: '12.50', b: new Uint8Array([0,255]), z: null }]);
    const big = Buffer.alloc(0x1000000, 42);
    const large = await c.query('SELECT CAST(? AS BINARY) AS b', [big]);
    assert.equal(Buffer.compare(big, large.rows[0].b), 0);
    const waiting = d.acquire();
    c.release(); (await waiting).release();
  } finally { await d.close(); }
});
