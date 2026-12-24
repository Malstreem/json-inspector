-- Run once on a database created before shares were stored as text, BEFORE `npm run db:push`.
-- Drizzle would otherwise offer to truncate the table to change the column type.
ALTER TABLE shared_snippets ALTER COLUMN data TYPE text USING data::text;
