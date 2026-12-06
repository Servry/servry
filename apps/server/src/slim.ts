// SPDX-License-Identifier: AGPL-3.0-or-later
// Removes the code of the modules that an image does not include. Runs once while the container image is built
// (Containerfile, build argument SERVRY_MODULES); never on a running installation.
//
//   node apps/server/src/slim.ts "case-management,tmf-api"
//
// Checks the selection first (unknown modules, missing dependencies) and then deletes the package folders of the
// other modules and their links in node_modules. An empty selection keeps every module.

import { rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { AVAILABLE_MODULES, ModuleSelectionError, ROOT, isInstalled, loadModules } from './modules.ts';

const selection = process.argv[2] ?? '';
if (!selection.trim()) {
  console.log('No module selection: the image keeps every module.');
  process.exit(0);
}
let keep: Set<string>;
try {
  keep = new Set((await loadModules(selection)).map((m) => m.name));
} catch (err) {
  if (!(err instanceof ModuleSelectionError)) throw err;
  console.error(err.message);
  process.exit(1);
}
const removed: string[] = [];
for (const entry of AVAILABLE_MODULES) {
  if (keep.has(entry.name) || !isInstalled(entry)) continue;
  rmSync(join(ROOT, entry.dir), { recursive: true, force: true });
  rmSync(join(ROOT, 'node_modules', '@servry', basename(entry.dir)), { recursive: true, force: true });
  removed.push(entry.name);
}
console.log(`Modules in this image: ${[...keep].join(', ')}.${removed.length ? ` Removed: ${removed.join(', ')}.` : ''}`);
