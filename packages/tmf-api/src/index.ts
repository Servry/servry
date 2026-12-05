// SPDX-License-Identifier: AGPL-3.0-or-later
// Module TM Forum Open APIs: the TMF APIs as a translation layer over Servry records (decision 9, "TM Forum at the edge").
// Each API uses the same login, tokens and access-control model as the REST API.

import type { ServryModule } from '@servry/core';
import { tmf621Routes } from './tmf621.ts';

export * from './base.ts';
export { PRIORITY_TO_TMF, ROLE_ACCOUNT, ROLE_CONTACT, STATUS_TO_TMF, TMF621_BASE, TMF621_VERSION, tmf621Routes } from './tmf621.ts';

export const tmfApiModule: ServryModule = {
  name: 'tmf-api',
  label: 'TM Forum Open APIs',
  version: '0.1.0',
  description: 'TMF621 Trouble Ticket on cases, under the same permissions as the REST API',
  dependsOn: ['core', 'case-management'],
  routes: [...tmf621Routes()],
};
