// SPDX-License-Identifier: AGPL-3.0-or-later

/** Base error with an HTTP status, so the API can return errors consistently. */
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
  constructor(message = 'Not signed in') {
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

/** The record changed since the version in If-Match (RFC 9110); nothing was saved. */
export class PreconditionFailedError extends ServryError {
  constructor(message = 'This record was changed in the meantime; read it again and retry') {
    super(412, message);
    this.name = 'PreconditionFailedError';
  }
}

/** Also used when a record exists but is not readable, so its existence does not leak. */
export class NotFoundError extends ServryError {
  constructor(message = 'Not found') {
    super(404, message);
    this.name = 'NotFoundError';
  }
}
