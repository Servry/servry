// SPDX-License-Identifier: AGPL-3.0-or-later
// Email building blocks (T18): message building, the MIME parser (with fuzzing) and the SMTP client against a fake
// SMTP server with STARTTLS, implicit TLS and AUTH.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import {
  MailParseError,
  SmtpConfigError,
  SmtpError,
  buildMessage,
  decodeEncodedWords,
  dotStuff,
  encodeHeaderText,
  htmlToText,
  parseAddressList,
  parseMail,
  parseParams,
  sendMail,
  smtpFromEnv,
} from '../src/index.ts';

const SAMPLES = new URL('../../email/test/samples/', import.meta.url);

test('a built message parses back to the same subject, addresses, threading and text', () => {
  const subject = 'Uw zaak [CS0000042]: storing – printer “E-42” op de tweede verdieping, nog steeds niet opgelost';
  const text = 'Beste Mark,\n\n.Een regel die met een punt begint.\nCafé € 120 = akkoord\n' + 'x'.repeat(200);
  const { raw, messageId } = buildMessage({
    from: { address: 'support@servry.test', name: 'Servry – support' },
    to: [{ address: 'mark@lindewaard.test', name: 'Mark de Boer' }],
    subject,
    text,
    inReplyTo: 'a1b2c3@mail.lindewaard.test',
    references: ['first@x.test', 'a1b2c3@mail.lindewaard.test'],
    headers: { 'Auto-Submitted': 'auto-generated' },
  });
  for (const line of raw.split('\r\n')) assert.ok(line.length <= 998, 'no line longer than RFC 5322 allows');
  assert.ok(/^[\x00-\x7f]*$/.test(raw), 'the message is 7-bit');
  const parsed = parseMail(Buffer.from(raw));
  assert.equal(parsed.subject, subject);
  assert.equal(parsed.text, text.trim());
  assert.equal(parsed.messageId, messageId);
  assert.match(messageId, /@servry\.test$/);
  assert.deepEqual(parsed.inReplyTo, ['a1b2c3@mail.lindewaard.test']);
  assert.deepEqual(parsed.references, ['first@x.test', 'a1b2c3@mail.lindewaard.test']);
  assert.deepEqual(parsed.from, { address: 'support@servry.test', name: 'Servry – support' });
  assert.equal(parsed.headers.get('auto-submitted')?.[0], 'auto-generated');
});

test('header values cannot add headers, and bad addresses and header names are refused', () => {
  const { raw } = buildMessage({ from: { address: 'a@b.test' }, to: [{ address: 'c@d.test' }], subject: 'Hi\r\nBcc: evil@x.test', text: 'x' });
  assert.ok(!/^Bcc:/m.test(raw));
  assert.throws(() => buildMessage({ from: { address: 'a@b.test' }, to: [{ address: 'c@d.test>\r\nBcc: x@y.test' }], subject: 's', text: 't' }), /Invalid email address/);
  assert.throws(() => buildMessage({ from: { address: 'a@b.test' }, to: [], subject: 's', text: 't' }), /at least one recipient/);
  assert.throws(() => buildMessage({ from: { address: 'a@b.test' }, to: [{ address: 'c@d.test' }], subject: 's', text: 't', headers: { Bcc: 'x@y.test' } }), /cannot be set/);
  assert.throws(() => buildMessage({ from: { address: 'a@b.test' }, to: [{ address: 'c@d.test' }], subject: 's', text: 't', inReplyTo: 'x>\r\nBcc: y' }), /Message-ID/);
  // Encoded words are at most 75 characters and never split a character.
  const enc = encodeHeaderText('é'.repeat(100));
  for (const word of enc.split('\r\n ')) assert.ok(word.length <= 75);
  assert.equal(decodeEncodedWords(enc.replace(/\r\n /g, ' ')), 'é'.repeat(100));
});

test('dot-stuffing doubles a leading dot and ends the data', () => {
  assert.equal(dotStuff('a\n.b\n..c'), 'a\r\n..b\r\n...c\r\n.\r\n');
  assert.equal(dotStuff('.\r\n'), '..\r\n.\r\n');
});

test('the parser reads real-world samples: character sets, multipart, attachments and forwarded mail', () => {
  const read = (n: string) => parseMail(readFileSync(new URL(n, SAMPLES)));
  const latin = read('alternative-latin1.eml');
  assert.equal(latin.subject, 'Café-automaat kapot');
  assert.equal(latin.text, 'De café-automaat in de hal geeft geen koffie meer.', 'text/plain wins over HTML');
  const qp = read('plain-utf8-qp.eml');
  assert.equal(qp.subject, 'Printer op de tweede verdieping doet niets – dringend');
  assert.deepEqual(qp.from, { address: 'mark@lindewaard.test', name: 'Mark de Boer' }, 'the address is normalised to lower case');
  assert.match(qp.text, /We hebben hem al uit en aan gezet\./, 'soft line breaks are joined');
  assert.equal(qp.date?.toISOString(), '2026-12-06T09:15:00.000Z');
  const att = read('reply-with-attachment.eml');
  assert.equal(att.attachments.length, 1);
  assert.equal(att.attachments[0].fileName, 'détail display.pdf', 'RFC 2231 file name');
  assert.match(att.attachments[0].content.toString(), /^%PDF-1\.4/);
  const fwd = read('forwarded.eml');
  assert.match(fwd.text, /^Zie hieronder/);
  assert.match(fwd.text, /---------- Forwarded message ----------\nFrom: Collega <collega@lindewaard\.test>/);
  assert.match(fwd.text, /Groet, Ümit$/);
  const html = read('html-only-cp1252.eml');
  assert.equal(html.subject, 'Offerte € 120');
  assert.equal(html.text, 'Kosten: € 120 & meer – graag akkoord.', 'no markup, script, style or title survives');
});

test('the parser copes with edge cases', () => {
  assert.throws(() => parseMail(Buffer.from('')), MailParseError);
  assert.throws(() => parseMail(Buffer.from('no headers at all')), MailParseError);
  // Raw 8-bit UTF-8 in headers (RFC 6532), an unknown charset, a missing closing boundary.
  const m = parseMail(
    Buffer.from('From: Ümit <umit@x.test>\r\nSubject: Grüße\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain; charset=x-made-up\r\n\r\nhello\r\n--x\r\nContent-Type: text/plain\r\n\r\nsecond'),
  );
  assert.equal(m.subject, 'Grüße');
  assert.deepEqual(m.from, { address: 'umit@x.test', name: 'Ümit' });
  assert.equal(m.text, 'hello\n\nsecond');
  // Too deep and too many parts.
  let nested = 'Content-Type: text/plain\r\n\r\ndeep';
  for (let i = 0; i < 15; i++) nested = `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n${nested}\r\n--b${i}--`;
  assert.throws(() => parseMail(Buffer.from(`From: a@b.test\r\n${nested}`)), /nested too deeply/);
  const many = Array.from({ length: 300 }, () => '--m\r\nContent-Type: text/plain\r\n\r\nx\r\n').join('');
  assert.throws(() => parseMail(Buffer.from(`From: a@b.test\r\nContent-Type: multipart/mixed; boundary=m\r\n\r\n${many}--m--`)), /too many parts/);
  assert.deepEqual(parseAddressList('Team: "Doe, J." <J@X.test>, bad, other@y.test;'), [
    { address: 'j@x.test', name: 'Doe, J.' },
    { address: 'other@y.test' },
  ]);
  assert.deepEqual(parseParams('attachment; filename*0*=utf-8\'\'%C3%A9; filename*1="t.txt"').params.filename, 'ét.txt');
  assert.equal(htmlToText('<p>a&#0;b&#xD800;c&bogus;</p>'), 'abc&bogus;');
});

test('fuzzing: mutated and random messages never crash the parser or take long', () => {
  const samples = readdirSync(SAMPLES).map((n) => readFileSync(new URL(n, SAMPLES)));
  let seed = 42;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const tokens = ['\r\n', '--', '=?', '?=', '=?utf-8?B?', '=?x?Q?=ZZ', 'boundary=', ';', '"', '*0*=', "''", '=\r\n', '<', '>', ':', 'Content-Type: multipart/mixed; boundary=', 'message/rfc822', '\r\n\r\n', '&#x', '%'];
  const started = Date.now();
  for (let i = 0; i < 3000; i++) {
    const base = Buffer.from(samples[rand(samples.length)]);
    const out = [...base];
    const edits = 1 + rand(20);
    for (let e = 0; e < edits && out.length; e++) {
      const at = rand(out.length);
      const op = rand(4);
      if (op === 0) out[at] = rand(256);
      else if (op === 1) out.splice(at, rand(40));
      else if (op === 2) out.splice(at, 0, ...Buffer.from(tokens[rand(tokens.length)]));
      else out.splice(at, 0, ...out.slice(rand(out.length), rand(out.length)));
    }
    try {
      const m = parseMail(Buffer.from(out));
      assert.equal(typeof m.text, 'string');
      assert.equal(typeof m.subject, 'string');
    } catch (err) {
      assert.ok(err instanceof MailParseError, `unexpected ${String(err)}`);
    }
  }
  for (let i = 0; i < 500; i++) {
    const bytes = Buffer.alloc(rand(2000), 0).map(() => rand(256));
    try {
      parseMail(Buffer.concat([Buffer.from('From: a@b.test\r\n'), bytes]));
    } catch (err) {
      assert.ok(err instanceof MailParseError);
    }
  }
  assert.ok(Date.now() - started < 20_000, 'fuzzing finished in time');
});

test('hostile input stays fast: no backtracking on long runs of the same character', () => {
  const started = Date.now();
  const n = 200_000;
  parseAddressList('('.repeat(n));
  parseAddressList(`"x" <${'<'.repeat(n)}`);
  assert.equal(htmlToText('<!--'.repeat(n)), '');
  assert.equal(htmlToText('<script>'.repeat(n / 8)), '');
  htmlToText(`a${' '.repeat(n)}b`);
  htmlToText('&#'.repeat(n));
  parseMail(Buffer.from(`From: ${'('.repeat(n)}\r\nSubject: ${'=?'.repeat(n)}\r\nContent-Type: text/html; ${'a='.repeat(n)}\r\n\r\n${'<p '.repeat(n)}`));
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test('SMTP configuration comes from the environment and refuses a password without TLS', () => {
  assert.equal(smtpFromEnv({}), null);
  assert.deepEqual(smtpFromEnv({ SERVRY_SMTP_HOST: 'relay.test' }), { host: 'relay.test', port: 587, security: 'starttls', user: undefined, password: undefined, heloName: undefined, ca: undefined });
  assert.equal(smtpFromEnv({ SERVRY_SMTP_HOST: 'relay.test', SERVRY_SMTP_SECURITY: 'tls' })?.port, 465);
  assert.throws(() => smtpFromEnv({ SERVRY_SMTP_HOST: 'relay.test', SERVRY_SMTP_SECURITY: 'none', SERVRY_SMTP_USER: 'u' }), SmtpConfigError);
  assert.throws(() => smtpFromEnv({ SERVRY_SMTP_HOST: 'relay.test', SERVRY_SMTP_SECURITY: 'ssl' }), SmtpConfigError);
  assert.throws(() => smtpFromEnv({ SERVRY_SMTP_HOST: 'relay.test', SERVRY_SMTP_PORT: '99999' }), SmtpConfigError);
});

// ---------------------------------------------------------------------------------------------------------
// A fake SMTP server

interface Received {
  ehlo: string[];
  auth: string | null;
  from: string;
  to: string[];
  data: string;
  tls: boolean;
}

function certificate(): { key: string; cert: string } | null {
  const dir = mkdtempSync(join(tmpdir(), 'servry-smtp-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'key.pem'), 'utf8'), cert: readFileSync(join(dir, 'cert.pem'), 'utf8') };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const creds = certificate();

function fakeSmtp(opts: { implicitTls?: boolean; starttls?: boolean; auth?: string; rcptCode?: number; user?: string; password?: string }) {
  const messages: Received[] = [];
  const handle = (socket: net.Socket) => {
    const r: Received = { ehlo: [], auth: null, from: '', to: [], data: '', tls: socket instanceof tls.TLSSocket };
    let buf = '';
    let inData = false;
    let authStep: string | null = null;
    let loginUser = '';
    const send = (line: string) => socket.write(`${line}\r\n`);
    const onLine = (line: string) => {
      if (inData) {
        if (line === '.') {
          inData = false;
          messages.push(r);
          return send('250 2.0.0 Ok: queued as FAKE123');
        }
        r.data += `${line}\r\n`;
        return;
      }
      if (authStep === 'user') {
        loginUser = Buffer.from(line, 'base64').toString();
        authStep = 'pass';
        return send('334 UGFzc3dvcmQ6');
      }
      if (authStep === 'pass') {
        authStep = null;
        const ok = loginUser === opts.user && Buffer.from(line, 'base64').toString() === opts.password;
        r.auth = ok ? 'LOGIN' : null;
        return send(ok ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication failed');
      }
      const [verb] = line.split(' ');
      switch (verb.toUpperCase()) {
        case 'EHLO': {
          r.ehlo.push(line.slice(5));
          const ext = ['250-fake.test', '250-PIPELINING'];
          if (opts.starttls && !r.tls) ext.push('250-STARTTLS');
          if (opts.auth && r.tls) ext.push(`250-AUTH ${opts.auth}`);
          ext.push('250 8BITMIME');
          return socket.write(ext.join('\r\n') + '\r\n');
        }
        case 'STARTTLS': {
          send('220 2.0.0 Ready to start TLS');
          socket.removeAllListeners('data');
          const secure = new tls.TLSSocket(socket, { isServer: true, key: creds!.key, cert: creds!.cert });
          r.tls = true;
          secure.setEncoding('utf8');
          secure.on('data', onData);
          secure.on('error', () => undefined);
          socket.write = secure.write.bind(secure) as typeof socket.write;
          return;
        }
        case 'AUTH': {
          const [, mech, token] = line.split(' ');
          if (mech === 'PLAIN') {
            const [, u, pw] = Buffer.from(token, 'base64').toString().split('\0');
            const ok = u === opts.user && pw === opts.password;
            r.auth = ok ? 'PLAIN' : null;
            return send(ok ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication failed');
          }
          authStep = 'user';
          return send('334 VXNlcm5hbWU6');
        }
        case 'MAIL':
          r.from = /<(.*)>/.exec(line)![1];
          return send('250 2.1.0 Ok');
        case 'RCPT':
          if (opts.rcptCode) return send(`${opts.rcptCode} 5.1.1 <${/<(.*)>/.exec(line)![1]}>: Recipient address rejected`);
          r.to.push(/<(.*)>/.exec(line)![1]);
          return send('250 2.1.5 Ok');
        case 'DATA':
          inData = true;
          return send('354 End data with <CR><LF>.<CR><LF>');
        case 'QUIT':
          send('221 2.0.0 Bye');
          return socket.end();
        default:
          return send('502 5.5.2 Error: command not recognized');
      }
    };
    const onData = (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        onLine(line);
      }
    };
    socket.setEncoding('utf8');
    socket.on('data', onData);
    socket.on('error', () => undefined);
    send('220 fake.test ESMTP');
  };
  const server = opts.implicitTls ? tls.createServer({ key: creds!.key, cert: creds!.cert }, handle) : net.createServer(handle);
  return new Promise<{ port: number; messages: Received[]; close: () => void }>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as net.AddressInfo).port, messages, close: () => server.close() })),
  );
}

const sample = buildMessage({ from: { address: 'support@servry.test' }, to: [{ address: 'mark@lindewaard.test' }], subject: 'Test', text: '.dot first\nsecond' }).raw;

test('SMTP with STARTTLS and AUTH PLAIN delivers the message, dot-stuffed', { skip: !creds && 'openssl is not available' }, async (t) => {
  const server = await fakeSmtp({ starttls: true, auth: 'PLAIN LOGIN', user: 'servry', password: 'not-a-real-secret' });
  t.after(server.close);
  const reply = await sendMail(
    { host: '127.0.0.1', port: server.port, security: 'starttls', user: 'servry', password: 'not-a-real-secret', heloName: 'servry.test', ca: creds!.cert },
    { from: 'support@servry.test', to: ['mark@lindewaard.test'] },
    sample,
  );
  assert.match(reply, /queued as FAKE123/);
  const [m] = server.messages;
  assert.equal(m.tls, true);
  assert.equal(m.auth, 'PLAIN');
  assert.deepEqual(m.ehlo, ['servry.test', 'servry.test'], 'EHLO again after STARTTLS');
  assert.deepEqual([m.from, m.to], ['support@servry.test', ['mark@lindewaard.test']]);
  assert.match(m.data, /\r\n=2Edot first|\r\n\.\.dot first/, 'a leading dot is stuffed or encoded');
  assert.equal(parseMail(Buffer.from(m.data.replace(/^\.\./gm, '.'))).text, '.dot first\nsecond');
});

test('SMTP with implicit TLS and AUTH LOGIN', { skip: !creds && 'openssl is not available' }, async (t) => {
  const server = await fakeSmtp({ implicitTls: true, auth: 'LOGIN', user: 'servry', password: 'not-a-real-secret' });
  t.after(server.close);
  await sendMail({ host: '127.0.0.1', port: server.port, security: 'tls', user: 'servry', password: 'not-a-real-secret', ca: creds!.cert }, { from: 'a@b.test', to: ['c@d.test'] }, sample);
  assert.equal(server.messages[0].auth, 'LOGIN');
  assert.equal(server.messages[0].tls, true);
});

test('SMTP refuses an untrusted certificate, a password without TLS, and reports permanent refusals', { skip: !creds && 'openssl is not available' }, async (t) => {
  const tlsServer = await fakeSmtp({ starttls: true, auth: 'PLAIN', user: 'servry', password: 'x' });
  t.after(tlsServer.close);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: tlsServer.port, security: 'starttls' }, { from: 'a@b.test', to: ['c@d.test'] }, sample), /TLS with the SMTP server failed/);
  const wrong = sendMail({ host: '127.0.0.1', port: tlsServer.port, security: 'starttls', user: 'servry', password: 'wrong', ca: creds!.cert }, { from: 'a@b.test', to: ['c@d.test'] }, sample);
  await assert.rejects(wrong, (err: SmtpError) => err.permanent && err.code === 535 && !err.message.includes('wrong'));

  const plain = await fakeSmtp({ auth: 'PLAIN', user: 'servry', password: 'x' });
  t.after(plain.close);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: plain.port, security: 'none', user: 'servry', password: 'x' }, { from: 'a@b.test', to: ['c@d.test'] }, sample), /without TLS/);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: plain.port, security: 'starttls' }, { from: 'a@b.test', to: ['c@d.test'] }, sample), /does not offer STARTTLS/);

  const refusing = await fakeSmtp({ rcptCode: 550 });
  t.after(refusing.close);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: refusing.port, security: 'none' }, { from: 'a@b.test', to: ['gone@d.test'] }, sample), (err: SmtpError) => err.permanent && err.code === 550);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: refusing.port, security: 'none' }, { from: 'a@b.test', to: ['bad address'] }, sample), /Invalid envelope/);
  await assert.rejects(sendMail({ host: '127.0.0.1', port: 1, security: 'none' }, { from: 'a@b.test', to: ['c@d.test'] }, sample), (err: SmtpError) => !err.permanent);
});
