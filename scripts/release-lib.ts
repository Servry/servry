// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared logic for the release scripts (T28): SemVer, the version files, change files and CHANGELOG.md.
// Everything works on a repository root that is passed in, so the tests can run on a temporary copy.
// See docs/releasing.md for the release policy.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const REPOSITORY_URL = 'https://github.com/Servry/servry';
export const CHART_FILE = 'deploy/helm/servry/Chart.yaml';
export const CHANGES_DIR = 'changes';
export const CHANGELOG_FILE = 'CHANGELOG.md';

// ---------------------------------------------------------------------------------------------------
// SemVer 2.0

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  build: string;
}

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** Parses a SemVer 2.0 version (without a leading `v`). Returns undefined when it is not valid. */
export function parseSemver(text: string): SemVer | undefined {
  const m = SEMVER.exec(text);
  if (!m) return undefined;
  const parts = [m[1], m[2], m[3]].map(Number);
  if (parts.some((n) => !Number.isSafeInteger(n))) return undefined;
  return { major: parts[0], minor: parts[1], patch: parts[2], prerelease: m[4] ? m[4].split('.') : [], build: m[5] ?? '' };
}

/** Compares two versions by SemVer precedence: negative when a < b, 0 when equal, positive when a > b. */
export function compareSemver(a: SemVer, b: SemVer): number {
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (!a.prerelease.length || !b.prerelease.length) return b.prerelease.length - a.prerelease.length;
  const n = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < n; i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) - Number(y);
    if (xn) return -1;
    if (yn) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function formatSemver(v: SemVer): string {
  let s = `${v.major}.${v.minor}.${v.patch}`;
  if (v.prerelease.length) s += `-${v.prerelease.join('.')}`;
  if (v.build) s += `+${v.build}`;
  return s;
}

/** Product versions are plain SemVer without build metadata, so a tag maps to exactly one version. */
export function parseProductVersion(text: string): SemVer | undefined {
  const v = parseSemver(text);
  return v && !v.build ? v : undefined;
}

// ---------------------------------------------------------------------------------------------------
// Version files

export interface VersionFile {
  file: string;
  /** Where in the file, for messages, e.g. `version` or `dependencies.@servry/core`. */
  field: string;
  value: string | undefined;
}

const readText = (root: string, file: string): string => readFileSync(join(root, file), 'utf8');
const readJson = (root: string, file: string): Record<string, any> => JSON.parse(readText(root, file));

/** The workspace manifests (`packages/*` and `apps/*`), sorted, relative to the root. */
export function workspaceManifests(root: string): string[] {
  const result: string[] = [];
  for (const group of ['packages', 'apps']) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const file = `${group}/${name}/package.json`;
      if (statSync(join(dir, name)).isDirectory() && existsSync(join(root, file))) result.push(file);
    }
  }
  return result;
}

/** Reads a top-level scalar from Chart.yaml (`version`, `appVersion`), without quotes. */
export function chartField(chart: string, field: string): string | undefined {
  const m = new RegExp(`^${field}:[ \\t]*(.*?)[ \\t]*$`, 'm').exec(chart);
  if (!m) return undefined;
  return m[1].replace(/^(["'])(.*)\1$/, '$2');
}

export function setChartField(chart: string, field: string, value: string, quote: boolean): string {
  const re = new RegExp(`^${field}:[ \\t]*.*$`, 'm');
  if (!re.test(chart)) throw new Error(`${CHART_FILE} has no ${field}`);
  return chart.replace(re, `${field}: ${quote ? `"${value}"` : value}`);
}

/** Every place that carries the product version (lockstep), as found in the repository. */
export function productVersionFields(root: string): VersionFile[] {
  const fields: VersionFile[] = [];
  const workspaces = workspaceManifests(root);
  const names = new Set<string>();
  for (const file of ['package.json', ...workspaces]) {
    const manifest = readJson(root, file);
    if (file !== 'package.json' && typeof manifest.name === 'string') names.add(manifest.name);
    fields.push({ file, field: 'version', value: manifest.version });
  }
  for (const file of workspaces) {
    const manifest = readJson(root, file);
    for (const [dep, spec] of internalDependencies(manifest, names)) {
      fields.push({ file, field: `dependencies.${dep}`, value: spec });
    }
  }
  const lock = readJson(root, 'package-lock.json');
  fields.push({ file: 'package-lock.json', field: 'version', value: lock.version });
  for (const [path, entry] of Object.entries<Record<string, any>>(lock.packages ?? {})) {
    if (entry.link) continue;
    fields.push({ file: 'package-lock.json', field: `packages["${path}"].version`, value: entry.version });
    for (const [dep, spec] of internalDependencies(entry, names)) {
      fields.push({ file: 'package-lock.json', field: `packages["${path}"].dependencies.${dep}`, value: spec });
    }
  }
  fields.push({ file: CHART_FILE, field: 'appVersion', value: chartField(readText(root, CHART_FILE), 'appVersion') });
  return fields;
}

function internalDependencies(manifest: Record<string, any>, names: Set<string>): [string, string][] {
  const deps = manifest.dependencies;
  if (!deps || typeof deps !== 'object') return [];
  return Object.entries<string>(deps).filter(([name]) => names.has(name));
}

/** The current product version: the version in the root package.json. */
export function currentVersion(root: string): string {
  return String(readJson(root, 'package.json').version);
}

// ---------------------------------------------------------------------------------------------------
// Change files

export const CHANGE_TYPES = ['added', 'changed', 'deprecated', 'removed', 'fixed', 'security'] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

const SECTION_TITLES: Record<ChangeType, string> = {
  added: 'Added',
  changed: 'Changed',
  deprecated: 'Deprecated',
  removed: 'Removed',
  fixed: 'Fixed',
  security: 'Security',
};

export interface ChangeEntry {
  file: string;
  type: ChangeType;
  pr: number;
  breaking: boolean;
  text: string;
}

export type ParseResult = { ok: true; entry: ChangeEntry } | { ok: false; errors: string[] };

/** Is this file in `changes/` a change file (as opposed to the README)? */
export function isChangeFile(name: string): boolean {
  return name.endsWith('.md') && name.toLowerCase() !== 'readme.md';
}

/**
 * Parses a change file: YAML front matter with `type`, `pr` and optional `breaking`, then the text.
 * Only this small subset of YAML is accepted (`key: value`, comments after `#`), so mistakes show up early.
 */
export function parseChangeFile(file: string, content: string): ParseResult {
  const errors: string[] = [];
  const text = content.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text);
  if (!m) return { ok: false, errors: [`${file}: must start with front matter between two '---' lines`] };
  const fields = new Map<string, string>();
  for (const [i, raw] of m[1].split('\n').entries()) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '').trim();
    if (!line) continue;
    const kv = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!kv) {
      errors.push(`${file}: front matter line ${i + 2} is not 'key: value'`);
      continue;
    }
    if (fields.has(kv[1])) errors.push(`${file}: '${kv[1]}' appears more than once`);
    fields.set(kv[1], kv[2].replace(/^(["'])(.*)\1$/, '$2'));
  }
  for (const key of fields.keys()) {
    if (!['type', 'pr', 'breaking'].includes(key)) errors.push(`${file}: unknown field '${key}' (allowed: type, pr, breaking)`);
  }
  const type = fields.get('type');
  if (!type) errors.push(`${file}: 'type' is missing (one of ${CHANGE_TYPES.join(', ')})`);
  else if (!(CHANGE_TYPES as readonly string[]).includes(type)) errors.push(`${file}: type '${type}' is not one of ${CHANGE_TYPES.join(', ')}`);
  const prText = fields.get('pr');
  const pr = Number(prText);
  if (!prText) errors.push(`${file}: 'pr' is missing (the pull request number)`);
  else if (!/^[1-9]\d*$/.test(prText) || !Number.isSafeInteger(pr)) errors.push(`${file}: pr '${prText}' is not a pull request number`);
  const breakingText = fields.get('breaking') ?? 'false';
  if (breakingText !== 'true' && breakingText !== 'false') errors.push(`${file}: breaking must be true or false`);
  const body = m[2].trim();
  if (!body) errors.push(`${file}: the description below the front matter is empty`);
  if (/^#{1,6}\s/m.test(body)) errors.push(`${file}: the description must not contain headings; it becomes a list item`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, entry: { file, type: type as ChangeType, pr, breaking: breakingText === 'true', text: body } };
}

/** Reads and validates every change file in `changes/`. */
export function readChangeFiles(root: string): { entries: ChangeEntry[]; errors: string[] } {
  const dir = join(root, CHANGES_DIR);
  const entries: ChangeEntry[] = [];
  const errors: string[] = [];
  if (!existsSync(dir)) return { entries, errors };
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (!statSync(path).isFile()) continue;
    if (!isChangeFile(name)) {
      if (name.toLowerCase() !== 'readme.md') errors.push(`${CHANGES_DIR}/${name}: change files end in .md`);
      continue;
    }
    const result = parseChangeFile(`${CHANGES_DIR}/${name}`, readFileSync(path, 'utf8'));
    if (result.ok) entries.push(result.entry);
    else errors.push(...result.errors);
  }
  return { entries, errors };
}

// ---------------------------------------------------------------------------------------------------
// CHANGELOG.md

function listItem(text: string, pr: number, prefix = ''): string {
  const lines = `${prefix}${text} ([#${pr}](${REPOSITORY_URL}/pull/${pr}))`.split('\n');
  return lines.map((line, i) => (i === 0 ? `- ${line}` : line ? `  ${line}` : '')).join('\n');
}

/** Renders the CHANGELOG.md section for a release: "Upgrade notes" first, then the Keep a Changelog groups. */
export function renderSection(version: string, date: string, entries: ChangeEntry[]): string {
  const sorted = [...entries].sort((a, b) => a.pr - b.pr || a.file.localeCompare(b.file));
  const out = [`## [${version}] - ${date}`];
  const breaking = sorted.filter((e) => e.breaking);
  if (breaking.length) out.push('', '### Upgrade notes', '', ...breaking.map((e) => listItem(e.text, e.pr)));
  for (const type of CHANGE_TYPES) {
    const group = sorted.filter((e) => e.type === type);
    if (!group.length) continue;
    out.push('', `### ${SECTION_TITLES[type]}`, '', ...group.map((e) => listItem(e.text, e.pr, e.breaking ? '**Breaking:** ' : '')));
  }
  return out.join('\n') + '\n';
}

const RELEASE_HEADING = /^## \[(?!Unreleased\])[^\]]+\]/m;

/** Inserts a release section above the newest release, below the "Unreleased" part. */
export function insertSection(changelog: string, section: string): string {
  if (!/^## \[Unreleased\]/m.test(changelog)) throw new Error(`${CHANGELOG_FILE} has no '## [Unreleased]' heading`);
  const m = RELEASE_HEADING.exec(changelog);
  if (!m) return changelog.replace(/\n*$/, '\n\n') + section;
  return changelog.slice(0, m.index) + section + '\n' + changelog.slice(m.index);
}

/** The section of a release in CHANGELOG.md, without its heading line; undefined when there is none. */
export function extractSection(changelog: string, version: string): string | undefined {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return undefined;
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## ['));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim() + '\n';
}

// ---------------------------------------------------------------------------------------------------
// Tags

/** Parses `vX.Y.Z` tags; other tags are ignored. */
export function releaseVersionsFromTags(tags: string[]): SemVer[] {
  const out: SemVer[] = [];
  for (const tag of tags) {
    if (!tag.startsWith('v')) continue;
    const v = parseProductVersion(tag.slice(1));
    if (v) out.push(v);
  }
  return out;
}

/**
 * Container image tags for a release. Pre-releases get only the full version. A stable release gets `X.Y.Z`,
 * plus `X.Y`, `X` and `latest` only when it is the highest stable release in that line, so a patch for an
 * older line never moves the tags of a newer one.
 */
export function imageTags(version: string, existingTags: string[]): string[] {
  const v = parseProductVersion(version);
  if (!v) throw new Error(`not a release version: ${version}`);
  if (v.prerelease.length) return [version];
  const stable = releaseVersionsFromTags(existingTags).filter((t) => !t.prerelease.length);
  const highest = (filter: (t: SemVer) => boolean): boolean =>
    stable.filter(filter).every((t) => compareSemver(t, v) <= 0);
  const tags = [version];
  if (highest((t) => t.major === v.major && t.minor === v.minor)) tags.push(`${v.major}.${v.minor}`);
  if (highest((t) => t.major === v.major)) tags.push(`${v.major}`);
  if (highest(() => true)) tags.push('latest');
  return tags;
}

/** The newest release tag lower than this version, for the upgrade test; undefined when there is none. */
export function previousReleaseTag(version: string, existingTags: string[]): string | undefined {
  const v = parseProductVersion(version);
  if (!v) throw new Error(`not a release version: ${version}`);
  const lower = releaseVersionsFromTags(existingTags)
    .filter((t) => compareSemver(t, v) < 0)
    .sort(compareSemver);
  const last = lower.at(-1);
  return last ? `v${formatSemver(last)}` : undefined;
}
