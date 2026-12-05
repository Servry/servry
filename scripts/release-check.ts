// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks that a release tag matches the repository (T28):
//
//   node scripts/release-check.ts [--tag vX.Y.Z] [--dry-run] [--notes <file>]
//
// The tag comes from --tag or GITHUB_REF_NAME. Fails when the tag is not vX.Y.Z (SemVer), when any product
// version (root and workspace package.json, their dependencies on each other, package-lock.json, appVersion in
// Chart.yaml) differs from it, when CHANGELOG.md has no section for it, or when change files were not bundled.
// With --dry-run, leftover change files are only a warning, so a branch can be checked before a release PR.
// In GitHub Actions it writes the release facts to GITHUB_OUTPUT for the later jobs.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHANGELOG_FILE,
  CHART_FILE,
  chartField,
  extractSection,
  imageTags,
  parseProductVersion,
  previousReleaseTag,
  productVersionFields,
  readChangeFiles,
} from './release-lib.ts';

/** Until there is a previous release, the upgrade test (T29) starts from this commit on main. */
export const UPGRADE_BASELINE = 'cb0c014';

export interface CheckResult {
  problems: string[];
  warnings: string[];
  version?: string;
  chartVersion?: string;
  prerelease?: boolean;
  notes?: string;
}

export function checkRelease(root: string, tag: string, options: { dryRun?: boolean } = {}): CheckResult {
  const problems: string[] = [];
  const warnings: string[] = [];
  const m = /^v(.+)$/.exec(tag);
  const parsed = m ? parseProductVersion(m[1]) : undefined;
  if (!m || !parsed) {
    return { problems: [`tag '${tag}' is not vX.Y.Z with a SemVer 2.0 version, e.g. v1.0.0 or v1.0.0-alpha.1`], warnings };
  }
  const version = m[1];
  for (const field of productVersionFields(root)) {
    if (field.value !== version) problems.push(`${field.file} ${field.field} is '${field.value ?? '(missing)'}', expected '${version}'`);
  }
  const chartVersion = chartField(readFileSync(join(root, CHART_FILE), 'utf8'), 'version');
  let notes: string | undefined;
  try {
    notes = extractSection(readFileSync(join(root, CHANGELOG_FILE), 'utf8'), version);
    if (notes === undefined) problems.push(`${CHANGELOG_FILE} has no section '## [${version}]'; run npm run release:prepare`);
  } catch {
    problems.push(`${CHANGELOG_FILE} is missing`);
  }
  const { entries, errors } = readChangeFiles(root);
  problems.push(...errors);
  if (entries.length) {
    const message = `changes/ still has ${entries.length} change file(s) that are not in ${CHANGELOG_FILE}: ${entries.map((e) => e.file).join(', ')}`;
    (options.dryRun ? warnings : problems).push(message);
  }
  return { problems, warnings, version, chartVersion, prerelease: parsed.prerelease.length > 0, notes };
}

function gitTags(root: string): string[] {
  try {
    return execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

export function main(root: string, argv: string[], env: NodeJS.ProcessEnv = process.env): number {
  let tag = env.GITHUB_REF_NAME;
  let dryRun = false;
  let notesFile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tag') tag = argv[++i];
    else if (argv[i] === '--notes') notesFile = argv[++i];
    else if (argv[i] === '--dry-run') dryRun = true;
    else {
      console.error(`release-check: unknown argument ${argv[i]}`);
      return 2;
    }
  }
  if (!tag) {
    console.error('release-check: no tag; pass --tag vX.Y.Z or set GITHUB_REF_NAME');
    return 2;
  }
  const result = checkRelease(root, tag, { dryRun });
  for (const warning of result.warnings) console.warn(`warning: ${warning}`);
  if (result.problems.length) {
    console.error(`release-check failed for ${tag}:`);
    for (const problem of result.problems) console.error(`  - ${problem}`);
    return 1;
  }
  const tags = gitTags(root);
  const version = result.version!;
  const outputs: Record<string, string> = {
    version,
    tag,
    chart_version: result.chartVersion ?? '',
    prerelease: String(result.prerelease),
    image_tags: imageTags(version, tags).join(','),
    previous: previousReleaseTag(version, tags) ?? UPGRADE_BASELINE,
  };
  console.log(`release-check passed for ${tag}:`);
  for (const [key, value] of Object.entries(outputs)) console.log(`  ${key}=${value}`);
  if (notesFile) writeFileSync(notesFile, result.notes ?? '');
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, Object.entries(outputs).map(([k, v]) => `${k}=${v}\n`).join(''));
  }
  return 0;
}

if (import.meta.main) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  process.exitCode = main(root, process.argv.slice(2));
}
