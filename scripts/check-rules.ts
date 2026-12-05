// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the hard rules from AGENTS.md across the whole repository: `npm run regels`.
// Goes through every file git knows (including new files that are not committed yet, but nothing from .gitignore)
// and exits with code 1 if anything is wrong. Also runs in CI as the job `regels`.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Violation } from './rules.ts';
import {
  checkLockfile,
  checkManifest,
  checkRelativeImports,
  checkSpdx,
  checkTypeScriptSyntax,
  matchesWorkspace,
  needsSpdx,
} from './rules.ts';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (file: string): string => readFileSync(join(root, file), 'utf8');

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file.length > 0 && existsSync(join(root, file)));

const violations: Violation[] = [];

// Rule 1: only the project's own workspaces, no packages from npm.
const rootManifest = JSON.parse(read('package.json')) as { workspaces?: string[] };
const workspacePatterns = rootManifest.workspaces ?? [];
const workspacePaths = new Set<string>();
const workspaceNames = new Set<string>();
for (const file of files) {
  if (!file.endsWith('/package.json')) continue;
  const dir = file.slice(0, -'/package.json'.length);
  if (!workspacePatterns.some((pattern) => matchesWorkspace(dir, pattern))) continue;
  workspacePaths.add(dir);
  const name = (JSON.parse(read(file)) as { name?: unknown }).name;
  if (typeof name === 'string') workspaceNames.add(name);
}
for (const file of files) {
  if (file === 'package.json' || file.endsWith('/package.json')) {
    violations.push(...checkManifest(file, JSON.parse(read(file)) as Record<string, unknown>, workspaceNames));
  }
  if (file === 'package-lock.json' || file.endsWith('/package-lock.json')) {
    violations.push(...checkLockfile(file, JSON.parse(read(file)) as Record<string, unknown>, workspacePaths));
  }
  if (file.endsWith('/yarn.lock') || file === 'yarn.lock' || file.endsWith('pnpm-lock.yaml')) {
    violations.push({ file, message: 'lockfile of another package manager; Servry uses npm workspaces without dependencies' });
  }
}

// Rules 2 and 3: per source file.
let checked = 0;
for (const file of files) {
  const isTs = file.endsWith('.ts');
  const isJs = /\.(js|mjs|cjs)$/.test(file);
  const spdx = needsSpdx(file);
  if (!isTs && !isJs && !spdx) continue;
  checked++;
  const text = read(file);
  if (spdx) violations.push(...checkSpdx(file, text));
  if (isTs) violations.push(...checkTypeScriptSyntax(file, text));
  if (isTs || isJs) violations.push(...checkRelativeImports(file, text));
}

if (violations.length === 0) {
  console.log(`Rules check: no violations (${checked} source files and ${workspacePaths.size} workspaces checked).`);
} else {
  console.error(`Rules check: ${violations.length} violation${violations.length === 1 ? '' : 's'} of the hard requirements in AGENTS.md\n`);
  for (const v of violations) {
    console.error(`  ${v.file}${v.line ? `:${v.line}` : ''}  ${v.message}`);
  }
  process.exitCode = 1;
}
