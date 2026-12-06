// SPDX-License-Identifier: AGPL-3.0-or-later
// `servry setup`: the non-interactive path against the test database (SQLite, or PostgreSQL and MySQL with
// SERVRY_TEST_DB), the questions, the output files and the error messages. The password never appears in output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { Store } from '@servry/core';
import { runSetup } from '../src/setup.ts';
import { testDb, testDbKind } from '../../../packages/core/test/helpers/db.ts';

const PASSWORD = 'Fict1ve-Passw0rd-7f3a';

async function run(argv: string[], opts: { cwd: string; input?: string[]; env?: NodeJS.ProcessEnv }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = '';
  let err = '';
  stdout.on('data', (d) => (out += d));
  stderr.on('data', (d) => (err += d));
  const stdin = Readable.from(opts.input ? [opts.input.join('\n') + '\n'] : []);
  const code = await runSetup(argv, { stdin, stdout, stderr, env: opts.env ?? {}, cwd: opts.cwd });
  return { code, out, err };
}

const dir = () => mkdtempSync(join(tmpdir(), 'servry-setup-'));

test('non-interactive setup checks the test database, creates the tables and writes the configuration', async () => {
  const cwd = dir();
  const kind = testDbKind();
  let argv: string[];
  let db: string;
  let options = {};
  if (kind === 'sqlite') {
    db = join(cwd, 'servry.db');
    argv = ['--yes', '--target', 'env', '--db-url', db];
  } else {
    const t = await testDb();
    db = t.db;
    options = t.dbOptions;
    writeFileSync(join(cwd, 'pw'), `${t.dbOptions.password}\n`);
    argv = ['--yes', '--target', 'helm', '--db-url', db, '--password-file', 'pw'];
    const ca = kind === 'postgres' ? process.env.SERVRY_TEST_POSTGRES_CA : process.env.SERVRY_TEST_MYSQL_CA;
    if (ca) argv.push('--ca-file', ca);
  }
  const r = await run(argv, { cwd });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /✓ Connected/);
  assert.match(r.out, /✓ May create tables/);
  assert.match(r.out, /✓ Tables created or updated/);

  const store = Store.open(db, options);
  try {
    const meta = await store.get('SELECT "value" FROM "_servry_meta" WHERE "key" = ?', ['schema_version']);
    assert.ok(meta?.value, 'the schema version is recorded');
    assert.ok(await store.get('SELECT COUNT(*) AS n FROM "user"'), 'the user table exists');
  } finally {
    await store.close();
  }

  if (kind === 'sqlite') {
    const env = readFileSync(join(cwd, 'servry.env'), 'utf8');
    assert.match(env, new RegExp(`SERVRY_DB_URL='sqlite:${db.replace(/[/\\.]/g, '\\$&')}'`));
  } else {
    const values = readFileSync(join(cwd, 'servry-values.yaml'), 'utf8');
    assert.match(values, /mode: connector/);
    assert.ok(values.includes(JSON.stringify(db)));
    assert.match(values, /name: "servry-db"/);
    assert.ok(!values.includes(String((options as { password?: string }).password)), 'no password in the values');
  }
  // Running it again finds the tables up to date; an existing output file needs --force.
  const again = await run(argv, { cwd });
  assert.equal(again.code, 2);
  assert.match(again.err, /exists; use --force/);
  assert.equal((await run([...argv, '--force'], { cwd })).code, 0);
});

test('the output never contains the password, for every target', async () => {
  const cwd = dir();
  writeFileSync(join(cwd, 'db-password'), `${PASSWORD}\n`);
  writeFileSync(join(cwd, 'ca.pem'), 'fictional CA\n');
  for (const target of ['compose', 'helm', 'env']) {
    for (const url of ['postgres://servry@db.example.org:5432/servry?sslmode=verify-full', 'mysql://servry@db.example.org/servry']) {
      const output = join(cwd, `${target}.out`);
      const r = await run(['--yes', '--no-check', '--force', '--target', target, '--db-url', url, '--password-file', 'db-password', '--ca-file', 'ca.pem', '--output', output], {
        cwd,
        env: { SERVRY_DB_PASSWORD: PASSWORD },
      });
      assert.equal(r.code, 0, r.err);
      const written = readFileSync(output, 'utf8');
      for (const text of [written, r.out, r.err]) assert.ok(!text.includes(PASSWORD), `password leaked (${target})`);
      assert.match(written, /Contains no password/);
      if (target === 'helm') {
        assert.match(written, /passwordSecret:\n {6}name: "servry-db"\n {6}key: "password"/);
        assert.match(written, /caSecret:\n {6}name: "servry-db-ca"/);
      } else if (target === 'compose') {
        assert.match(written, /^COMPOSE_FILE=compose\.connector\.yaml$/m);
        assert.ok(written.includes(`DB_PASSWORD_FILE='${join(cwd, 'db-password')}'`));
        assert.ok(written.includes(`DB_CA_FILE='${join(cwd, 'ca.pem')}'`));
      } else {
        assert.ok(written.includes(`SERVRY_DB_PASSWORD_FILE='${join(cwd, 'db-password')}'`));
      }
    }
  }
});

test('a password in the URL is refused without repeating it', async () => {
  const cwd = dir();
  const r = await run(['--yes', '--no-check', '--target', 'helm', '--db-url', `postgres://servry:${PASSWORD}@db.example.org/servry`], { cwd });
  assert.equal(r.code, 2);
  assert.match(r.err, /Remove the password from the database URL/);
  assert.ok(!r.err.includes(PASSWORD) && !r.out.includes(PASSWORD));
  assert.ok(!existsSync(join(cwd, 'servry-values.yaml')));
});

test('usage errors: missing options with --yes, Compose with SQLite, TLS off for a remote host', async () => {
  const cwd = dir();
  assert.match((await run(['--yes', '--db-url', 'x.db'], { cwd })).err, /--target is required/);
  assert.match((await run(['--yes', '--target', 'helm'], { cwd })).err, /--db-url is required/);
  assert.match((await run(['--yes', '--target', 'compose', '--db-url', 'x.db'], { cwd })).err, /needs PostgreSQL or MySQL/);
  assert.match((await run(['--yes', '--target', 'env', '--no-check', '--db-url', 'postgres://servry@db.example.org/servry'], { cwd })).err, /--password-file is required/);
  assert.match((await run(['--yes', '--target', 'helm', '--db-url', 'postgres://servry@db.example.org/servry'], { cwd })).err, /needs the password/);
  assert.match((await run(['--yes', '--target', 'helm', '--no-check', '--db-url', 'postgres://servry@db.example.org/servry?sslmode=disable'], { cwd })).err, /TLS can only be turned off/);
  assert.match((await run(['--target', 'kubernetes'], { cwd })).err, /--target must be compose, helm or env/);
  assert.equal((await run(['--help'], { cwd })).code, 0);
});

test('a closed port gives a clear message', async () => {
  const cwd = dir();
  writeFileSync(join(cwd, 'pw'), PASSWORD);
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  for (const family of ['postgres', 'mysql']) {
    const r = await run(['--yes', '--target', 'helm', '--db-url', `${family}://servry@127.0.0.1:${port}/servry`, '--password-file', 'pw'], { cwd });
    assert.equal(r.code, 1);
    assert.match(r.err, new RegExp(`Connection refused by 127\\.0\\.0\\.1:${port}`));
    assert.ok(!existsSync(join(cwd, 'servry-values.yaml')), 'nothing is written when the check fails');
  }
});

test('the questions build the URL and the Helm values', async () => {
  const cwd = dir();
  const r = await run([], {
    cwd,
    // target helm, PostgreSQL, host, default port, database and user, no own CA, default Secret and key,
    // no password file (skips the check), default output file.
    input: ['2', '', 'db.example.org', '', '', '', '', '', '', '', ''],
  });
  assert.equal(r.code, 0, r.err);
  const values = readFileSync(join(cwd, 'servry-values.yaml'), 'utf8');
  assert.ok(values.includes('url: "postgres://servry@db.example.org:5432/servry?sslmode=verify-full"'), values);
  assert.match(values, /name: "servry-db"/);
  assert.match(r.out, /kubectl create secret generic servry-db --from-file=password=/);
});

test('the questions stop clearly when the input ends', async () => {
  const r = await run([], { cwd: dir(), input: ['1'] });
  assert.equal(r.code, 2);
  assert.match(r.err, /the input ended/);
});
