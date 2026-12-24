export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL_SERVER_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type HttpErrorStatus =
  | typeof HTTP_STATUS.BAD_REQUEST
  | typeof HTTP_STATUS.FORBIDDEN
  | typeof HTTP_STATUS.NOT_FOUND
  | typeof HTTP_STATUS.PAYLOAD_TOO_LARGE
  | typeof HTTP_STATUS.INTERNAL_SERVER_ERROR
  | typeof HTTP_STATUS.BAD_GATEWAY
  | typeof HTTP_STATUS.SERVICE_UNAVAILABLE;

export const LIMITS = {
  MAX_SHARE_BYTES: 10 * 1024 * 1024, // 10MB
  // The document travels as a JSON string, where escaping can double its size.
  MAX_SHARE_BODY_BYTES: 2 * 10 * 1024 * 1024 + 4096,
  MAX_FETCH_BYTES: 5 * 1024 * 1024, // 5MB
  FETCH_TIMEOUT_MS: 10_000,
  MAX_TITLE_LENGTH: 120,
  SHARE_ID_BYTES: 6,
  ID_GENERATION_RETRIES: 3,
  DB_POOL_MAX: 10,
  DB_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECT_TIMEOUT_MS: 5_000,
} as const;

export const PATTERNS = {
  SHARE_ID: /^[A-Za-z0-9_-]{6,32}$/,
} as const;

export const PG_ERROR_CODES = {
  UNIQUE_VIOLATION: '23505',
} as const;

export const DEFAULTS = {
  PORT: 8787,
  CORS_ORIGIN: 'http://localhost:3000',
  SERVICE_NAME: 'json-inspector-server',
} as const;
