// SPDX-License-Identifier: AGPL-3.0-or-later
// Building outgoing email (RFC 5322): headers with RFC 2047 encoded words, a UTF-8 text body in
// quoted-printable, and a Message-ID. Header values are checked, so user input cannot add headers.

import { randomUUID } from 'node:crypto';
import { ValidationError } from '../errors.ts';

export interface Address {
  address: string;
  name?: string;
}

export interface OutgoingMail {
  from: Address;
  to: Address[];
  replyTo?: Address;
  subject: string;
  text: string;
  /** Without angle brackets; generated when left out. */
  messageId?: string;
  /** Message-IDs without angle brackets. */
  inReplyTo?: string;
  references?: string[];
  /** Extra headers, for example Auto-Submitted. Names and values are checked. */
  headers?: Record<string, string>;
  date?: Date;
}

// A practical subset of RFC 5321 mailbox syntax: no quoted local parts, no comments, no IP literals.
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && ADDRESS.test(value);
}

/** Normalised for comparison: trimmed and in lower case. */
export const normalizeAddress = (value: string): string => value.trim().toLowerCase();

function checkAddress(a: Address, field: string): void {
  if (!isEmailAddress(a.address)) throw new ValidationError(`Invalid email address in ${field}`);
}

const MSG_ID = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,200}@[A-Za-z0-9.-]{1,253}$/;

/** A Message-ID (without brackets) whose right-hand side is the domain of the sender. */
export function newMessageId(fromAddress: string): string {
  const domain = fromAddress.split('@')[1] ?? 'servry.invalid';
  return `${randomUUID()}@${domain}`;
}

/** RFC 2047 encoded words (B encoding, UTF-8) when the text is not plain printable ASCII. */
export function encodeHeaderText(text: string): string {
  const clean = text.replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(clean) && !/=\?/.test(clean)) return clean;
  // Each encoded word may be at most 75 characters; split on whole code points so no character is cut in two.
  const words: string[] = [];
  let chunk = '';
  for (const ch of clean) {
    if (Buffer.byteLength(chunk + ch) > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/** A display name: a quoted string when it is ASCII, otherwise encoded words. */
export function formatAddress(a: Address): string {
  const name = (a.name ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!name) return a.address;
  if (/^[\x20-\x7e]*$/.test(name)) return `"${name.replace(/(["\\])/g, '\\$1')}" <${a.address}>`;
  return `${encodeHeaderText(name)} <${a.address}>`;
}

/** Quoted-printable (RFC 2045) with CRLF line ends and soft breaks at 76 characters. */
export function encodeQuotedPrintable(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines
    .map((line) => {
      const bytes = Buffer.from(line, 'utf8');
      let out = '';
      let current = '';
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        const last = i === bytes.length - 1;
        let enc: string;
        if ((b === 0x20 || b === 0x09) && !last) enc = String.fromCharCode(b);
        else if (b >= 33 && b <= 126 && b !== 61) enc = String.fromCharCode(b);
        else enc = `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
        if (current.length + enc.length > 75) {
          out += `${current}=\r\n`;
          current = '';
        }
        current += enc;
      }
      return out + current;
    })
    .join('\r\n');
}

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const RESERVED = new Set(['from', 'to', 'cc', 'bcc', 'reply-to', 'subject', 'date', 'message-id', 'in-reply-to', 'references', 'mime-version', 'content-type', 'content-transfer-encoding']);

/** The complete message, ready for DATA (before dot-stuffing), with CRLF line ends. */
export function buildMessage(mail: OutgoingMail): { raw: string; messageId: string } {
  checkAddress(mail.from, 'from');
  if (!mail.to.length) throw new ValidationError('A message needs at least one recipient');
  mail.to.forEach((a) => checkAddress(a, 'to'));
  if (mail.replyTo) checkAddress(mail.replyTo, 'reply-to');
  const messageId = mail.messageId ?? newMessageId(mail.from.address);
  const ids = [messageId, mail.inReplyTo, ...(mail.references ?? [])].filter((v): v is string => v !== undefined);
  if (ids.some((id) => !MSG_ID.test(id))) throw new ValidationError('Invalid Message-ID');
  const headers: string[] = [
    `From: ${formatAddress(mail.from)}`,
    `To: ${mail.to.map(formatAddress).join(', ')}`,
  ];
  if (mail.replyTo) headers.push(`Reply-To: ${formatAddress(mail.replyTo)}`);
  headers.push(`Subject: ${encodeHeaderText(mail.subject)}`, `Date: ${(mail.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${messageId}>`);
  if (mail.inReplyTo) headers.push(`In-Reply-To: <${mail.inReplyTo}>`);
  const refs = [...new Set(mail.references ?? [])];
  if (refs.length) headers.push(`References: ${refs.map((r) => `<${r}>`).join('\r\n ')}`);
  for (const [name, value] of Object.entries(mail.headers ?? {})) {
    if (!HEADER_NAME.test(name) || RESERVED.has(name.toLowerCase())) throw new ValidationError(`Header '${name.slice(0, 64)}' cannot be set`);
    headers.push(`${name}: ${encodeHeaderText(value)}`);
  }
  headers.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable');
  return { raw: `${headers.join('\r\n')}\r\n\r\n${encodeQuotedPrintable(mail.text)}\r\n`, messageId };
}
