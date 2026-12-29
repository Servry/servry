// SPDX-License-Identifier: AGPL-3.0-or-later
// Test server with the demo data, the TMF module and a test-only 'auditor' role with few readable fields.

import type { AddressInfo } from 'node:net';
import { Platform, SYSTEM_SUBJECT, coreModule, createServer } from '@servry/core';
import type { ServryModule } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { customerDataModule } from '@servry/customer-data';
import { tmfApiModule } from '../../src/index.ts';
import { testDb } from '../../../core/test/helpers/db.ts';

/** A test-only role that may read cases, but only a few fields: hidden fields must not appear in TMF621. */
export const auditModule: ServryModule = {
  name: 'test-audit',
  label: 'Test audit role',
  version: '0.0.0',
  dependsOn: ['case-management'],
  policies: [
    {
      id: 'test.case.auditor.read',
      description: 'Auditors see the number, subject and status of cases.',
      table: 'case',
      actions: ['read'],
      roles: ['auditor'],
      fields: { read: ['id', 'number', 'subject', 'status'] },
    },
    {
      id: 'test.account.auditor.read',
      description: 'Auditors see only the names of accounts.',
      table: 'account',
      actions: ['read'],
      roles: ['auditor'],
      fields: { read: ['id', 'name'] },
    },
    {
      id: 'test.contact.auditor.read',
      description: 'Auditors see only the names of contacts.',
      table: 'contact',
      actions: ['read'],
      roles: ['auditor'],
      fields: { read: ['id', 'name'] },
    },
    {
      id: 'test.contract.auditor.read',
      description: 'Auditors see only the names of contracts.',
      table: 'contract',
      actions: ['read'],
      roles: ['auditor'],
      fields: { read: ['id', 'name'] },
    },
  ],
};

export async function start(t: { after: (fn: () => void) => void }, opts: { events?: boolean } = {}) {
  let now = new Date('2026-11-30T10:00:00Z');
  const p = await Platform.create({
    ...(await testDb()),
    ...(opts.events ? { events: { enabled: true } } : {}),
    modules: [coreModule, customerDataModule, caseManagementModule, tmfApiModule, auditModule],
    clock: () => now,
  });
  await p.seed();
  await p.records.create(SYSTEM_SUBJECT, 'user', { id: 'u-audit', name: 'Audit Example', kind: 'staff', roles: ['auditor'] });
  const server = createServer(p, { dev: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (
    path: string,
    opts: { user?: string; method?: string; body?: unknown; type?: string } = {},
  ): Promise<{ status: number; json: any; headers: Headers }> => {
    const headers: Record<string, string> = {};
    if (opts.user) headers['x-servry-user'] = opts.user;
    if (opts.body !== undefined) headers['content-type'] = opts.type ?? 'application/json';
    const res = await fetch(base + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
  };
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  return { p, call, advance };
}

