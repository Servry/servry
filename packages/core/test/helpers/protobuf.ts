// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimale protobuf-decoder voor tests (zoals 'protoc --decode_raw'): veldnummer → ruwe waarden.

export type Raw = Map<number, Array<bigint | Buffer>>;

export function decode(buf: Buffer): Raw {
  const out: Raw = new Map();
  let i = 0;
  const varint = (): bigint => {
    let r = 0n;
    let shift = 0n;
    for (;;) {
      const b = buf[i++];
      if (b === undefined) throw new Error('Truncated message');
      r |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return r;
      shift += 7n;
    }
  };
  while (i < buf.length) {
    const key = Number(varint());
    const field = key >> 3;
    const wire = key & 7;
    let v: bigint | Buffer;
    if (wire === 0) v = varint();
    else if (wire === 1) {
      v = buf.readBigUInt64LE(i);
      i += 8;
    } else if (wire === 2) {
      const len = Number(varint());
      if (i + len > buf.length) throw new Error('Length outside the message');
      v = buf.subarray(i, i + len);
      i += len;
    } else if (wire === 5) {
      v = BigInt(buf.readUInt32LE(i));
      i += 4;
    } else throw new Error(`Unknown wire type ${wire}`);
    if (!out.has(field)) out.set(field, []);
    out.get(field)!.push(v);
  }
  return out;
}

/** Het idx-de bericht in veld field, gedecodeerd. */
export const sub = (raw: Raw, field: number, idx = 0): Raw => decode(raw.get(field)![idx] as Buffer);
/** Alle berichten in veld field, gedecodeerd. */
export const subs = (raw: Raw, field: number): Raw[] => (raw.get(field) ?? []).map((b) => decode(b as Buffer));
export const str = (raw: Raw, field: number): string | undefined => (raw.get(field)?.[0] as Buffer | undefined)?.toString('utf8');
export const hex = (raw: Raw, field: number): string | undefined => (raw.get(field)?.[0] as Buffer | undefined)?.toString('hex');
export const int = (raw: Raw, field: number): bigint | undefined => raw.get(field)?.[0] as bigint | undefined;
