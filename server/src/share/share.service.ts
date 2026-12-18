import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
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
    const serialized = JSON.stringify(dto.data);
    const sizeBytes = Buffer.byteLength(serialized, 'utf8');

    for (let attempt = 0; attempt < LIMITS.ID_GENERATION_RETRIES; attempt++) {
      const id = randomBytes(LIMITS.SHARE_ID_BYTES).toString('base64url');
      try {
        await this.repo.insert({
          id,
          title: dto.title ?? null,
          data: dto.data,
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
      data: row.data,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
    };
  }
}
