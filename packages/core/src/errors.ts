// SPDX-License-Identifier: AGPL-3.0-or-later

/** Basisfout met een HTTP-status, zodat de API fouten consequent kan teruggeven. */
export class ServryError extends Error {
  status: number;
  details: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ServryError';
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends ServryError {
  constructor(message: string, details?: unknown) {
    super(400, message, details);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends ServryError {
  constructor(message = 'Niet ingelogd') {
    super(401, message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends ServryError {
  constructor(message: string, details?: unknown) {
    super(403, message, details);
    this.name = 'ForbiddenError';
  }
}

/** Ook gebruikt als een record bestaat maar niet leesbaar is, zodat het bestaan niet uitlekt. */
export class NotFoundError extends ServryError {
  constructor(message = 'Niet gevonden') {
    super(404, message);
    this.name = 'NotFoundError';
  }
}
