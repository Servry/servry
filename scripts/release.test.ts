// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests for the release scripts (T28): release-lib, release-prepare, release-check and changelog-check.
// Each test works on a small fictional repository in a temporary directory.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareSemver,
  extractSection,
  imageTags,
  insertSection,
  parseChangeFile,
  parseSemver,
  previousReleaseTag,
  renderSection,
} from './release-lib.ts';
import { main as prepareMain, planRelease, ReleaseError } from './release-prepare.ts';
import { checkRelease, main as checkMain, UPGRADE_BASELINE } from './release-check.ts';
import { evaluate, main as changelogMain, needsChangeFile } from './changelog-check.ts';

const here = dirname(fileURLToPath(import.meta.url));
const json = (v: unknown): string => JSON.stringify(v, null, 2) + '\n';

function change(type: string, pr: number, text: string, breaking = false): string {
  return `---\ntype: ${type}   # a comment\npr: ${pr}\nbreaking: ${breaking}\n---\n${text}\n`;
}

/** A minimal copy of the repository layout with every file that carries a version. */
function fixture(version = '0.1.0'): string {
  const root = mkdtempSync(join(tmpdir(), 'servry-release-'));
  const write = (file: string, content: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  write('package.json', json({ name: 'servry', private: true, version, workspaces: ['packages/*', 'apps/*'] }));
  write('packages/core/package.json', json({ name: '@servry/core', version }));
  write('packages/cases/package.json', json({ name: '@servry/cases', version, dependencies: { '@servry/core': version } }));
  write('apps/server/package.json', json({ name: '@servry/server', version, private: true, dependencies: { '@servry/core': version, '@servry/cases': version } }));
  write(
    'package-lock.json',
    json({
      name: 'servry',
      version,
      lockfileVersion: 3,
      packages: {
        '': { name: 'servry', version },
        'apps/server': { name: '@servry/server', version, dependencies: { '@servry/core': version, '@servry/cases': version } },
        'node_modules/@servry/core': { resolved: 'packages/core', link: true },
        'packages/cases': { name: '@servry/cases', version, dependencies: { '@servry/core': version } },
        'packages/core': { name: '@servry/core', version },
      },
    }),
  );
  write('deploy/helm/servry/Chart.yaml', `# header\napiVersion: v2\nname: servry\nversion: 0.1.0\nappVersion: "${version}"\n`);
  write('CHANGELOG.md', `# Changelog\n\nIntro.\n\n## [Unreleased]\n\nSee changes/.\n\n## [${version}] - 2026-12-03\n\n### Added\n\n- First.\n`);
  write('changes/README.md', '# Change files\n');
  write('changes/T08-tmf621.md', change('added', 14, 'TMF621 Trouble Ticket.'));
  write('changes/fix-sla.md', change('fixed', 9, 'SLA pauses\nkeep their state.'));
  write('changes/drop-old.md', change('removed', 12, 'Remove the old `/api/x` route; use `/api/y`.', true));
  return root;
}

function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else files.set(rel, readFileSync(join(root, rel), 'utf8'));
    }
  };
  walk('');
  return files;
}

const quiet = (): void => {};

test('parseSemver and compareSemver follow SemVer 2.0 precedence', () => {
  assert.equal(parseSemver('1.0'), undefined);
  assert.equal(parseSemver('01.0.0'), undefined);
  assert.equal(parseSemver('1.0.0-'), undefined);
  assert.deepEqual(parseSemver('1.2.3-alpha.1+build.5'), { major: 1, minor: 2, patch: 3, prerelease: ['alpha', '1'], build: 'build.5' });
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '2.0.0'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(compareSemver(parseSemver(order[i - 1])!, parseSemver(order[i])!) < 0, `${order[i - 1]} < ${order[i]}`);
    assert.ok(compareSemver(parseSemver(order[i])!, parseSemver(order[i - 1])!) > 0);
  }
  assert.equal(compareSemver(parseSemver('1.0.0+a')!, parseSemver('1.0.0+b')!), 0);
});

test('parseChangeFile accepts the documented format and reports every mistake', () => {
  const ok = parseChangeFile('changes/a.md', change('security', 3, 'Fix token check.', true));
  assert.deepEqual(ok, { ok: true, entry: { file: 'changes/a.md', type: 'security', pr: 3, breaking: true, text: 'Fix token check.' } });
  const defaults = parseChangeFile('changes/b.md', '---\ntype: added\npr: 4\n---\nText.\n');
  assert.equal(defaults.ok && defaults.entry.breaking, false);

  const cases: [string, RegExp][] = [
    ['No front matter.\n', /front matter/],
    ['---\ntype: improved\npr: 1\n---\nText\n', /type 'improved'/],
    ['---\npr: 1\n---\nText\n', /'type' is missing/],
    ['---\ntype: added\n---\nText\n', /'pr' is missing/],
    ['---\ntype: added\npr: 0\n---\nText\n', /not a pull request number/],
    ['---\ntype: added\npr: 1\nbreaking: yes\n---\nText\n', /true or false/],
    ['---\ntype: added\npr: 1\nauthor: x\n---\nText\n', /unknown field 'author'/],
    ['---\ntype: added\npr: 1\n---\n\n', /empty/],
    ['---\ntype: added\npr: 1\n---\n## Heading\n', /headings/],
  ];
  for (const [content, message] of cases) {
    const result = parseChangeFile('changes/x.md', content);
    assert.equal(result.ok, false, content);
    assert.match(result.ok ? '' : result.errors.join('\n'), message);
  }
});

test('renderSection puts upgrade notes first, groups by type and links pull requests', () => {
  const entries = [
    { file: 'changes/b.md', type: 'fixed' as const, pr: 9, breaking: false, text: 'Two\nlines.' },
    { file: 'changes/a.md', type: 'added' as const, pr: 14, breaking: false, text: 'New.' },
    { file: 'changes/c.md', type: 'removed' as const, pr: 12, breaking: true, text: 'Gone.' },
  ];
  assert.equal(
    renderSection('1.0.0', '2026-12-24', entries),
    [
      '## [1.0.0] - 2026-12-24',
      '',
      '### Upgrade notes',
      '',
      '- Gone. ([#12](https://github.com/Servry/servry/pull/12))',
      '',
      '### Added',
      '',
      '- New. ([#14](https://github.com/Servry/servry/pull/14))',
      '',
      '### Removed',
      '',
      '- **Breaking:** Gone. ([#12](https://github.com/Servry/servry/pull/12))',
      '',
      '### Fixed',
      '',
      '- Two',
      '  lines. ([#9](https://github.com/Servry/servry/pull/9))',
      '',
    ].join('\n'),
  );
});

test('insertSection and extractSection keep Unreleased on top', () => {
  const log = '# Changelog\n\n## [Unreleased]\n\nNote.\n\n## [0.1.0] - 2026-12-03\n\n- First.\n';
  const updated = insertSection(log, '## [0.2.0] - 2026-12-10\n\n- Second.\n');
  assert.ok(updated.indexOf('[Unreleased]') < updated.indexOf('[0.2.0]'));
  assert.ok(updated.indexOf('[0.2.0]') < updated.indexOf('[0.1.0]'));
  assert.equal(extractSection(updated, '0.2.0'), '- Second.\n');
  assert.equal(extractSection(updated, '0.1.0'), '- First.\n');
  assert.equal(extractSection(updated, '9.9.9'), undefined);
  assert.throws(() => insertSection('# Changelog\n', 'x'), /Unreleased/);
});

test('imageTags moves X.Y, X and latest only for the highest stable release in that line', () => {
  const tags = ['v1.0.0', 'v1.1.0', 'v1.2.0', 'v2.0.0', 'v2.1.0-rc.1', 'not-a-release'];
  assert.deepEqual(imageTags('2.1.0-rc.2', tags), ['2.1.0-rc.2']);
  assert.deepEqual(imageTags('2.0.1', tags), ['2.0.1', '2.0', '2', 'latest']);
  assert.deepEqual(imageTags('1.2.1', tags), ['1.2.1', '1.2', '1']);
  assert.deepEqual(imageTags('1.1.1', tags), ['1.1.1', '1.1']);
  assert.deepEqual(imageTags('1.0.0-alpha.1', []), ['1.0.0-alpha.1']);
  assert.deepEqual(imageTags('1.0.0', ['v1.0.0-rc.1']), ['1.0.0', '1.0', '1', 'latest']);
});

test('previousReleaseTag picks the newest lower release', () => {
  const tags = ['v1.0.0-alpha.1', 'v1.0.0-alpha.2', 'v1.0.0', 'v1.1.0', 'v0.9.0'];
  assert.equal(previousReleaseTag('1.0.0-alpha.2', tags), 'v1.0.0-alpha.1');
  assert.equal(previousReleaseTag('1.0.1', tags), 'v1.0.0');
  assert.equal(previousReleaseTag('1.0.0-alpha.1', ['v1.0.0-alpha.1']), undefined);
});

test('release:prepare sets every version, bundles change files and deletes them', () => {
  const root = fixture();
  try {
    assert.equal(prepareMain(root, ['1.0.0-alpha.1', '--date', '2026-12-24'], quiet), 0);
    const manifest = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
    assert.equal(manifest('package.json').version, '1.0.0-alpha.1');
    assert.equal(manifest('packages/core/package.json').version, '1.0.0-alpha.1');
    assert.deepEqual(manifest('apps/server/package.json').dependencies, { '@servry/core': '1.0.0-alpha.1', '@servry/cases': '1.0.0-alpha.1' });
    const lock = manifest('package-lock.json');
    assert.equal(lock.version, '1.0.0-alpha.1');
    assert.equal(lock.packages[''].version, '1.0.0-alpha.1');
    assert.equal(lock.packages['packages/cases'].dependencies['@servry/core'], '1.0.0-alpha.1');
    assert.deepEqual(lock.packages['node_modules/@servry/core'], { resolved: 'packages/core', link: true });
    const chart = readFileSync(join(root, 'deploy/helm/servry/Chart.yaml'), 'utf8');
    assert.match(chart, /^version: 0\.1\.1$/m);
    assert.match(chart, /^appVersion: "1\.0\.0-alpha\.1"$/m);
    assert.match(chart, /^# header$/m);
    const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    assert.match(log, /## \[Unreleased\]\n\nSee changes\/\.\n\n## \[1\.0\.0-alpha\.1\] - 2026-12-24\n\n### Upgrade notes/);
    assert.match(log, /- SLA pauses\n  keep their state\. \(\[#9\]/);
    assert.deepEqual(readdirSync(join(root, 'changes')), ['README.md']);
    assert.deepEqual(checkRelease(root, 'v1.0.0-alpha.1').problems, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release:prepare --chart sets the chart version; --dry-run changes nothing', () => {
  const root = fixture();
  try {
    const before = snapshot(root);
    const lines: string[] = [];
    assert.equal(prepareMain(root, ['v1.0.0', '--chart', '1.0.0', '--dry-run'], (l) => lines.push(l)), 0);
    assert.deepEqual(snapshot(root), before);
    assert.match(lines.join('\n'), /Would prepare release 1\.0\.0 \(chart 1\.0\.0\)/);
    assert.match(lines.join('\n'), /delete changes\/T08-tmf621\.md/);
    assert.match(lines.join('\n'), /Dry run: nothing was changed/);
    assert.equal(planRelease(root, { version: '1.0.0', chart: '2.0.0' }).chartVersion, '2.0.0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release:prepare changes nothing when a check fails', () => {
  const root = fixture();
  const original = console.error;
  console.error = quiet;
  try {
    const before = snapshot(root);
    const failures: [string[], Parameters<typeof planRelease>[1], RegExp][] = [
      [['1.0'], { version: '1.0' }, /not a SemVer/],
      [['1.0.0+build.1'], { version: '1.0.0+build.1' }, /not a SemVer/],
      [['0.1.0'], { version: '0.1.0' }, /not higher/],
      [['0.0.9'], { version: '0.0.9' }, /not higher/],
      [['0.2.0', '--chart', '0.0.1'], { version: '0.2.0', chart: '0.0.1' }, /not higher than the current chart/],
      [['0.2.0', '--date', '24-12-2026'], { version: '0.2.0', date: '24-12-2026' }, /not a date/],
      [['0.2.0', '--bogus'], { version: '0.2.0' }, /.*/],
    ];
    for (const [args, options, message] of failures) {
      assert.equal(prepareMain(root, args, quiet), 1, args.join(' '));
      if (!args.includes('--bogus')) {
        assert.throws(() => planRelease(root, options), (e: unknown) => e instanceof ReleaseError && message.test(e.message));
      }
      assert.deepEqual(snapshot(root), before, args.join(' '));
    }
    writeFileSync(join(root, 'changes/bad.md'), '---\ntype: nope\npr: 1\n---\nText.\n');
    assert.equal(prepareMain(root, ['0.2.0'], quiet), 1);
    assert.ok(existsSync(join(root, 'changes/T08-tmf621.md')));
    rmSync(join(root, 'changes'), { recursive: true });
    mkdirSync(join(root, 'changes'));
    assert.throws(() => planRelease(root, { version: '0.2.0' }), /nothing to release/);
  } finally {
    console.error = original;
    rmSync(root, { recursive: true, force: true });
  }
});

test('release-check fails when the tag and any version differ', () => {
  const root = fixture('1.0.0');
  try {
    rmSync(join(root, 'changes'), { recursive: true });
    assert.deepEqual(checkRelease(root, 'v1.0.0').problems, []);
    assert.match(checkRelease(root, '1.0.0').problems.join(), /not vX\.Y\.Z/);
    assert.match(checkRelease(root, 'v1.0').problems.join(), /not vX\.Y\.Z/);
    assert.match(checkRelease(root, 'v1.0.1').problems.join('\n'), /package\.json version is '1\.0\.0', expected '1\.0\.1'/);

    const lockFile = join(root, 'package-lock.json');
    const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
    lock.packages['packages/cases'].dependencies['@servry/core'] = '0.9.0';
    writeFileSync(lockFile, json(lock));
    writeFileSync(join(root, 'deploy/helm/servry/Chart.yaml'), 'version: 0.1.0\nappVersion: 0.9.0\n');
    const problems = checkRelease(root, 'v1.0.0').problems.join('\n');
    assert.match(problems, /package-lock\.json packages\["packages\/cases"\]\.dependencies\.@servry\/core is '0\.9\.0'/);
    assert.match(problems, /Chart\.yaml appVersion is '0\.9\.0'/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release-check needs a CHANGELOG section and no leftover change files, except in a dry run', () => {
  const root = fixture('1.0.0');
  const original = console.error;
  const originalWarn = console.warn;
  const originalLog = console.log;
  console.error = console.warn = console.log = quiet;
  try {
    assert.match(checkRelease(root, 'v1.0.0').problems.join(), /changes\/ still has 3 change file/);
    const dry = checkRelease(root, 'v1.0.0', { dryRun: true });
    assert.deepEqual(dry.problems, []);
    assert.equal(dry.warnings.length, 1);
    writeFileSync(join(root, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n');
    assert.match(checkRelease(root, 'v1.0.0', { dryRun: true }).problems.join(), /no section '## \[1\.0\.0\]'/);
    assert.equal(checkMain(root, ['--dry-run'], { GITHUB_REF_NAME: 'v1.0.0' }), 1);
    assert.equal(checkMain(root, [], {}), 2);
  } finally {
    console.error = original;
    console.warn = originalWarn;
    console.log = originalLog;
    rmSync(root, { recursive: true, force: true });
  }
});

test('release-check writes the release facts for the workflow', () => {
  const root = fixture('1.0.0-alpha.1');
  const originalLog = console.log;
  const originalWarn = console.warn;
  console.log = console.warn = quiet;
  try {
    const output = join(root, 'out.txt');
    const notes = join(root, 'notes.md');
    writeFileSync(output, '');
    assert.equal(checkMain(root, ['--tag', 'v1.0.0-alpha.1', '--dry-run', '--notes', notes], { GITHUB_OUTPUT: output }), 0);
    const facts = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map((l) => l.split('=')));
    assert.deepEqual(facts, {
      version: '1.0.0-alpha.1',
      tag: 'v1.0.0-alpha.1',
      chart_version: '0.1.0',
      prerelease: 'true',
      image_tags: '1.0.0-alpha.1',
      previous: UPGRADE_BASELINE,
    });
    assert.equal(readFileSync(notes, 'utf8'), '### Added\n\n- First.\n');
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
    rmSync(root, { recursive: true, force: true });
  }
});

test('changelog check: code changes need a new valid change file unless no-changelog is set', () => {
  assert.equal(needsChangeFile('packages/core/src/records.ts'), true);
  assert.equal(needsChangeFile('apps/web/app.js'), true);
  assert.equal(needsChangeFile('deploy/helm/servry/values.yaml'), true);
  assert.equal(needsChangeFile('Containerfile'), true);
  assert.equal(needsChangeFile('docs/releasing.md'), false);
  assert.equal(needsChangeFile('scripts/release-lib.ts'), false);

  const code = { status: 'M', path: 'packages/core/src/records.ts' };
  const file = { status: 'A', path: 'changes/T08-tmf621.md' };
  assert.deepEqual(evaluate([{ status: 'M', path: 'docs/a.md' }], false, []), []);
  assert.match(evaluate([code], false, []).join(), /adds no valid file to changes\//);
  assert.deepEqual(evaluate([code], true, []), []);
  assert.deepEqual(evaluate([code, file], false, []), []);
  assert.match(evaluate([code, { status: 'M', path: 'changes/old.md' }], false, []).join(), /adds no valid file/);
  assert.match(evaluate([code, { status: 'A', path: 'changes/README.md' }], false, []).join(), /adds no valid file/);
  const invalid = ['changes/T08-tmf621.md: type \'x\' is not one of ...'];
  const problems = evaluate([code, file], false, invalid);
  assert.equal(problems.length, 2);
  assert.deepEqual(evaluate([code], true, invalid), invalid);
});

test('changelog check against git: fails without a change file, passes with one or with --skip', () => {
  const root = fixture();
  const original = console.error;
  const originalLog = console.log;
  console.error = console.log = quiet;
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(join(root, 'packages/core/index.ts'), '// code\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'code');
    assert.equal(changelogMain(root, ['--base', 'main']), 1);
    assert.equal(changelogMain(root, ['--base', 'main', '--skip']), 0);
    writeFileSync(join(root, 'changes/core.md'), change('added', 30, 'Core index.'));
    git('add', '-A');
    git('commit', '-q', '-m', 'change file');
    assert.equal(changelogMain(root, ['--base', 'main']), 0);
    writeFileSync(join(root, 'changes/fix-sla.md'), '---\ntype: oops\n---\n');
    assert.equal(changelogMain(root, ['--base', 'main', '--skip']), 1);
  } finally {
    console.error = original;
    console.log = originalLog;
    rmSync(root, { recursive: true, force: true });
  }
});

test('the repository itself passes the changelog validation and release-check in dry-run mode', () => {
  const root = dirname(here);
  const original = console.log;
  console.log = quiet;
  try {
    assert.equal(changelogMain(root, []), 0);
  } finally {
    console.log = original;
  }
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  assert.deepEqual(checkRelease(root, `v${version}`, { dryRun: true }).problems, []);
});
