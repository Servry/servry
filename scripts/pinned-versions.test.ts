// SPDX-License-Identifier: AGPL-3.0-or-later
// The installer, the Compose files and the guide pin the Servry version and chart version that people install.
// `npm run release:prepare` does not change them, so this test fails in a release pull request until they are
// moved to the new version by hand (docs/releasing.md).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');

const version = (JSON.parse(read('package.json')) as { version: string }).version;
const chart = /^version:\s*(\S+)\s*$/m.exec(read('deploy/helm/servry/Chart.yaml'))?.[1];

/** Every match of `pattern` (with one group) in the file; the file must have at least one. */
function pinned(path: string, pattern: RegExp): string[] {
  const found = [...read(path).matchAll(pattern)].map((m) => m[1]);
  assert.ok(found.length > 0, `${path}: no pinned version found for ${pattern}`);
  return found;
}

test('the installer, Compose files and .env.example pin the current Servry version', () => {
  assert.deepEqual(pinned('install.sh', /^VERSION=(\S+)$/gm), [version]);
  assert.deepEqual(new Set(pinned('install.sh', /servry\/v(\d[^/\s]*)\/install\.sh/g)), new Set([version]));
  assert.deepEqual(new Set(pinned('compose.yaml', /SERVRY_VERSION:-([^}]+)\}/g)), new Set([version]));
  assert.deepEqual(new Set(pinned('compose.connector.yaml', /SERVRY_VERSION:-([^}]+)\}/g)), new Set([version]));
  assert.deepEqual(new Set(pinned('.env.example', /^# SERVRY_VERSION=(\S+)$/gm)), new Set([version]));
});

test('the guide pins the current Servry and chart versions', () => {
  const guide = 'docs/guide/1-install.md';
  assert.deepEqual(new Set(pinned(guide, /servry\/v(\d[^/\s]*)\/install\.sh/g)), new Set([version]));
  assert.deepEqual(new Set(pinned(guide, /^\s*V=v(\S+)$/gm)), new Set([version]));
  assert.deepEqual(new Set(pinned(guide, /SERVRY_VERSION=(\d\S*?)"/g)), new Set([version]));
  assert.deepEqual(new Set(pinned(guide, /ghcr\.io\/servry\/servry:(\d\S*)/g)), new Set([version]));
  assert.deepEqual(new Set(pinned('docs/guide/agent.md', /servry\/(?:tree\/|)v(\d[^/\s]*)\//g)), new Set([version]));
  assert.deepEqual(pinned('docs/guide/agent.md', /^Version: (\S+)$/gm), [version]);
  for (const path of [guide, 'docs/guide/2-configure.md']) {
    assert.deepEqual(new Set(pinned(path, /charts\/servry --version (\S+)/g)), new Set([chart]), path);
  }
});
