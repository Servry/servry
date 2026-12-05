// SPDX-License-Identifier: AGPL-3.0-or-later
// Stelt het platform samen uit de modules. Een installatie kiest zelf welke modules ze aanzet.

import { Platform, coreModule } from '@servry/core';
import type { DbOptions, EventsOptions, ServryModule } from '@servry/core';
import { caseManagementModule } from '@servry/case-management';
import { crmConnectorsModule } from '@servry/crm-connectors';
import { tmfApiModule } from '@servry/tmf-api';

export const DEFAULT_MODULES: ServryModule[] = [coreModule, caseManagementModule, crmConnectorsModule, tmfApiModule];

export function createPlatform(
  opts: { db?: string; dbOptions?: DbOptions; clock?: () => Date; modules?: ServryModule[]; events?: EventsOptions; version?: string } = {},
): Promise<Platform> {
  return Platform.create({
    db: opts.db ?? ':memory:',
    dbOptions: opts.dbOptions,
    clock: opts.clock,
    modules: opts.modules ?? DEFAULT_MODULES,
    events: opts.events,
    version: opts.version,
  });
}
