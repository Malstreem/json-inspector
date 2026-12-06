import { PG_ERROR_CODES, type HttpErrorStatus } from '../constants.js';

export class SafeFetchError extends Error {
  readonly status: HttpErrorStatus;

  constructor(message: string, status: HttpErrorStatus) {
    super(message);
    this.name = 'SafeFetchError';
    this.status = status;
  }
}

export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === PG_ERROR_CODES.UNIQUE_VIOLATION
  );
}
