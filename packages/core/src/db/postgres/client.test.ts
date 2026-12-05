// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPostgresDriver } from './index.ts';
import { frame, int32, string } from './messages.ts';
import { Scram } from './scram.ts';

function peer(socket: Socket) {
  const chunks = socket[Symbol.asyncIterator]();
  let buffer = Buffer.alloc(0);
  return async (size: number) => {
    while (buffer.length < size) {
      const part = await chunks.next();
      if (part.done) throw new Error('Testverbinding gesloten');
      buffer = Buffer.concat([buffer, part.value]);
    }
    const result = buffer.subarray(0, size);
    buffer = buffer.subarray(size);
    return result;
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
    await work('postgres://servry@127.0.0.1:' + (server.address() as AddressInfo).port + '/test?sslmode=disable');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await Promise.all(handlers);
    if (problem) throw problem;
  }
}
const ready = frame('Z', Buffer.from('I'));
const login = Buffer.concat([frame('R', int32(0)), ready]);
async function startup(socket: Socket) {
  const read = peer(socket);
  const size = (await read(4)).readUInt32BE();
  const data = await read(size - 4);
  assert.equal(data.readUInt32BE(), 196608);
  assert.match(data.toString('latin1'), /application_name\0servry\0/);
  return read;
}

test('SCRAM-SHA-256 uit RFC 7677, inclusief controle van de server', async () => {
  const nonce = 'rOprNGfwEbeRWgbNEkqO';
  const combined = nonce + '%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0';
  const client = new Scram('user', nonce);
  assert.equal(client.start(), 'n,,n=user,r=' + nonce);
  assert.equal(await client.respond('r=' + combined + ',s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096', 'pencil'),
    'c=biws,r=' + combined + ',p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=');
  client.verify('v=6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=');
  assert.throws(() => client.verify('v=' + Buffer.alloc(32).toString('base64')));
});

test('trust, berichtvolgorde, typen en veilige fout, gevolgd door hergebruik', async () => {
  const value = "tekst met ' en $1";
  const values = ['t', '12', '-42', '9007199254740993', '3', '4.5', '-1.5', '12.30', '{"a":1}', 'tekst', '\\xff', null];
  const types = [16,21,23,20,20,700,701,1700,114,25,17,25];
  const count = Buffer.from([0, types.length]);
  await fake(async socket => {
    const read = await startup(socket);
    socket.write(login);
    for (let i = 0; i < 2; i++) {
      for (const tag of 'PBDES') {
        const h = await read(5);
        assert.equal(String.fromCharCode(h[0]), tag);
        const payload = await read(h.readUInt32BE(1) - 4);
        if (tag === 'P') { assert.ok(payload.includes('$1')); assert.ok(!payload.includes(value)); }
        if (tag === 'B') assert.ok(payload.includes(value));
      }
      if (!i) {
        socket.write(Buffer.concat([frame('E', Buffer.from('SERROR\0C40001\0Mvertrouwelijk\0Dwaarde\0\0')), ready]));
      } else {
        const fields = types.map((oid, index) => {
          const meta = Buffer.alloc(18); meta.writeUInt32BE(oid, 6);
          return Buffer.concat([string('f' + index), meta]);
        });
        const cells = values.map(v => v === null ? int32(-1) : Buffer.concat([int32(Buffer.byteLength(v)), Buffer.from(v)]));
        socket.write(Buffer.concat([frame('1'), frame('2'), frame('T', count, ...fields), frame('D', count, ...cells),
          frame('C', string('SELECT 1')), ready]));
      }
    }
  }, async url => {
    const driver = createPostgresDriver(url, 'postgres', { operationTimeout: 2000 });
    try {
      const connection = await driver.acquire();
      await assert.rejects(connection.query('SELECT $1', [value]), { code: '40001', severity: 'ERROR',
        retryable: true, detail: 'Detail afgeschermd', message: 'PostgreSQL error (40001)' });
      const result = await connection.query('SELECT $1', [value]);
      assert.equal(result.affected, 1);
      assert.deepEqual(Object.values(result.rows[0]), [true,12,-42,'9007199254740993',3,4.5,-1.5,'12.30','{"a":1}','tekst',new Uint8Array([255]),null]);
      connection.release();
    } finally { await driver.close(); }
  });
});

test('weigert MD5, cleartext zonder TLS en onvolledige aanmelding', async () => {
  for (const [packet, reason] of [[frame('R', int32(5)), /MD5/], [frame('R', int32(3)), /TLS/], [ready, /protocol/]] as const) {
    await fake(async s => { await startup(s); s.write(packet); }, async url => {
      const d = createPostgresDriver(url, 'postgres');
      try { await assert.rejects(d.acquire(), reason); } finally { await d.close(); }
    });
  }
});

test('fuzz: beschadigde, afgebroken en stilvallende berichten wijzen de aanvraag af', async () => {
  for (let i = 0; i < 24; i++) {
    await fake(async s => {
      await startup(s);
      // Herhaalbare invoer met gevarieerde typen, lengtes en afbreekpunten.
      const bytes = createHash('sha256').update(String(i)).digest();
      if (i % 3 === 0) bytes.writeUInt32BE(4 + i, 1);
      if (i === 0) s.write(bytes.subarray(0, 3));
      else s.end(bytes.subarray(0, 5 + i));
    }, async url => {
      const d = createPostgresDriver(url, 'postgres', { operationTimeout: 150 });
      try { await assert.rejects(d.acquire(), Error); } finally { await d.close(); }
    });
  }
});

test('PostgreSQL met TLS, SCRAM, parameters, savepoint en pool', { skip: !process.env.SERVRY_TEST_POSTGRES_URL }, async () => {
  const ca = process.env.SERVRY_TEST_POSTGRES_CA;
  const driver = createPostgresDriver(process.env.SERVRY_TEST_POSTGRES_URL!, 'postgres',
    { ca: ca && readFileSync(ca), max: 1, acquireTimeout: 500 });
  try {
    const c = await driver.acquire();
    const id = (await c.query('SELECT pg_backend_pid() AS id')).rows[0].id;
    const value = randomBytes(10).toString('hex') + "'";
    await c.query('BEGIN');
    await c.query('CREATE TEMP TABLE servry_test (v text)');
    await c.query('SAVEPOINT before_insert');
    assert.equal((await c.query('INSERT INTO servry_test VALUES ($1)', [value])).affected, 1);
    assert.deepEqual((await c.query('SELECT v FROM servry_test')).rows, [{ v: value }]);
    await c.query('ROLLBACK TO SAVEPOINT before_insert');
    assert.deepEqual((await c.query('SELECT v FROM servry_test')).rows, []);
    await c.query('ROLLBACK');
    await assert.rejects(driver.acquire(), /Timed out waiting/);
    const next = driver.acquire();
    c.release();
    const again = await next;
    assert.equal((await again.query('SELECT pg_backend_pid() AS id')).rows[0].id, id);
    // De server sluit alleen de eigen testsessie; de volgende aanvraag opent een nieuwe.
    await assert.rejects(again.query('SELECT pg_terminate_backend(pg_backend_pid())'));
    again.release();
    const replacement = await driver.acquire();
    assert.notEqual((await replacement.query('SELECT pg_backend_pid() AS id')).rows[0].id, id);
    replacement.release();
  } finally { await driver.close(); }
});
