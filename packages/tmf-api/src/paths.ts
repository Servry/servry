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

export const hrefOf = (collection: string, id: unknown): string => `${collection}/${encodeURIComponent(String(id))}`;
