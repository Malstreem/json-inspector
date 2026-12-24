import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { LIMITS, PATTERNS } from '../constants.js';
import { isUniqueViolation } from '../lib/errors.js';
import type { CreateShareDto } from './dto/create-share.dto.js';
import { ShareRepository } from './share.repository.js';

@Injectable()
export class ShareService {
  constructor(@Inject(ShareRepository) private readonly repo: ShareRepository) {}

  async create(dto: CreateShareDto): Promise<{ id: string; sizeBytes: number }> {
    const sizeBytes = Buffer.byteLength(dto.content, 'utf8');
    if (sizeBytes > LIMITS.MAX_SHARE_BYTES) {
      throw new PayloadTooLargeException({
        error: `Document exceeds ${LIMITS.MAX_SHARE_BYTES} byte limit`,
      });
    }

    try {
      JSON.parse(dto.content);
    } catch {
      throw new BadRequestException({ error: 'Content is not valid JSON' });
    }

    for (let attempt = 0; attempt < LIMITS.ID_GENERATION_RETRIES; attempt++) {
      const id = randomBytes(LIMITS.SHARE_ID_BYTES).toString('base64url');
      try {
        await this.repo.insert({
          id,
          title: dto.title ?? null,
          content: dto.content,
          sizeBytes,
        });
        return { id, sizeBytes };
      } catch (err) {
        if (isUniqueViolation(err) && attempt < LIMITS.ID_GENERATION_RETRIES - 1) {
          continue;
        }
        throw err;
      }
    }

    throw new InternalServerErrorException('Could not allocate unique snippet ID');
  }

  async findById(id: string) {
    if (!PATTERNS.SHARE_ID.test(id)) {
      throw new BadRequestException({ error: 'Invalid snippet ID format' });
    }

    const row = await this.repo.findById(id);
    if (!row) {
      throw new NotFoundException({ error: 'Snippet not found' });
    }

    return {
      id: row.id,
      title: row.title,
      content: row.content,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
    };
  }
}
