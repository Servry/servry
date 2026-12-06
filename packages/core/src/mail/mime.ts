// SPDX-License-Identifier: AGPL-3.0-or-later
// A small MIME parser for incoming email (RFC 5322, 2045-2047, 2231): headers, encoded words, multipart,
// quoted-printable and base64, and the common character sets. It never renders HTML: HTML parts are reduced to
// plain text. Limits on depth and the number of parts keep a hostile message from costing much.

import { ValidationError } from '../errors.ts';
import { isEmailAddress, normalizeAddress, type Address } from './message.ts';

export interface MailAttachment {
  fileName: string;
  contentType: string;
  size: number;
  content: Buffer;
}

export interface ParsedMail {
  /** Header names in lower case; values unfolded and decoded. Repeated headers keep every value. */
  headers: Map<string, string[]>;
  from: Address | null;
  to: Address[];
  subject: string;
  /** Without angle brackets. */
  messageId: string | null;
  inReplyTo: string[];
  references: string[];
  date: Date | null;
  /** The readable text: the text/plain part, or HTML reduced to text; forwarded messages are added below it. */
  text: string;
  attachments: MailAttachment[];
}

export interface MimeLimits {
  maxDepth?: number;
  maxParts?: number;
}

/** A message that cannot be read at all, for example one without a header block. */
export class MailParseError extends ValidationError {}

interface Part {
  headers: Map<string, string[]>;
  body: Buffer;
}

// ---------------------------------------------------------------------------------------------------------
// Bytes and character sets

const CHARSET_ALIASES: Record<string, string> = { latin1: 'iso-8859-1', 'latin-1': 'iso-8859-1', utf8: 'utf-8', ascii: 'us-ascii', 'x-unknown': 'utf-8' };

/** Decodes bytes in the named character set; an unknown set falls back to UTF-8 with replacement characters. */
export function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  const label = (charset ?? 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '');
  try {
    return new TextDecoder(CHARSET_ALIASES[label] ?? label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function decodeQuotedPrintable(input: string): Buffer {
  const text = input.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 61 && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      out.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(c & 0xff);
  }
  return Buffer.from(out);
}

const latin1 = (b: Buffer): string => b.toString('latin1');

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
/** Raw 8-bit header text (RFC 6532) is read as UTF-8 when it is valid UTF-8, otherwise as Latin-1. */
function utf8Header(value: string): string {
  if (/^[\x00-\x7f]*$/.test(value)) return value;
  try {
    return strictUtf8.decode(Buffer.from(value, 'latin1'));
  } catch {
    return value;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Headers

/** RFC 2047: =?charset?B|Q?text?= words; whitespace between two adjacent encoded words is dropped. */
export function decodeEncodedWords(value: string): string {
  const word = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
  return value
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, '$1')
    .replace(word, (_m, charset: string, enc: string, text: string) => {
      const bytes = enc.toUpperCase() === 'B' ? Buffer.from(text, 'base64') : decodeQuotedPrintable(text.replace(/_/g, ' '));
      // RFC 2231 allows a language after '*' in the charset (utf-8*en).
      return decodeCharset(bytes, charset.split('*')[0]);
    });
}

function parseHeaderBlock(block: string): Map<string, string[]> {
  const headers = new Map<string, string[]>();
  const lines = block.split(/\r?\n/);
  let current: string | null = null;
  const commit = () => {
    if (current === null) return;
    const i = current.indexOf(':');
    if (i > 0) {
      const name = current.slice(0, i).trim().toLowerCase();
      if (/^[\x21-\x39\x3b-\x7e]+$/.test(name)) headers.set(name, [...(headers.get(name) ?? []), utf8Header(current.slice(i + 1).trim())]);
    }
  };
  for (const line of lines) {
    if (/^[ \t]/.test(line) && current !== null) current += ` ${line.trim()}`;
    else {
      commit();
      current = line;
    }
  }
  commit();
  return headers;
}

/** Splits a raw part into its header block and body (the first empty line separates them). */
function splitPart(raw: Buffer): Part {
  const s = latin1(raw);
  const m = /\r?\n\r?\n/.exec(s);
  if (!m) return { headers: parseHeaderBlock(s), body: Buffer.alloc(0) };
  const at = m.index;
  return { headers: parseHeaderBlock(s.slice(0, at)), body: raw.subarray(Buffer.byteLength(s.slice(0, at + m[0].length), 'latin1')) };
}

const first = (h: Map<string, string[]>, name: string): string | undefined => h.get(name)?.[0];

/** A header value with parameters: `text/plain; charset="utf-8"`, including RFC 2231 continuations and charsets. */
export function parseParams(value: string): { value: string; params: Record<string, string> } {
  const parts: string[] = [];
  let buf = '';
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '"' && value[i - 1] !== '\\') quoted = !quoted;
    if (c === ';' && !quoted) {
      parts.push(buf);
      buf = '';
    } else buf += c;
  }
  parts.push(buf);
  const params: Record<string, string> = {};
  const extended: Record<string, { charset?: string; pieces: Map<number, { text: string; encoded: boolean }> }> = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    const key = p.slice(0, i).trim().toLowerCase();
    let val = p.slice(i + 1).trim();
    const wasQuoted = val.startsWith('"');
    if (wasQuoted) val = val.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
    const m = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec(key);
    if (!m || (m[2] === undefined && !m[3])) {
      params[key] = val;
      continue;
    }
    const [, name, index, star] = m;
    const entry = (extended[name] ??= { pieces: new Map() });
    const n = Number(index ?? 0);
    if (n > 100) continue;
    let text = val;
    if (star && n === 0 && !wasQuoted) {
      const q = /^([^']*)'[^']*'(.*)$/.exec(val);
      if (q) {
        entry.charset = q[1] || undefined;
        text = q[2];
      }
    }
    entry.pieces.set(n, { text, encoded: !!star });
  }
  for (const [name, e] of Object.entries(extended)) {
    const ordered = [...e.pieces.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    const bytes = Buffer.concat(
      ordered.map((piece) => (piece.encoded ? Buffer.from(piece.text.replace(/%([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1') : Buffer.from(piece.text, 'latin1'))),
    );
    params[name] = decodeCharset(bytes, e.charset ?? 'utf-8');
  }
  return { value: parts[0].trim().toLowerCase(), params };
}

/** Message-IDs in a header such as References: `<a@b> <c@d>`, without brackets. */
export function parseMessageIds(value: string | undefined): string[] {
  if (!value) return [];
  return [...value.matchAll(/<([^<>\s]{1,250})>/g)].map((m) => m[1]);
}

/** Addresses in From/To/Cc: `"Name" <a@b>, c@d`. Groups and comments are tolerated; invalid entries are skipped. */
export function parseAddressList(value: string | undefined): Address[] {
  if (!value) return [];
  const out: Address[] = [];
  const items: string[] = [];
  let buf = '';
  let quoted = false;
  let angle = 0;
  for (const c of value) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '<') angle++;
    else if (!quoted && c === '>') angle = Math.max(0, angle - 1);
    if (!quoted && angle === 0 && (c === ',' || c === ';')) {
      items.push(buf);
      buf = '';
    } else buf += c;
  }
  items.push(buf);
  for (let item of items) {
    // RFC 5322 lines are at most 998 characters; longer items are not addresses and would only cost time.
    if (item.length > 998) continue;
    item = item.replace(/^[^:<"]*:/, '').trim(); // group name
    const angled = /<([^<>]+)>\s*$/.exec(item);
    let address = (angled ? angled[1] : withoutComments(item)).trim();
    address = address.replace(/^mailto:/i, '');
    if (!isEmailAddress(address)) continue;
    const name = angled ? decodeEncodedWords(item.slice(0, angled.index).trim().replace(/^"|"$/g, '').replace(/\\(.)/g, '$1')).trim() : '';
    out.push(name ? { address: normalizeAddress(address), name } : { address: normalizeAddress(address) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Bodies

function decodeTransfer(body: Buffer, encoding: string | undefined): Buffer {
  const enc = (encoding ?? '7bit').trim().toLowerCase();
  if (enc === 'base64') return Buffer.from(latin1(body).replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQuotedPrintable(latin1(body));
  return body;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Plain text from HTML: no markup, scripts or styles survive; block elements become line breaks. */
export function htmlToText(html: string): string {
  // A single pass over the input (no backtracking regular expressions): markup is dropped, the contents of
  // script, style, head and title elements too, and an unclosed tag or comment drops the rest of the input.
  const lower = html.toLowerCase();
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    if (lower.startsWith('<!--', lt)) {
      const end = lower.indexOf('-->', lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt < 0) break;
    const tag = /^\/?([a-z][a-z0-9]*)/.exec(lower.slice(lt + 1, Math.min(gt, lt + 20)));
    const name = tag?.[1] ?? '';
    const closing = lower[lt + 1] === '/';
    i = gt + 1;
    if (!closing && SKIPPED.has(name)) {
      const end = lower.indexOf(`</${name}`, i);
      if (end < 0) break;
      const after = html.indexOf('>', end);
      if (after < 0) break;
      i = after + 1;
    } else if (name === 'br' || (closing && BLOCKS.has(name))) out += '\n';
    else if (!closing && name === 'li') out += '- ';
  }
  const decoded = out.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
  return decoded
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SKIPPED = new Set(['script', 'style', 'head', 'title']);
const BLOCKS = new Set(['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table']);

/** Removes RFC 5322 comments, such as "(work)", in one pass. */
function withoutComments(value: string): string {
  let out = '';
  let depth = 0;
  for (const c of value) {
    if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (depth === 0) out += c;
  }
  return out;
}

interface Collected {
  plain: string[];
  html: string[];
  forwarded: string[];
  attachments: MailAttachment[];
  parts: number;
}

function partText(part: Part, params: Record<string, string>): string {
  const bytes = decodeTransfer(part.body, first(part.headers, 'content-transfer-encoding'));
  return decodeCharset(bytes, params.charset).replace(/\r\n?/g, '\n');
}

function walk(part: Part, depth: number, out: Collected, limits: Required<MimeLimits>): void {
  if (++out.parts > limits.maxParts) throw new MailParseError('The message has too many parts');
  if (depth > limits.maxDepth) throw new MailParseError('The message is nested too deeply');
  const { value: type, params } = parseParams(first(part.headers, 'content-type') ?? 'text/plain');
  const disposition = parseParams(first(part.headers, 'content-disposition') ?? '');
  const fileName = decodeEncodedWords(disposition.params.filename ?? params.name ?? '').trim();
  if (type.startsWith('multipart/') && params.boundary) {
    for (const child of splitMultipart(part.body, params.boundary)) walk(splitPart(child), depth + 1, out, limits);
    return;
  }
  if (type === 'message/rfc822' && disposition.value !== 'attachment') {
    const inner = splitPart(decodeTransfer(part.body, first(part.headers, 'content-transfer-encoding')));
    const sub: Collected = { plain: [], html: [], forwarded: [], attachments: [], parts: out.parts };
    walk(inner, depth + 1, sub, limits);
    out.parts = sub.parts;
    const h = inner.headers;
    const head = [
      '---------- Forwarded message ----------',
      `From: ${decodeEncodedWords(first(h, 'from') ?? '')}`,
      `Date: ${first(h, 'date') ?? ''}`,
      `Subject: ${decodeEncodedWords(first(h, 'subject') ?? '')}`,
    ].join('\n');
    out.forwarded.push(`${head}\n\n${sub.plain.join('\n\n') || sub.html.map(htmlToText).join('\n\n')}`.trim(), ...sub.forwarded);
    out.attachments.push(...sub.attachments);
    return;
  }
  const inline = disposition.value !== 'attachment' && !fileName;
  if (inline && type === 'text/plain') out.plain.push(partText(part, params));
  else if (inline && type === 'text/html') out.html.push(partText(part, params));
  else {
    const content = decodeTransfer(part.body, first(part.headers, 'content-transfer-encoding'));
    out.attachments.push({ fileName: fileName || 'attachment', contentType: type, size: content.length, content });
  }
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  if (boundary.length > 200) throw new MailParseError('The multipart boundary is too long');
  const s = latin1(body);
  const delimiter = `--${boundary}`;
  const out: Buffer[] = [];
  let pos = 0;
  let start = -1;
  while (pos <= s.length) {
    const at = s.indexOf(delimiter, pos);
    if (at < 0) break;
    // A delimiter only counts at the start of a line.
    if (at > 0 && s[at - 1] !== '\n') {
      pos = at + delimiter.length;
      continue;
    }
    if (start >= 0) {
      const end = at > 0 && s[at - 2] === '\r' ? at - 2 : at - 1;
      out.push(body.subarray(start, Math.max(start, end)));
    }
    const after = at + delimiter.length;
    if (s.startsWith('--', after)) return out;
    const eol = s.indexOf('\n', after);
    if (eol < 0) break;
    start = eol + 1;
    pos = start;
  }
  // No closing delimiter: keep what was found, including the last part.
  if (start >= 0 && start < s.length) out.push(body.subarray(start));
  return out;
}

/** Parses a raw RFC 5322 message. Throws MailParseError when there is no header block at all. */
export function parseMail(raw: Buffer, limits: MimeLimits = {}): ParsedMail {
  const lim = { maxDepth: limits.maxDepth ?? 10, maxParts: limits.maxParts ?? 200 };
  const top = splitPart(raw);
  if (!top.headers.size) throw new MailParseError('This is not an email message: there are no headers');
  const collected: Collected = { plain: [], html: [], forwarded: [], attachments: [], parts: 0 };
  walk(top, 0, collected, lim);
  const h = top.headers;
  const text = [collected.plain.length ? collected.plain.join('\n\n') : collected.html.map(htmlToText).join('\n\n'), ...collected.forwarded]
    .map((t) => t.trim())
    .filter(Boolean)
    .join('\n\n');
  const dateValue = first(h, 'date');
  const date = dateValue ? new Date(dateValue) : null;
  return {
    headers: new Map([...h].map(([k, v]) => [k, v.map(decodeEncodedWords)])),
    from: parseAddressList(first(h, 'from'))[0] ?? null,
    to: [...parseAddressList(first(h, 'to')), ...parseAddressList(first(h, 'cc'))],
    subject: decodeEncodedWords(first(h, 'subject') ?? '').trim(),
    messageId: parseMessageIds(first(h, 'message-id'))[0] ?? null,
    inReplyTo: parseMessageIds(first(h, 'in-reply-to')),
    references: parseMessageIds(first(h, 'references')),
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    text,
    attachments: collected.attachments,
  };
}
