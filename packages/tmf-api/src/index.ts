// SPDX-License-Identifier: AGPL-3.0-or-later
// Module TM Forum Open APIs: the TMF APIs as a translation layer over Servry records (decision 9, "TM Forum at the edge").
// Each API uses the same login, tokens and access-control model as the REST API.

import { fileURLToPath } from 'node:url';
import type { ServryModule } from '@servry/core';
import { tmf621Routes } from './tmf621.ts';
import { partyRoutes } from './party.ts';
import { customerRoutes } from './customer.ts';
import { agreementRoutes } from './agreement.ts';
import { HubDispatcher, hubModulePart } from './hub.ts';
import { roleRoutes } from './roles.ts';
import { communicationRoutes } from './communication.ts';
import { interactionRoutes } from './interaction.ts';
import { slaRoutes } from './sla.ts';

export * from './base.ts';
export * from './paths.ts';
export { HUB_PATH, HubDispatcher, TT_EVENTS, checkCallback, hubSecurityFromEnv, isBlockedAddress, isLoopbackAddress, listenerPath, parseHubQuery, setHubSecurity } from './hub.ts';
export type { HubDispatcherOptions, HubFlushResult, HubSecurity } from './hub.ts';
export { ROLE_INDIVIDUAL_ACCOUNT, organizationRef, partyRef } from './party.ts';
export { agreementStatus } from './agreement.ts';
export { EMAIL_PREFIX, MAIL_STATE, NOTE_PREFIX } from './communication.ts';
export { INTERACTION_STATUS } from './interaction.ts';
export { EVERYONE_SET, partyRoleId, roleRoutes } from './roles.ts';
export { PRIORITY_TO_TMF, ROLE_ACCOUNT, ROLE_CONTACT, STATUS_TO_TMF, TMF621_BASE, TMF621_VERSION, tmf621Routes } from './tmf621.ts';

export const tmfApiModule: ServryModule = {
  name: 'tmf-api',
  label: 'TM Forum Open APIs',
  version: '0.1.0',
  description: 'TMF621 Trouble Ticket, TMF632 Party, TMF629 Customer, TMF651 Agreement, TMF669 Party Role, TMF672 User Roles and Permissions, TMF681 Communication, TMF683 Party Interaction and TMF623 SLA, with /hub notifications, under the same permissions as the REST API',
  summary: 'Let OSS/BSS and other telecom systems open, follow and subscribe to tickets and customer data through TM Forum Open APIs.',
  docs: 'packages/tmf-api/README.md',
  dependsOn: ['core', 'customer-data', 'case-management'],
  tables: hubModulePart.tables,
  policies: hubModulePart.policies,
  web: { dir: fileURLToPath(new URL('../web/', import.meta.url)) },
  hooks: hubModulePart.hooks,
  // Delivers TMF621 notifications to /hub subscribers; independent of the CloudEvents sink.
  services: (platform) => [new HubDispatcher(platform)],
  routes: [...tmf621Routes(), ...hubModulePart.routes!, ...partyRoutes(), ...customerRoutes(), ...agreementRoutes(), ...roleRoutes(), ...communicationRoutes(), ...interactionRoutes(), ...slaRoutes()],
};
