// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { invalid } from './wire.ts';

const derive = promisify(pbkdf2);
const mac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest();

export class Scram {
  private nonce: string;
  private first: string;
  private expected?: Buffer;
  constructor(user: string, nonce = randomBytes(24).toString('base64')) {
    this.nonce = nonce;
    this.first = 'n=' + user.replaceAll('=', '=3D').replaceAll(',', '=2C') + ',r=' + nonce;
  }
  start() { return 'n,,' + this.first; }

  async respond(challenge: string, password: string) {
    const match = /^r=([!-+\x2d-~]+),s=([A-Za-z0-9+/]+={0,2}),i=([1-9]\d*)$/.exec(challenge);
    if (!match || !match[1].startsWith(this.nonce) || match[1] === this.nonce) invalid();
    const rounds = Number(match[3]);
    if (rounds < 4096 || rounds > 1000000) throw new Error('Ongeldig aantal SCRAM-iteraties');
    const salt = Buffer.from(match[2], 'base64');
    if (salt.toString('base64') !== match[2]) invalid();
    const key = await derive(password, salt, rounds, 32, 'sha256');
    const final = 'c=biws,r=' + match[1];
    const transcript = [this.first, challenge, final].join(',');
    const client = mac(key, 'Client Key');
    const signature = mac(createHash('sha256').update(client).digest(), transcript);
    const proof = client.map((v, i) => v ^ signature[i]);
    this.expected = mac(mac(key, 'Server Key'), transcript);
    return final + ',p=' + Buffer.from(proof).toString('base64');
  }

  verify(final: string) {
    if (!this.expected || !/^v=[A-Za-z0-9+/]{43}=$/.test(final) ||
        !timingSafeEqual(Buffer.from(final.slice(2), 'base64'), this.expected)) {
      throw new Error('SCRAM-handtekening van de server is ongeldig');
    }
  }
}
