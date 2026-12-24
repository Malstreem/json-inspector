import { boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Stores shared documents in PostgreSQL.
 *
 * New shares are encrypted in the browser, so `content` is ciphertext the server cannot read.
 * Older shares hold plain JSON text, have `encrypted = false`, and never expire.
 */
export const sharedSnippets = pgTable(
  'shared_snippets',
  {
    id: text('id').primaryKey(),
    title: text('title'),
    content: text('data').notNull(),
    encrypted: boolean('encrypted').notNull().default(false),
    sizeBytes: integer('size_bytes').notNull(),
    /** SHA-256 of the delete token. The token itself is never stored. */
    deleteTokenHash: text('delete_token_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (table) => [index('shared_snippets_expires_at_idx').on(table.expiresAt)]
);
