// SPDX-License-Identifier: AGPL-3.0-or-later
import { constants, createHash, publicEncrypt } from 'node:crypto';
import { invalid } from './wire.ts';
import { le, maxPacket, Packets, Reader, response } from './packets.ts';

const foundRows = 2, connectDb = 8, protocol41 = 0x200, ssl = 0x800;
const transactions = 0x2000, secureConnection = 0x8000, pluginAuth = 0x80000;
export const deprecateEof = 0x1000000;

function challenge(plugin: string, password: Buffer, salt: Buffer) {
  if (!['mysql_native_password', 'caching_sha2_password'].includes(plugin)) {
    throw new Error(plugin === 'client_ed25519' ? 'MariaDB client_ed25519 is not supported' : 'Unknown MySQL authentication method');
  }
  if (salt.length !== 20) invalid();
  if (!password.length) return Buffer.alloc(0);
  const native = plugin === 'mysql_native_password';
  const hash = (...parts: Buffer[]) => {
    const h = createHash(native ? 'sha1' : 'sha256');
    for (const part of parts) h.update(part);
    return h.digest();
  };
  const first = hash(password);
  const second = hash(first);
  const mask = native ? hash(salt, second) : hash(second, salt);
  return Buffer.from(first.map((v, i) => v ^ mask[i]));
}

export async function login(packets: Packets, host: string, user: string, database: string,
    mode: string, password: string, ca?: string | Buffer, allowPublicKeyRetrieval = false) {
  const hello = new Reader(await response(packets));
  if (hello.uint(1) !== 10) throw new Error('MySQL handshake v10 required');
  hello.zero(); hello.bytes(4);
  const prefix = hello.bytes(8);
  if (hello.uint(1) !== 0) invalid();
  const low = hello.uint(2);
  hello.bytes(3);
  const offered = low + hello.uint(2) * 65536;
  const length = hello.uint(1);
  hello.bytes(10);
  const tail = hello.bytes(Math.max(13, length - 8));
  if (tail.at(-1) !== 0) invalid();
  let salt = Buffer.concat([prefix, tail.subarray(0, -1)]);
  let plugin = hello.zero().toString();
  const required = foundRows | connectDb | protocol41 | secureConnection | pluginAuth;
  if ((offered & required) !== required) throw new Error('Required MySQL capabilities are missing');
  let flags = required | (offered & (1 | transactions | deprecateEof));
  const tls = mode !== 'disabled';
  if (tls) {
    if (!(offered & ssl)) throw new Error('The MySQL server does not offer TLS');
    flags |= ssl;
  }
  const header = Buffer.concat([le(flags, 4), le(maxPacket, 4), Buffer.from([45]), Buffer.alloc(23)]);
  if (tls) {
    await packets.write(header);
    await packets.wire.tls(host, mode === 'verify-identity', ca);
  }
  if (password.includes('\0')) throw new Error('Null character in password');
  const secret = Buffer.from(password);
  const token = challenge(plugin, secret, salt);
  await packets.write(Buffer.concat([header, Buffer.from(user + '\0'), le(token.length, 1), token,
    Buffer.from(database + '\0' + plugin + '\0')]));
  for (let step = 0; step < 8; step++) {
    const reply = await response(packets);
    if (reply[0] === 0 && reply.length >= 7) return flags;
    if (reply[0] === 254) {
      const r = new Reader(reply.subarray(1));
      plugin = r.zero().toString();
      const seed = r.rest();
      salt = seed.length === 21 && seed[20] === 0 ? seed.subarray(0, 20) : seed;
      await packets.write(challenge(plugin, secret, salt));
      continue;
    }
    if (plugin !== 'caching_sha2_password' || reply.length !== 2 || reply[0] !== 1) invalid();
    if (reply[1] === 3) continue;
    if (reply[1] !== 4) invalid();
    const clear = Buffer.concat([secret, Buffer.alloc(1)]);
    if (tls) await packets.write(clear);
    else {
      if (!allowPublicKeyRetrieval) throw new Error('Full MySQL authentication requires TLS or explicit RSA public key retrieval');
      await packets.write(Buffer.from([2]));
      const key = await response(packets);
      if (key[0] !== 1 || key.length > 16384) invalid();
      const masked = Buffer.from(clear.map((v, i) => v ^ salt[i % salt.length]));
      let encrypted: Buffer;
      try {
        encrypted = publicEncrypt({ key: key.subarray(1), padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha1' }, masked);
      } catch { throw new Error('Invalid public RSA key from the MySQL server'); }
      await packets.write(encrypted);
    }
  }
  return invalid();
}
