// SPDX-License-Identifier: AGPL-3.0-or-later
// The `changelog` check on pull requests (T28):
//
//   node scripts/changelog-check.ts --base <git-ref> [--skip]
//
// A pull request that changes packages/, apps/, deploy/ or the Containerfile must add at least one valid file to
// changes/ (see changes/README.md). --skip (the `no-changelog` label) waives that requirement, but every file in
// changes/ is always validated.

import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGES_DIR, isChangeFile, readChangeFiles } from './release-lib.ts';

export interface ChangedFile {
  status: string;
  path: string;
}

/** Does a change to this path need a change file? */
export function needsChangeFile(path: string): boolean {
  return /^(packages|apps|deploy)\//.test(path) || path === 'Containerfile';
}

export function evaluate(changed: ChangedFile[], skip: boolean, validationErrors: string[]): string[] {
  const problems = [...validationErrors];
  const relevant = changed.filter((f) => needsChangeFile(f.path));
  const prefix = `${CHANGES_DIR}/`;
  const added = changed.filter((f) => {
    const name = f.path.slice(prefix.length);
    return f.status === 'A' && f.path.startsWith(prefix) && !name.includes('/') && isChangeFile(name);
  });
  const addedValid = added.filter((f) => !validationErrors.some((e) => e.startsWith(`${f.path}:`)));
  if (relevant.length && !addedValid.length && !skip) {
    problems.push(
      `this pull request changes ${relevant.slice(0, 3).map((f) => f.path).join(', ')}${relevant.length > 3 ? ', ...' : ''} ` +
        `but adds no valid file to ${CHANGES_DIR}/. Add one (see ${CHANGES_DIR}/README.md), or ask a maintainer for the 'no-changelog' label.`,
    );
  }
  return problems;
}

export function changedFiles(root: string, base: string): ChangedFile[] {
  const out = execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', `${base}...HEAD`], { cwd: root, encoding: 'utf8' });
  const parts = out.split('\0').filter(Boolean);
  const files: ChangedFile[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i][0], path: parts[i + 1] });
  return files;
}

export function main(root: string, argv: string[]): number {
  let base: string | undefined;
  let skip = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') base = argv[++i];
    else if (argv[i] === '--skip') skip = true;
    else {
      console.error(`changelog-check: unknown argument ${argv[i]}`);
      return 2;
    }
  }
  const { entries, errors } = readChangeFiles(root);
  const changed = base ? changedFiles(root, base) : [];
  const problems = evaluate(changed, skip, errors);
  if (problems.length) {
    console.error('changelog check failed:');
    for (const p of problems) console.error(`  - ${p}`);
    return 1;
  }
  console.log(`changelog check passed: ${entries.length} valid change file(s)${skip ? '; no-changelog label set' : ''}${base ? '' : ' (no --base: validation only)'}.`);
  return 0;
}

if (import.meta.main) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  process.exitCode = main(root, process.argv.slice(2));
}
