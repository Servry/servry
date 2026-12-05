// SPDX-License-Identifier: AGPL-3.0-or-later
import { invalid, Wire } from './wire.ts';

const chunkSize = 0xffffff;
export const maxPacket = 128 * 1024 * 1024;

export class Packets {
  wire: Wire;
  sequence = 0;
  constructor(wire: Wire) { this.wire = wire; }

  async write(data: Buffer) {
    if (data.length > maxPacket) throw new Error('MySQL packet too large');
    for (let offset = 0; offset <= data.length; offset += chunkSize) {
      const part = data.subarray(offset, offset + chunkSize);
      const header = Buffer.alloc(4);
      header.writeUIntLE(part.length, 0, 3);
      header[3] = this.sequence++ & 255;
      await this.wire.write(header);
      if (part.length) await this.wire.write(part);
    }
  }

  async read(): Promise<Buffer> {
    const parts = [];
    let total = 0;
    for (;;) {
      const header = await this.wire.read(4);
      const size = header.readUIntLE(0, 3);
      if (header[3] !== (this.sequence++ & 255) || total + size > maxPacket) invalid();
      parts.push(await this.wire.read(size));
      total += size;
      if (size < chunkSize) return parts.length === 1 ? parts[0] : Buffer.concat(parts, total);
    }
  }

  async command(code: number, data = Buffer.alloc(0)) {
    this.sequence = 0;
    await this.write(Buffer.concat([Buffer.from([code]), data]));
  }
}

export class Reader {
  data: Buffer;
  offset = 0;
  constructor(data: Buffer) { this.data = data; }
  bytes(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || this.offset + n > this.data.length) invalid();
    const part = this.data.subarray(this.offset, this.offset + n);
    this.offset += n;
    return part;
  }
  uint(n: number) { return this.bytes(n).readUIntLE(0, n); }
  zero() {
    const end = this.data.indexOf(0, this.offset);
    if (end < 0) invalid();
    const result = this.bytes(end - this.offset);
    this.offset++;
    return result;
  }
  rest() { return this.bytes(this.data.length - this.offset); }
  length() {
    const n = this.uint(1);
    if (n < 251) return n;
    if (n === 252) return this.uint(2);
    if (n === 253) return this.uint(3);
    if (n === 254) {
      const length = Number(this.bytes(8).readBigUInt64LE());
      if (Number.isSafeInteger(length)) return length;
    }
    return invalid();
  }
  field() { return this.bytes(this.length()); }
  end() { if (this.offset !== this.data.length) invalid(); }
}

export function le(value: number, width: number) {
  const b = Buffer.alloc(width);
  b.writeUIntLE(value, 0, width);
  return b;
}

export function sized(value: Buffer) {
  const n = value.length;
  if (n < 251) return Buffer.concat([le(n, 1), value]);
  if (n < 65536) return Buffer.concat([Buffer.from([252]), le(n, 2), value]);
  if (n <= chunkSize) return Buffer.concat([Buffer.from([253]), le(n, 3), value]);
  const header = Buffer.alloc(9);
  header[0] = 254;
  header.writeBigUInt64LE(BigInt(n), 1);
  return Buffer.concat([header, value]);
}

export class MysqlError extends Error {
  code: number;
  sqlState: string;
  retryable: boolean;
  constructor(packet: Buffer) {
    const reader = new Reader(packet);
    if (reader.uint(1) !== 255) invalid();
    const code = reader.uint(2);
    // De server kan al vóór de handshake een fout sturen, zonder SQLSTATE.
    let state = 'HY000';
    if (packet[3] === 35) {
      reader.bytes(1); state = reader.bytes(5).toString('latin1');
      if (!/^[0-9A-Z]{5}$/.test(state)) invalid();
    }
    super('MySQL error (' + code + ')');
    this.code = code;
    this.sqlState = state;
    this.retryable = code === 1205 || code === 1213;
  }
}
export async function response(packets: Packets) {
  const data = await packets.read();
  if (!data.length) invalid();
  if (data[0] === 255) throw new MysqlError(data);
  return data;
}
