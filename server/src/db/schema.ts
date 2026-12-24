import { pgTable, text, timestamp, integer } from 'drizzle-orm/pg-core';

/**
 * Stores shared JSON documents in PostgreSQL.
 * The document is kept as its original text: `jsonb` would reorder keys, round-trip
 * numbers, and reject valid escapes such as `\u0000`.
 */
export const sharedSnippets = pgTable('shared_snippets', {
  id: text('id').primaryKey(),
  title: text('title'),
  content: text('data').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
