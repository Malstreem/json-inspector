import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { sharedSnippets } from '../db/schema.js';

export interface StoredSnippet {
  id: string;
  title: string | null;
  content: string;
  sizeBytes: number;
  createdAt: Date;
}

export abstract class ShareRepository {
  abstract insert(snippet: Omit<StoredSnippet, 'createdAt'>): Promise<void>;
  abstract findById(id: string): Promise<StoredSnippet | null>;
}

@Injectable()
export class PostgresShareRepository extends ShareRepository {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {
    super();
  }

  async insert(snippet: Omit<StoredSnippet, 'createdAt'>): Promise<void> {
    await this.database.db.insert(sharedSnippets).values(snippet);
  }

  async findById(id: string): Promise<StoredSnippet | null> {
    const [row] = await this.database.db
      .select()
      .from(sharedSnippets)
      .where(eq(sharedSnippets.id, id))
      .limit(1);
    return row ?? null;
  }
}
