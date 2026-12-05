// SPDX-License-Identifier: AGPL-3.0-or-later
// Prepares a release pull request (T28):
//
//   npm run release:prepare -- <version> [--chart <chart-version>] [--date YYYY-MM-DD] [--dry-run]
//
// Sets the product version everywhere (lockstep), sets appVersion and bumps the chart version, bundles the files
// in changes/ into a new CHANGELOG.md section and deletes them. Every check runs before anything is written, so a
// failing check changes nothing. With --dry-run it only prints what it would change. See docs/releasing.md.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHANGELOG_FILE,
  CHART_FILE,
  chartField,
  compareSemver,
  currentVersion,
  formatSemver,
  insertSection,
  parseProductVersion,
  parseSemver,
  readChangeFiles,
  renderSection,
  setChartField,
  workspaceManifests,
} from './release-lib.ts';

export interface PrepareOptions {
  version: string;
  chart?: string;
  date?: string;
  dryRun?: boolean;
}

export interface PreparePlan {
  version: string;
  chartVersion: string;
  writes: Map<string, string>;
  deletes: string[];
  section: string;
}

export class ReleaseError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join('\n'));
    this.problems = problems;
  }
}

const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

/** Works out every change for the release without writing anything. Throws ReleaseError when a check fails. */
export function planRelease(root: string, options: PrepareOptions): PreparePlan {
  const problems: string[] = [];
  const read = (file: string): string => readFileSync(join(root, file), 'utf8');

  const version = options.version.replace(/^v/, '');
  const next = parseProductVersion(version);
  const currentText = currentVersion(root);
  const current = parseSemver(currentText);
  if (!next) problems.push(`'${options.version}' is not a SemVer 2.0 version without build metadata, e.g. 1.0.0 or 1.0.0-alpha.1`);
  else if (current && compareSemver(next, current) <= 0) problems.push(`${version} is not higher than the current version ${currentText}`);

  const date = options.date ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) problems.push(`'${date}' is not a date (YYYY-MM-DD)`);

  const chart = read(CHART_FILE);
  const chartCurrentText = chartField(chart, 'version') ?? '';
  const chartCurrent = parseSemver(chartCurrentText);
  let chartVersion = '';
  if (!chartCurrent) problems.push(`${CHART_FILE}: version '${chartCurrentText}' is not SemVer`);
  if (options.chart !== undefined) {
    const wanted = parseProductVersion(options.chart);
    if (!wanted) problems.push(`--chart '${options.chart}' is not a SemVer 2.0 version`);
    else if (chartCurrent && compareSemver(wanted, chartCurrent) <= 0) problems.push(`--chart ${options.chart} is not higher than the current chart version ${chartCurrentText}`);
    else chartVersion = formatSemver(wanted);
  } else if (chartCurrent) {
    chartVersion = chartCurrent.prerelease.length
      ? `${chartCurrent.major}.${chartCurrent.minor}.${chartCurrent.patch}`
      : `${chartCurrent.major}.${chartCurrent.minor}.${chartCurrent.patch + 1}`;
  }

  const { entries, errors } = readChangeFiles(root);
  problems.push(...errors);
  if (!entries.length && !errors.length) problems.push('changes/ has no change files: there is nothing to release');

  let changelog = '';
  try {
    changelog = read(CHANGELOG_FILE);
    if (new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'm').test(changelog)) {
      problems.push(`${CHANGELOG_FILE} already has a section for ${version}`);
    }
  } catch {
    problems.push(`${CHANGELOG_FILE} is missing`);
  }

  const section = next ? renderSection(version, date, entries) : '';
  const writes = new Map<string, string>();
  if (!problems.length) {
    try {
      writes.set(CHANGELOG_FILE, insertSection(changelog, section));
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  if (problems.length) throw new ReleaseError(problems);

  // Product version, lockstep: root and workspace manifests, their dependencies on each other, and the lockfile.
  const manifests = ['package.json', ...workspaceManifests(root)];
  const names = new Set<string>();
  for (const file of manifests.slice(1)) {
    const name = (JSON.parse(read(file)) as { name?: unknown }).name;
    if (typeof name === 'string') names.add(name);
  }
  const bump = (entry: Record<string, any>): void => {
    if ('version' in entry) entry.version = version;
    for (const deps of [entry.dependencies, entry.devDependencies, entry.peerDependencies, entry.optionalDependencies]) {
      if (!deps || typeof deps !== 'object') continue;
      for (const dep of Object.keys(deps)) if (names.has(dep)) deps[dep] = version;
    }
  };
  for (const file of manifests) {
    const manifest = JSON.parse(read(file)) as Record<string, any>;
    manifest.version = version;
    bump(manifest);
    writes.set(file, json(manifest));
  }
  const lock = JSON.parse(read('package-lock.json')) as Record<string, any>;
  lock.version = version;
  for (const entry of Object.values<Record<string, any>>(lock.packages ?? {})) {
    if (!entry.link) bump(entry);
  }
  writes.set('package-lock.json', json(lock));

  let newChart = setChartField(chart, 'appVersion', version, true);
  newChart = setChartField(newChart, 'version', chartVersion, false);
  writes.set(CHART_FILE, newChart);

  return { version, chartVersion, writes, deletes: entries.map((e) => e.file), section };
}

/** Writes the plan to disk. */
export function applyPlan(root: string, plan: PreparePlan): void {
  for (const [file, content] of plan.writes) writeFileSync(join(root, file), content);
  for (const file of plan.deletes) rmSync(join(root, file));
}

export function parseArgs(argv: string[]): PrepareOptions {
  const options: Partial<PrepareOptions> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--chart' || arg === '--date') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new ReleaseError([`${arg} needs a value`]);
      options[arg === '--chart' ? 'chart' : 'date'] = value;
    } else if (arg.startsWith('--')) throw new ReleaseError([`unknown option ${arg}`]);
    else if (options.version === undefined) options.version = arg;
    else throw new ReleaseError([`unexpected argument ${arg}`]);
  }
  if (!options.version) throw new ReleaseError(['usage: npm run release:prepare -- <version> [--chart <chart-version>] [--date YYYY-MM-DD] [--dry-run]']);
  return options as PrepareOptions;
}

export function main(root: string, argv: string[], out: (line: string) => void = console.log): number {
  try {
    const options = parseArgs(argv);
    const plan = planRelease(root, options);
    const verb = options.dryRun ? 'Would' : 'Will';
    out(`${verb} prepare release ${plan.version} (chart ${plan.chartVersion}).`);
    for (const file of plan.writes.keys()) out(`  update ${file}`);
    for (const file of plan.deletes) out(`  delete ${file}`);
    out('');
    out(`New ${CHANGELOG_FILE} section:`);
    out('');
    out(plan.section);
    if (options.dryRun) {
      out('Dry run: nothing was changed.');
      return 0;
    }
    applyPlan(root, plan);
    out(`Done. Commit the changes in a pull request titled "Release ${plan.version}". After it merges, tag the merge commit v${plan.version}.`);
    return 0;
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    console.error('release:prepare failed; nothing was changed:');
    for (const problem of error.problems) console.error(`  - ${problem}`);
    return 1;
  }
}

if (import.meta.main) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  process.exitCode = main(root, process.argv.slice(2));
}
