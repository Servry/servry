// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks for the hard rules from AGENTS.md that a machine can verify:
// - rule 1: no npm dependencies (only the project's own workspaces may refer to each other);
// - rule 2: TypeScript that Node runs without a build step (no enum, namespace or parameter properties,
//   relative imports with an extension);
// - rule 3: the SPDX header in every source file.
// Only pure functions live here; scripts/check-rules.ts reads the files and reports the result.

import * as nodeModule from 'node:module';

export interface Violation {
  file: string;
  message: string;
  line?: number;
}

// ---- Rule 3: SPDX header ----

const SPDX_TAG = 'SPDX-License-Identifier: AGPL-3.0-or-later';
/** The header must be in the first lines; room for e.g. a shebang or `<!DOCTYPE html>`. */
const SPDX_MAX_LINE = 3;
const SPDX_EXTENSIONS = new Set(['.ts', '.js', '.mjs', '.cjs', '.yml', '.yaml', '.tpl', '.css', '.html', '.sh']);
const SPDX_FILENAMES = new Set(['Containerfile', 'Dockerfile']);

/** Whether a file (path with `/`) must have an SPDX header. */
export function needsSpdx(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (SPDX_FILENAMES.has(name)) return true;
  const dot = name.lastIndexOf('.');
  return dot > 0 && SPDX_EXTENSIONS.has(name.slice(dot));
}

export function checkSpdx(path: string, text: string): Violation[] {
  const head = text.split('\n', SPDX_MAX_LINE);
  if (head.some((line) => line.includes(SPDX_TAG))) return [];
  return [{ file: path, line: 1, message: `the header "${SPDX_TAG}" is missing from the first ${SPDX_MAX_LINE} lines` }];
}

// ---- Rule 2: TypeScript without a build step ----

/**
 * Lets Node itself judge whether the file can run with native type stripping. That catches enum,
 * namespace, parameter properties and other syntax that needs a build step, also in files
 * that no test loads.
 */
export function checkTypeScriptSyntax(path: string, text: string): Violation[] {
  const strip = (nodeModule as { stripTypeScriptTypes?: (code: string, options: { mode: 'strip' }) => string })
    .stripTypeScriptTypes;
  if (typeof strip !== 'function') {
    throw new Error('This Node version lacks module.stripTypeScriptTypes; use Node 24 or later.');
  }
  try {
    strip(text, { mode: 'strip' });
    return [];
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') {
      return [{ file: path, message: `TypeScript that Node cannot run without a build step: ${(err as Error).message}` }];
    }
    if (code === 'ERR_INVALID_TYPESCRIPT_SYNTAX') {
      return [{ file: path, message: `invalid TypeScript: ${(err as Error).message}` }];
    }
    throw err;
  }
}

/** `from '…'`, `import '…'` and `import('…')` with a relative path. */
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\1/g;
const ALLOWED_IMPORT_EXTENSION = /\.(ts|js|mjs|cjs|json)$/;

/** Relative imports must have the full file name, because Node does not add an extension. */
export function checkRelativeImports(path: string, text: string): Violation[] {
  const out: Violation[] = [];
  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(RELATIVE_IMPORT)) {
      const specifier = match[2];
      if (!ALLOWED_IMPORT_EXTENSION.test(specifier)) {
        out.push({ file: path, line: index + 1, message: `relative import "${specifier}" without an extension, for example "${specifier}.ts"` });
      }
    }
  });
  return out;
}

// ---- Rule 1: no npm dependencies ----

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const BUNDLE_FIELDS = ['bundleDependencies', 'bundledDependencies'];

/** A package.json may only list the project's own workspaces as dependencies. */
export function checkManifest(path: string, manifest: Record<string, unknown>, workspaceNames: Set<string>): Violation[] {
  const out: Violation[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    const deps = manifest[field];
    if (deps === undefined) continue;
    if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) {
      out.push({ file: path, message: `"${field}" has an unexpected shape` });
      continue;
    }
    for (const name of Object.keys(deps)) {
      if (!workspaceNames.has(name)) {
        out.push({ file: path, message: `npm dependency "${name}" in "${field}"; Servry only uses what Node provides` });
      }
    }
  }
  for (const field of BUNDLE_FIELDS) {
    const bundled = manifest[field];
    if (bundled === undefined || bundled === false) continue;
    const names = Array.isArray(bundled) ? bundled : [];
    if (bundled === true || names.some((name) => !workspaceNames.has(String(name)))) {
      out.push({ file: path, message: `"${field}" bundelt externe pakketten` });
    }
  }
  return out;
}

interface LockEntry {
  link?: boolean;
  resolved?: string;
}

/**
 * package-lock.json may only contain the root, the workspaces and links to workspaces.
 * Any other entry is an external package that came in through `npm install`.
 */
export function checkLockfile(path: string, lock: Record<string, unknown>, workspacePaths: Set<string>): Violation[] {
  const packages = lock.packages;
  if (packages === null || typeof packages !== 'object' || Array.isArray(packages)) {
    return [{ file: path, message: 'unknown format: "packages" is missing (expected lockfileVersion 3)' }];
  }
  const out: Violation[] = [];
  for (const [key, value] of Object.entries(packages as Record<string, LockEntry>)) {
    if (key === '' || workspacePaths.has(key)) continue;
    const isWorkspaceLink =
      key.startsWith('node_modules/') &&
      !key.slice('node_modules/'.length).includes('node_modules/') &&
      value?.link === true &&
      typeof value.resolved === 'string' &&
      workspacePaths.has(value.resolved);
    if (!isWorkspaceLink) {
      const name = key.includes('node_modules/') ? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length) : key;
      out.push({ file: path, message: `external package "${name}" in the lockfile; Servry only uses what Node provides` });
    }
  }
  return out;
}

/** Whether a folder (e.g. `packages/core`) falls under a workspace pattern (e.g. `packages/*`). */
export function matchesWorkspace(dir: string, pattern: string): boolean {
  const dirParts = dir.split('/');
  const patternParts = pattern.replace(/\/+$/, '').split('/');
  if (dirParts.length !== patternParts.length) return false;
  return patternParts.every((part, i) => (part === '*' ? dirParts[i].length > 0 : part === dirParts[i]));
}
