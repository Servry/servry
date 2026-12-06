// SPDX-License-Identifier: AGPL-3.0-or-later
// Assembles the platform from the modules. Each installation chooses which modules it enables (SERVRY_MODULES,
// see modules.ts); without a choice every module of the distribution loads.

import { Platform } from '@servry/core';
import type { DbOptions, EventsOptions, ServryModule } from '@servry/core';
import { loadModules } from './modules.ts';

export { AVAILABLE_MODULES, ModuleSelectionError, describeModules, formatModules, loadAllModules, loadModules, parseSelection } from './modules.ts';

export async function createPlatform(
  opts: { db?: string; dbOptions?: DbOptions; clock?: () => Date; modules?: ServryModule[]; events?: EventsOptions; version?: string } = {},
): Promise<Platform> {
  return Platform.create({
    db: opts.db ?? ':memory:',
    dbOptions: opts.dbOptions,
    clock: opts.clock,
    modules: opts.modules ?? (await loadModules()),
    events: opts.events,
    version: opts.version,
  });
}
