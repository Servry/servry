// SPDX-License-Identifier: AGPL-3.0-or-later
// Base paths and versions of the TM Forum APIs in Servry, so resources can link to each other with href.

import { apiBase } from './base.ts';

/** TMF632 Party Management v5 (OpenAPI v5.0.0). */
export const TMF632_BASE = apiBase('partyManagement', 5);
export const ORGANIZATION_PATH = `${TMF632_BASE}/organization`;
export const INDIVIDUAL_PATH = `${TMF632_BASE}/individual`;

/** TMF629 Customer Management v5 (OpenAPI v5.0.1). */
export const TMF629_BASE = apiBase('customer', 5);
export const CUSTOMER_PATH = `${TMF629_BASE}/customer`;

/** TMF651 Agreement Management v4 (no v5 published; OpenAPI v4.0.0). */
export const TMF651_BASE = apiBase('agreementManagement', 4);
export const AGREEMENT_PATH = `${TMF651_BASE}/agreement`;

/** TMF669 Party Role Management v5 (OpenAPI v5.0.0). */
export const TMF669_BASE = apiBase('partyRoleManagement', 5);
export const PARTY_ROLE_PATH = `${TMF669_BASE}/partyRole`;
export const PARTY_ROLE_SPECIFICATION_PATH = `${TMF669_BASE}/partyRoleSpecification`;

/** TMF672 User Roles and Permissions Management v5 (OpenAPI v5.1.0). */
export const TMF672_BASE = apiBase('rolesAndPermissionsManagement', 5);
export const PERMISSION_SET_PATH = `${TMF672_BASE}/permissionSet`;
export const PERMISSION_SPECIFICATION_PATH = `${TMF672_BASE}/permissionSpecification`;
export const PERMISSION_SPECIFICATION_SET_PATH = `${TMF672_BASE}/permissionSpecificationSet`;

/** TMF621 Trouble Ticket Management v5 (also defined in tmf621.ts; here so other APIs can link to tickets). */
export const TROUBLE_TICKET_PATH = `${apiBase('troubleTicket', 5)}/troubleTicket`;

/** TMF681 Communication Management v4 (no v5 in the official mirror; OpenAPI v4.0.0). */
export const TMF681_BASE = apiBase('communicationManagement', 4);
export const COMMUNICATION_MESSAGE_PATH = `${TMF681_BASE}/communicationMessage`;

/** TMF683 Party Interaction Management v5 (OpenAPI v5.0.0). */
export const TMF683_BASE = apiBase('partyInteraction', 5);
export const PARTY_INTERACTION_PATH = `${TMF683_BASE}/partyInteraction`;

/** TMF623 SLA Management v2 (latest release; a specification document without an OpenAPI file). */
export const TMF623_BASE = apiBase('slaManagement', 2);
export const SLA_PATH = `${TMF623_BASE}/sla`;
export const SLA_VIOLATION_PATH = `${TMF623_BASE}/slaViolation`;

export const hrefOf = (collection: string, id: unknown): string => `${collection}/${encodeURIComponent(String(id))}`;
