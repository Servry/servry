// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SqlValue } from './pool.ts';
import { invalid } from './wire.ts';

export const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const count = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
export function string(value: string) {
  if (value.includes('\0')) throw new Error('Null character in text');
  return Buffer.from(value + '\0');
}
export function frame(tag: string, ...parts: Buffer[]) {
  return Buffer.concat([Buffer.from(tag), int32(4 + parts.reduce((sum, b) => sum + b.length, 0)), ...parts]);
}

export function extended(sql: string, params: SqlValue[]) {
  if (params.length > 65535) throw new Error('Too many parameters');
  const values: Buffer[] = [];
  for (const value of params) {
    if (value === null) values.push(int32(-1));
    else {
      const bytes = value instanceof Uint8Array ? Buffer.from('\\x' + Buffer.from(value).toString('hex')) : Buffer.from(String(value));
      values.push(int32(bytes.length), bytes);
    }
  }
  return Buffer.concat([
    frame('P', string(''), string(sql), count(0)),
    frame('B', Buffer.alloc(2), count(0), count(params.length), Buffer.concat(values), count(0)),
    frame('D', string('P')), frame('E', string(''), int32(0)), frame('S'),
  ]);
}

export class Reader {
  data: Buffer;
  offset = 0;
  constructor(data: Buffer) { this.data = data; }
  bytes(n: number) {
    if (n < 0 || this.offset + n > this.data.length) invalid();
    const bytes = this.data.subarray(this.offset, this.offset + n);
    this.offset += n;
    return bytes;
  }
  text() {
    const end = this.data.indexOf(0, this.offset);
    if (end < 0) invalid();
    const value = this.bytes(end - this.offset).toString();
    this.offset++;
    return value;
  }
  end() { if (this.offset !== this.data.length) invalid(); }
}

export function columns(reader: Reader) {
  const size = reader.bytes(2).readUInt16BE();
  return Array.from({ length: size }, () => {
    const name = reader.text();
    const meta = reader.bytes(18);
    if (meta.readUInt16BE(16) !== 0) invalid();
    return { name, oid: meta.readUInt32BE(6) };
  });
}
function decode(oid: number, bytes: Buffer) {
  const s = bytes.toString();
  switch (oid) {
    case 16: if (s !== 't' && s !== 'f') invalid(); return s === 't';
    case 20: case 21: case 23:
      if (!/^-?\d+$/.test(s)) invalid();
      return Number.isSafeInteger(Number(s)) ? Number(s) : s;
    case 700: case 701:
      if (s !== 'NaN' && (!s.length || Number.isNaN(Number(s)))) invalid();
      return Number(s);
    case 17:
      if (!/^\\x(?:[\da-f]{2})*$/i.test(s)) invalid();
      return new Uint8Array(Buffer.from(s.slice(2), 'hex'));
    default: return s;
  }
}
export function row(reader: Reader, fields: ReturnType<typeof columns>) {
  if (reader.bytes(2).readUInt16BE() !== fields.length) invalid();
  return Object.fromEntries(fields.map(({ name, oid }) => {
    const length = reader.bytes(4).readInt32BE();
    return [name, length === -1 ? null : decode(oid, reader.bytes(length))];
  }));
}

export class PgError extends Error {
  code: string;
  severity: string;
  detail?: string;
  retryable: boolean;
  constructor(reader: Reader) {
    const fields = new Map<string, string>();
    for (;;) {
      const type = reader.bytes(1)[0];
      if (!type) break;
      fields.set(String.fromCharCode(type), reader.text());
    }
    reader.end();
    const code = fields.get('C') || '';
    if (!/^[0-9A-Z]{5}$/.test(code)) invalid();
    super('PostgreSQL error (' + code + ')');
    this.code = code;
    const severity = fields.get('V') || fields.get('S') || '';
    this.severity = ['ERROR', 'FATAL', 'PANIC'].includes(severity) ? severity : 'ERROR';
    if (fields.has('D')) this.detail = 'Detail afgeschermd';
    this.retryable = code === '40001' || code === '40P01';
  }
}
