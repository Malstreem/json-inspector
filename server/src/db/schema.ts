import { jsonb, pgTable, text, timestamp, integer } from 'drizzle-orm/pg-core';

/**
 * Stores shared JSON documents in PostgreSQL.
 * `jsonb` parses and stores JSON in a binary format, allowing indexing and querying.
 */
export const sharedSnippets = pgTable('shared_snippets', {
  id: text('id').primaryKey(),
  title: text('title'),
  data: jsonb('data').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
