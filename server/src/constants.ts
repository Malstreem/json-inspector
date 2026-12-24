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
  // A 10MB document plus 28 bytes of encryption overhead, grown by a third as base64.
  MAX_CIPHERTEXT_CHARS: Math.ceil(((10 * 1024 * 1024 + 28) * 4) / 3),
  MIN_CIPHERTEXT_CHARS: Math.ceil((28 * 4) / 3),
  MAX_REQUEST_BODY_BYTES: 14 * 1024 * 1024,
  MAX_FETCH_BYTES: 5 * 1024 * 1024, // 5MB
  FETCH_TIMEOUT_MS: 10_000,
  SHARE_ID_BYTES: 6,
  DELETE_TOKEN_BYTES: 32,
  SHARE_CLEANUP_INTERVAL_MS: 60 * 60 * 1000,
  ID_GENERATION_RETRIES: 3,
  DB_POOL_MAX: 10,
  DB_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECT_TIMEOUT_MS: 5_000,
} as const;

const HOUR_MS = 60 * 60 * 1000;

export const SHARE_LIFETIMES_MS = {
  '1h': HOUR_MS,
  '1d': 24 * HOUR_MS,
  '7d': 7 * 24 * HOUR_MS,
  '30d': 30 * 24 * HOUR_MS,
} as const;

export type ShareLifetime = keyof typeof SHARE_LIFETIMES_MS;

/** Requests allowed per client IP address in each `ttl` window (milliseconds). */
export const RATE_LIMITS = {
  DEFAULT: { ttl: 60_000, limit: 120 },
  CREATE_SHARE: { ttl: 60_000, limit: 10 },
  FETCH_PROXY: { ttl: 60_000, limit: 30 },
} as const;

export const PATTERNS = {
  SHARE_ID: /^[A-Za-z0-9_-]{6,32}$/,
  NOT_BASE64URL: /[^A-Za-z0-9_-]/,
} as const;

export const PG_ERROR_CODES = {
  UNIQUE_VIOLATION: '23505',
} as const;

export const DEFAULTS = {
  PORT: 8787,
  CORS_ORIGIN: 'http://localhost:3000',
  SERVICE_NAME: 'json-inspector-server',
} as const;
