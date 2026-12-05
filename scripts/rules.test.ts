// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests van de regelcontrole (scripts/rules.ts). Voorbeeldcode staat in arrays of is in stukken geschreven,
// zodat de controle dit testbestand zelf niet als overtreding ziet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkLockfile,
  checkManifest,
  checkRelativeImports,
  checkSpdx,
  checkTypeScriptSyntax,
  matchesWorkspace,
  needsSpdx,
} from './rules.ts';

const TAG = 'SPDX-License-Identifier: ' + 'AGPL-3.0-or-later';

test('needsSpdx: bronbestanden wel, documentatie niet', () => {
  assert.equal(needsSpdx('packages/core/src/db.ts'), true);
  assert.equal(needsSpdx('apps/web/app.js'), true);
  assert.equal(needsSpdx('deploy/helm/servry/templates/deployment.yaml'), true);
  assert.equal(needsSpdx('Containerfile'), true);
  assert.equal(needsSpdx('README.md'), false);
  assert.equal(needsSpdx('package.json'), false);
  assert.equal(needsSpdx('.gitignore'), false);
});

test('checkSpdx: kop in de eerste regels is goed, ontbrekende kop is een overtreding', () => {
  assert.deepEqual(checkSpdx('a.ts', `// ${TAG}\nconst a = 1;\n`), []);
  assert.deepEqual(checkSpdx('run.sh', `#!/bin/sh\n# ${TAG}\n`), []);
  assert.equal(checkSpdx('a.ts', 'const a = 1;\n').length, 1);
  assert.equal(checkSpdx('a.ts', `\n\n\n// ${TAG}\n`).length, 1);
});

test('checkTypeScriptSyntax: gewone type-annotaties zijn goed', () => {
  const source = ['interface A { x: number }', 'const a: A = { x: 1 };', 'export type { A };'].join('\n');
  assert.deepEqual(checkTypeScriptSyntax('a.ts', source), []);
});

test('checkTypeScriptSyntax: enum, namespace en parameter properties zijn overtredingen', () => {
  const samples = [
    ['en', 'um Kleur { Rood, Groen }'].join(''),
    ['name', 'space N { export const a = 1; }'].join(''),
    ['class C { constructor(pri', 'vate a: number) {} }'].join(''),
  ];
  for (const sample of samples) {
    const found = checkTypeScriptSyntax('a.ts', sample);
    assert.equal(found.length, 1, sample);
    assert.match(found[0].message, /build step/);
  }
});

test('checkTypeScriptSyntax: ongeldige code is een overtreding', () => {
  assert.equal(checkTypeScriptSyntax('a.ts', 'let a: = ;').length, 1);
});

test('checkRelativeImports: relatieve imports moeten een extensie hebben', () => {
  const q = "'";
  const lines = [
    `import { a } from ${q}./a.ts${q};`,
    `import type { B } from ${q}../b.ts${q};`,
    `import { c } from ${q}./c${q};`,
    `export * from ${q}../d${q};`,
    `const e = await import(${q}./e${q});`,
    `import ${q}./f${q};`,
    `import { g } from ${q}node:fs${q};`,
    `import { h } from ${q}@servry/core${q};`,
    `import data from ${q}./data.json${q} with { type: ${q}json${q} };`,
  ];
  const found = checkRelativeImports('a.ts', lines.join('\n'));
  assert.deepEqual(
    found.map((v) => v.line),
    [3, 4, 5, 6],
  );
  assert.match(found[0].message, /without an extension/);
});

test('checkManifest: alleen de eigen workspaces als afhankelijkheid', () => {
  const workspaces = new Set(['@servry/core', '@servry/case-management']);
  assert.deepEqual(checkManifest('package.json', { name: 'servry' }, workspaces), []);
  assert.deepEqual(checkManifest('p/package.json', { dependencies: { '@servry/core': '0.1.0' } }, workspaces), []);
  assert.equal(checkManifest('p/package.json', { dependencies: { 'left-pad': '1.3.0' } }, workspaces).length, 1);
  assert.equal(checkManifest('p/package.json', { devDependencies: { typescript: '5.0.0' } }, workspaces).length, 1);
  assert.equal(checkManifest('p/package.json', { peerDependencies: { pg: '*' }, optionalDependencies: { mysql2: '*' } }, workspaces).length, 2);
  assert.equal(checkManifest('p/package.json', { bundleDependencies: true }, workspaces).length, 1);
  assert.equal(checkManifest('p/package.json', { dependencies: ['x'] }, workspaces).length, 1);
});

test('checkLockfile: alleen root, workspaces en koppelingen naar workspaces', () => {
  const workspaces = new Set(['packages/core', 'apps/server']);
  const clean = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'servry' },
      'packages/core': { name: '@servry/core' },
      'apps/server': { name: '@servry/server' },
      'node_modules/@servry/core': { resolved: 'packages/core', link: true },
      'node_modules/@servry/server': { resolved: 'apps/server', link: true },
    },
  };
  assert.deepEqual(checkLockfile('package-lock.json', clean, workspaces), []);

  const dirty = {
    lockfileVersion: 3,
    packages: {
      ...clean.packages,
      'node_modules/left-pad': { version: '1.3.0', resolved: 'https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz' },
      'packages/core/node_modules/pg': { version: '8.0.0' },
      'node_modules/elders': { resolved: 'tools/elders', link: true },
    },
  };
  const found = checkLockfile('package-lock.json', dirty, workspaces);
  assert.deepEqual(
    found.map((v) => v.message.match(/"([^"]+)"/)?.[1]),
    ['left-pad', 'pg', 'elders'],
  );
  assert.equal(checkLockfile('package-lock.json', { lockfileVersion: 1, dependencies: {} }, workspaces).length, 1);
});

test('matchesWorkspace: patronen uit "workspaces" in package.json', () => {
  assert.equal(matchesWorkspace('packages/core', 'packages/*'), true);
  assert.equal(matchesWorkspace('apps/server', 'apps/*'), true);
  assert.equal(matchesWorkspace('packages/core/test', 'packages/*'), false);
  assert.equal(matchesWorkspace('tools/x', 'packages/*'), false);
  assert.equal(matchesWorkspace('docs', 'docs'), true);
});
