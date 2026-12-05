// SPDX-License-Identifier: AGPL-3.0-or-later
// Controles op de harde regels uit AGENTS.md die een machine kan nagaan:
// - regel 1: geen npm-afhankelijkheden (alleen de eigen workspaces mogen naar elkaar verwijzen);
// - regel 2: TypeScript die Node zonder build-stap uitvoert (geen enum, namespace of parameter properties,
//   relatieve imports met extensie);
// - regel 3: de SPDX-kop in elk bronbestand.
// Hier staan alleen pure functies; scripts/check-rules.ts leest de bestanden en meldt de uitkomst.

import * as nodeModule from 'node:module';

export interface Violation {
  file: string;
  message: string;
  line?: number;
}

// ---- Regel 3: SPDX-kop ----

const SPDX_TAG = 'SPDX-License-Identifier: AGPL-3.0-or-later';
/** De kop moet in de eerste regels staan; ruimte voor bijv. een shebang of `<!DOCTYPE html>`. */
const SPDX_MAX_LINE = 3;
const SPDX_EXTENSIONS = new Set(['.ts', '.js', '.mjs', '.cjs', '.yml', '.yaml', '.tpl', '.css', '.html', '.sh']);
const SPDX_FILENAMES = new Set(['Containerfile', 'Dockerfile']);

/** Of een bestand (pad met `/`) een SPDX-kop moet hebben. */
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

// ---- Regel 2: TypeScript zonder build-stap ----

/**
 * Laat Node zelf beoordelen of het bestand met native type stripping uitvoerbaar is. Dat vangt enum,
 * namespace, parameter properties en andere syntaxis die een build-stap nodig heeft, ook in bestanden
 * die geen test laadt.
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

/** `from '…'`, `import '…'` en `import('…')` met een relatief pad. */
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\1/g;
const ALLOWED_IMPORT_EXTENSION = /\.(ts|js|mjs|cjs|json)$/;

/** Relatieve imports moeten de volledige bestandsnaam hebben, want Node vult geen extensie aan. */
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

// ---- Regel 1: geen npm-afhankelijkheden ----

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const BUNDLE_FIELDS = ['bundleDependencies', 'bundledDependencies'];

/** In een package.json mogen alleen de eigen workspaces als afhankelijkheid staan. */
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
 * package-lock.json mag alleen de root, de workspaces en koppelingen naar workspaces bevatten.
 * Elk ander item is een extern pakket dat via `npm install` is binnengekomen.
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

/** Of een map (bijv. `packages/core`) onder een workspace-patroon (bijv. `packages/*`) valt. */
export function matchesWorkspace(dir: string, pattern: string): boolean {
  const dirParts = dir.split('/');
  const patternParts = pattern.replace(/\/+$/, '').split('/');
  if (dirParts.length !== patternParts.length) return false;
  return patternParts.every((part, i) => (part === '*' ? dirParts[i].length > 0 : part === dirParts[i]));
}
