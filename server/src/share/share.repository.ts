import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { sharedSnippets } from '../db/schema.js';

export interface NewSnippet {
  id: string;
  content: string;
  encrypted: boolean;
  sizeBytes: number;
  deleteTokenHash: string;
  expiresAt: Date;
}

export interface StoredSnippet {
  id: string;
  content: string;
  encrypted: boolean;
  sizeBytes: number;
  createdAt: Date;
  /** Null for shares created before expiry existed. */
  expiresAt: Date | null;
}

export abstract class ShareRepository {
  abstract insert(snippet: NewSnippet): Promise<void>;
  /** Returns the snippet unless it is missing or expired at `now`. */
  abstract findActive(id: string, now: Date): Promise<StoredSnippet | null>;
  /** Deletes the snippet if the token hash matches. Returns whether anything was deleted. */
  abstract deleteWithToken(id: string, deleteTokenHash: string): Promise<boolean>;
  /** Deletes every snippet expired at `now` and returns how many there were. */
  abstract deleteExpired(now: Date): Promise<number>;
}

@Injectable()
export class PostgresShareRepository extends ShareRepository {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {
    super();
  }

  async insert(snippet: NewSnippet): Promise<void> {
    await this.database.db.insert(sharedSnippets).values(snippet);
  }

  async findActive(id: string, now: Date): Promise<StoredSnippet | null> {
    const [row] = await this.database.db
      .select({
        id: sharedSnippets.id,
        content: sharedSnippets.content,
        encrypted: sharedSnippets.encrypted,
        sizeBytes: sharedSnippets.sizeBytes,
        createdAt: sharedSnippets.createdAt,
        expiresAt: sharedSnippets.expiresAt,
      })
      .from(sharedSnippets)
      .where(
        and(
          eq(sharedSnippets.id, id),
          or(isNull(sharedSnippets.expiresAt), gt(sharedSnippets.expiresAt, now))
        )
      )
      .limit(1);
    return row ?? null;
  }

  async deleteWithToken(id: string, deleteTokenHash: string): Promise<boolean> {
    const result = await this.database.db
      .delete(sharedSnippets)
      .where(
        and(eq(sharedSnippets.id, id), eq(sharedSnippets.deleteTokenHash, deleteTokenHash))
      );
    return (result.rowCount ?? 0) > 0;
  }

  async deleteExpired(now: Date): Promise<number> {
    const result = await this.database.db
      .delete(sharedSnippets)
      .where(lte(sharedSnippets.expiresAt, now));
    return result.rowCount ?? 0;
  }
}
