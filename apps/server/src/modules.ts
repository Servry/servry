// SPDX-License-Identifier: AGPL-3.0-or-later
// The modules this distribution offers, and the selection an installation loads (SERVRY_MODULES).
// A module that is not selected is not imported: its routes, hooks and background services don't exist.
// See docs/10-modules-and-packaging.md.

import { coreModule } from '@servry/core';
import type { ServryModule } from '@servry/core';

export interface ModuleEntry {
  name: string;
  load: () => Promise<ServryModule>;
}

/** Every module in this distribution, in a sensible loading order. Core is always loaded. */
export const AVAILABLE_MODULES: ModuleEntry[] = [
  { name: 'core', load: async () => coreModule },
  { name: 'case-management', load: async () => (await import('@servry/case-management')).caseManagementModule },
  { name: 'crm-connectors', load: async () => (await import('@servry/crm-connectors')).crmConnectorsModule },
  { name: 'tmf-api', load: async () => (await import('@servry/tmf-api')).tmfApiModule },
];

/** A selection that cannot be loaded; the message is safe to show and says what to change. */
export class ModuleSelectionError extends Error {}

/**
 * Turns the value of SERVRY_MODULES into module names. Undefined or empty means every module; 'core' alone means
 * only the engine. Names are separated by commas or spaces; core is always included.
 */
export function parseSelection(value: string | undefined): string[] {
  const all = AVAILABLE_MODULES.map((m) => m.name);
  if (value === undefined || !value.trim()) return all;
  const names = value.split(/[\s,]+/).map((n) => n.trim()).filter(Boolean);
  const unknown = names.filter((n) => !all.includes(n));
  if (unknown.length) {
    throw new ModuleSelectionError(
      `Unknown module ${unknown.map((n) => JSON.stringify(n.slice(0, 64))).join(', ')} in SERVRY_MODULES. Available: ${all.join(', ')}.`,
    );
  }
  // Keep the catalogue order, so the same selection always loads in the same order.
  return all.filter((n) => n === 'core' || names.includes(n));
}

/** Imports the selected modules and checks that every dependency is selected too. */
export async function loadModules(selection?: string): Promise<ServryModule[]> {
  const names = parseSelection(selection);
  const modules = await Promise.all(AVAILABLE_MODULES.filter((e) => names.includes(e.name)).map((e) => e.load()));
  const loaded = new Set(modules.map((m) => m.name));
  const missing: string[] = [];
  for (const m of modules) {
    for (const dep of m.dependsOn ?? []) if (!loaded.has(dep)) missing.push(`${m.name} needs ${dep}`);
  }
  if (missing.length) throw new ModuleSelectionError(`${missing.join('; ')}: add the missing modules to SERVRY_MODULES.`);
  return modules;
}

/** Every module of the distribution, for the help command. */
export function loadAllModules(): Promise<ServryModule[]> {
  return Promise.all(AVAILABLE_MODULES.map((e) => e.load()));
}

export interface ModuleDescription {
  name: string;
  label: string;
  version: string;
  enabled: boolean;
  summary: string;
  needs: string[];
  docs: string | null;
}

/** The help overview: which modules exist, what each solves, what it needs and whether it is switched on. */
export async function describeModules(selection: string | undefined): Promise<{ selection: string; error: string | null; modules: ModuleDescription[] }> {
  let enabled: string[] = [];
  let error: string | null = null;
  try {
    enabled = parseSelection(selection);
  } catch (err) {
    if (!(err instanceof ModuleSelectionError)) throw err;
    error = err.message;
  }
  const modules = (await loadAllModules()).map((m) => ({
    name: m.name,
    label: m.label,
    version: m.version,
    enabled: enabled.includes(m.name),
    summary: m.summary ?? m.description ?? '',
    needs: (m.dependsOn ?? []).filter((d) => d !== 'core'),
    docs: m.docs ?? null,
  }));
  if (!error) {
    const missing = modules.filter((m) => m.enabled).flatMap((m) => m.needs.filter((n) => !enabled.includes(n)).map((n) => `${m.name} needs ${n}`));
    if (missing.length) error = `${missing.join('; ')}: add the missing modules to SERVRY_MODULES.`;
  }
  return { selection: selection?.trim() ? selection.trim() : '(not set: every module loads)', error, modules };
}

export function formatModules(d: Awaited<ReturnType<typeof describeModules>>): string {
  const lines = ['Servry modules', '', `SERVRY_MODULES: ${d.selection}`];
  if (d.error) lines.push(`Problem: ${d.error}`);
  lines.push('');
  for (const m of d.modules) {
    lines.push(`${m.enabled ? '[on] ' : '[off]'} ${m.name} (${m.label} ${m.version})`);
    if (m.summary) lines.push(`      ${m.summary}`);
    lines.push(`      Needs: ${m.needs.length ? m.needs.join(', ') : m.name === 'core' ? 'nothing else' : 'core only'}`);
    if (m.docs) lines.push(`      Setup guide: ${m.docs}`);
    lines.push('');
  }
  lines.push('Choose modules with SERVRY_MODULES, for example SERVRY_MODULES=case-management,tmf-api (core is always on).');
  lines.push('Switching a module off keeps its data; switching it on again continues where it stopped.');
  return lines.join('\n');
}
