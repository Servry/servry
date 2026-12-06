// SPDX-License-Identifier: AGPL-3.0-or-later
// Attachments on any record (T22). Access follows the parent record: whoever may read the parent may list and
// download its attachments; whoever may update the parent may add and remove them. The parent is always checked
// through RecordService and the policy engine, so a record the user may not see is "not found", attachments included.

import { createHash, randomUUID } from 'node:crypto';
import type { Platform, Route } from '../platform.ts';
import type { Row } from '../schema.ts';
import type { Subject } from '../access/compile.ts';
import { SYSTEM_SUBJECT } from '../access/engine.ts';
import { ForbiddenError, NotFoundError, ServryError, ValidationError } from '../errors.ts';
import { log } from '../otel/log.ts';
import type { AttachmentsConfig } from './store.ts';

export interface AttachmentInfo {
  id: string;
  parent_table: string;
  parent_id: string;
  file_name: string;
  content_type: string;
  size: number;
  sha256: string;
  created_at: string;
  created_by: string | null;
  url: string;
}

const MAX_NAME = 255;

/** A file name without folders, control characters or characters that break headers. */
export function cleanFileName(raw: string | null): string {
  const base = String(raw ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim();
  if (!base || base === '.' || base === '..') throw new ValidationError("Give the file name in the 'name' query parameter");
  return base.length > MAX_NAME ? base.slice(0, MAX_NAME) : base;
}

/** type/subtype only; anything else is stored as application/octet-stream. */
export function cleanContentType(raw: string | undefined): string {
  const t = String(raw ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(t) ? t : 'application/octet-stream';
}

/** RFC 6266: an ASCII fallback plus the exact name in UTF-8. */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/[\\"]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

function present(row: Row): AttachmentInfo {
  return {
    id: String(row.id),
    parent_table: String(row.parent_table),
    parent_id: String(row.parent_id),
    file_name: String(row.file_name),
    content_type: String(row.content_type ?? 'application/octet-stream'),
    size: Number(row.size ?? 0),
    sha256: String(row.sha256 ?? ''),
    created_at: String(row.created_at),
    created_by: row.created_by ? String(row.created_by) : null,
    url: `/api/attachments/${encodeURIComponent(String(row.id))}/content`,
  };
}

/** The parent, read as the user: throws NotFound when it does not exist or may not be read. */
async function readableParent(p: Platform, s: Subject, table: string, id: string): Promise<void> {
  if (table === 'attachment' || !p.schema.has(table)) throw new NotFoundError(`Unknown table '${table}'`);
  await p.records.get(s, table, id);
}

async function mayChange(p: Platform, s: Subject, table: string, id: string): Promise<void> {
  await readableParent(p, s, table, id);
  const row = (await p.records.load(table, id))!;
  if (!s.system && !(await p.access.canRow(s, table, 'update', row))) {
    throw new ForbiddenError('You may not change this record, so you may not add or remove its attachments');
  }
}

/** The attachment row, when its parent may be read. */
async function loadAttachment(p: Platform, s: Subject, id: string): Promise<Row> {
  const row = await p.records.load('attachment', id);
  if (!row) throw new NotFoundError();
  try {
    await readableParent(p, s, String(row.parent_table), String(row.parent_id));
  } catch (err) {
    if (err instanceof NotFoundError || err instanceof ForbiddenError) throw new NotFoundError();
    throw err;
  }
  return row;
}

function storeOf(config: AttachmentsConfig | null | undefined): AttachmentsConfig {
  if (!config) throw new ServryError(503, 'Attachments are not configured on this server');
  return config;
}

export function attachmentRoutes(config: AttachmentsConfig | null | undefined): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/t/:table/:id/attachments',
      handler: async ({ platform: p, subject, params }) => {
        await readableParent(p, subject!, params.table, params.id);
        const rows = await p.records.find('attachment', { parent_table: params.table, parent_id: params.id });
        return { items: rows.map(present) };
      },
    },
    {
      method: 'POST',
      path: '/api/t/:table/:id/attachments',
      body: 'raw',
      maxBody: config?.maxBytes,
      handler: async ({ platform: p, subject, params, query, req, res, body }) => {
        const s = subject!;
        const cfg = storeOf(config);
        const fileName = cleanFileName(query.get('name'));
        await mayChange(p, s, params.table, params.id);
        const data = body as Buffer;
        if (!data.length) throw new ValidationError('The file is empty');
        const contentType = cleanContentType(req.headers['content-type']);
        const key = `att/${randomUUID()}`;
        await cfg.store.put(key, data, contentType);
        try {
          // The row is written by the system on behalf of the user (the fields are system fields), with the user as creator.
          const row = await p.store.transaction(async () => {
            const created = await p.records.create({ ...SYSTEM_SUBJECT, via: s.via }, 'attachment', {
              parent_table: params.table,
              parent_id: params.id,
              file_name: fileName,
              content_type: contentType,
              size: data.length,
              sha256: createHash('sha256').update(data).digest('hex'),
              storage_key: key,
              created_by: s.id,
              updated_by: s.id,
            });
            await p.addTimeline(params.table, params.id, 'attachment_added', s.id, {
              attachment: created.id,
              file_name: fileName,
              ...(s.via ? { via: s.via } : {}),
            });
            return created;
          });
          const stored = (await p.records.load('attachment', String(row.id)))!;
          res.writeHead(201, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          res.end(JSON.stringify(present(stored)));
        } catch (err) {
          await cfg.store.delete(key).catch(() => undefined);
          throw err;
        }
      },
    },
    {
      method: 'GET',
      path: '/api/attachments/:id',
      handler: async ({ platform: p, subject, params }) => present(await loadAttachment(p, subject!, params.id)),
    },
    {
      method: 'GET',
      path: '/api/attachments/:id/content',
      handler: async ({ platform: p, subject, params, res }) => {
        const cfg = storeOf(config);
        const row = await loadAttachment(p, subject!, params.id);
        const data = await cfg.store.get(String(row.storage_key));
        if (!data) {
          log.warn(`Attachment ${String(row.id)} has no stored contents`);
          throw new NotFoundError('The contents of this attachment are missing');
        }
        res.writeHead(200, {
          'content-type': String(row.content_type ?? 'application/octet-stream'),
          'content-length': String(data.length),
          // Always a download, never shown inline, and never interpreted as another type.
          'content-disposition': contentDisposition(String(row.file_name)),
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
          'cache-control': 'private, no-store',
          'cross-origin-resource-policy': 'same-origin',
        });
        res.end(data);
      },
    },
    {
      method: 'DELETE',
      path: '/api/attachments/:id',
      handler: async ({ platform: p, subject, params, res }) => {
        const s = subject!;
        const cfg = storeOf(config);
        const row = await loadAttachment(p, s, params.id);
        await mayChange(p, s, String(row.parent_table), String(row.parent_id));
        await p.store.transaction(async () => {
          await p.records.delete({ ...SYSTEM_SUBJECT, via: s.via }, 'attachment', String(row.id));
          await p.addTimeline(String(row.parent_table), String(row.parent_id), 'attachment_removed', s.id, {
            attachment: row.id,
            file_name: row.file_name,
            ...(s.via ? { via: s.via } : {}),
          });
        });
        // After the commit: a failed delete leaves an orphan file, never a row without contents.
        await cfg.store.delete(String(row.storage_key)).catch((err: Error) => log.warn(`Could not delete stored attachment contents: ${err.message}`));
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      },
    },
  ];
}

