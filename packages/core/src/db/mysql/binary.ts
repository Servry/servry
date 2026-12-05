// SPDX-License-Identifier: AGPL-3.0-or-later
import { le, Reader, sized } from './packets.ts';
import type { SqlValue } from './pool.ts';
import { invalid } from './wire.ts';

const tiny = 1, short = 2, long = 3, float = 4, double = 5, longlong = 8, int24 = 9;
const blob = 252, varString = 253, nullType = 6;
const unsignedFlag = 32;

export function parameters(id: number, values: SqlValue[]) {
  const header = Buffer.concat([le(id, 4), le(0, 1), le(1, 4)]);
  if (!values.length) return header;
  const bitmap = Buffer.alloc(Math.ceil(values.length / 8));
  const types = Buffer.alloc(2 * values.length);
  const bytes: Buffer[] = [];
  for (const [i, v] of values.entries()) {
    let type: number;
    if (v === null) {
      bitmap[i >> 3] |= 1 << (i % 8); type = nullType;
    } else if (typeof v === 'bigint' || (typeof v === 'number' && Number.isInteger(v))) {
      if (typeof v === 'number' && !Number.isSafeInteger(v)) throw new Error('Gebruik bigint voor grote gehele getallen');
      const n = BigInt(v);
      if (n < -(1n << 63n) || n >= (1n << 64n)) throw new Error('Geheel getal past niet in LONGLONG');
      const b = Buffer.alloc(8);
      if (n < (1n << 63n)) b.writeBigInt64LE(n);
      else { b.writeBigUInt64LE(n); types[2 * i + 1] = 128; }
      bytes.push(b); type = longlong;
    } else if (typeof v === 'number') {
      const b = Buffer.alloc(8); b.writeDoubleLE(v); bytes.push(b); type = double;
    } else if (typeof v === 'string') {
      bytes.push(sized(Buffer.from(v))); type = varString;
    } else if (v instanceof Uint8Array) {
      bytes.push(sized(Buffer.from(v))); type = blob;
    } else throw new Error('Onbekend parametertype');
    types[2 * i] = type;
  }
  return Buffer.concat([header, bitmap, Buffer.from([1]), types, ...bytes]);
}

export function column(packet: Buffer) {
  const r = new Reader(packet);
  for (let i = 0; i < 4; i++) r.field();
  const name = r.field().toString();
  r.field();
  if (r.length() !== 12) invalid();
  const charset = r.uint(2);
  r.bytes(4);
  const type = r.uint(1), flags = r.uint(2);
  r.bytes(3); r.end();
  return { name, charset, type, unsigned: Boolean(flags & unsignedFlag) };
}
type Column = ReturnType<typeof column>;

function temporal(r: Reader, type: number) {
  const n = r.uint(1);
  const pad = (v: number, digits = 2) => String(v).padStart(digits, '0');
  if (type === 11) {
    if (!n) return '00:00:00';
    if (n !== 8 && n !== 12) invalid();
    const sign = r.uint(1) ? '-' : '';
    const hours = 24 * r.uint(4) + r.uint(1);
    const time = [hours, r.uint(1), r.uint(1)].map(v => pad(v)).join(':');
    return sign + time + (n === 12 ? '.' + pad(r.uint(4), 6) : '');
  }
  if (![0, 4, 7, 11].includes(n) || (type === 10 && n > 4)) invalid();
  const date = n ? [pad(r.uint(2), 4), pad(r.uint(1)), pad(r.uint(1))].join('-') : '0000-00-00';
  if (type === 10) return date;
  const time = n >= 7 ? [r.uint(1), r.uint(1), r.uint(1)].map(v => pad(v)).join(':') : '00:00:00';
  return date + ' ' + time + (n === 11 ? '.' + pad(r.uint(4), 6) : '');
}

function value(r: Reader, c: Column) {
  switch (c.type) {
    case tiny: case short: case long: case int24: case 13: {
      const size = c.type === tiny ? 1 : (c.type === short || c.type === 13) ? 2 : 4;
      const b = r.bytes(size);
      return c.unsigned ? b.readUIntLE(0, size) : b.readIntLE(0, size);
    }
    case longlong: {
      const b = r.bytes(8);
      const n = c.unsigned ? b.readBigUInt64LE() : b.readBigInt64LE();
      return Number.isSafeInteger(Number(n)) ? Number(n) : n.toString();
    }
    case float: return r.bytes(4).readFloatLE();
    case double: return r.bytes(8).readDoubleLE();
    case 7: case 10: case 11: case 12: return temporal(r, c.type);
    case 0: case 245: case 246: return r.field().toString();
    case 15: case 16: case 247: case 248: case 249: case 250: case 251: case blob: case varString: case 254: case 255: {
      const data = r.field();
      return c.charset === 63 ? new Uint8Array(data) : data.toString();
    }
    default: throw new Error('Onbekend MySQL-resultaattype');
  }
}
export function binaryRow(packet: Buffer, columns: Column[]) {
  const r = new Reader(packet);
  if (r.uint(1) !== 0) invalid();
  const nulls = r.bytes(Math.ceil((columns.length + 2) / 8));
  const row = Object.fromEntries(columns.map((c, i) => {
    const bit = i + 2;
    return [c.name, nulls[bit >> 3] & (1 << (bit % 8)) ? null : value(r, c)];
  }));
  r.end();
  return row;
}
