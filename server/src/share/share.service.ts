import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { LIMITS, PATTERNS, SHARE_LIFETIMES_MS } from '../constants.js';
import { isUniqueViolation } from '../lib/errors.js';
import type { CreateShareDto } from './dto/create-share.dto.js';
import { ShareRepository } from './share.repository.js';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class ShareService {
  constructor(@Inject(ShareRepository) private readonly repo: ShareRepository) {}

  async create(dto: CreateShareDto): Promise<{ id: string; deleteToken: string; expiresAt: Date }> {
    const { ciphertext } = dto;
    if (ciphertext.length > LIMITS.MAX_CIPHERTEXT_CHARS) {
      throw new PayloadTooLargeException({ error: 'Document is too large to share' });
    }
    if (ciphertext.length < LIMITS.MIN_CIPHERTEXT_CHARS || PATTERNS.NOT_BASE64URL.test(ciphertext)) {
      throw new BadRequestException({ error: 'ciphertext must be encrypted base64url text' });
    }

    const deleteToken = randomBytes(LIMITS.DELETE_TOKEN_BYTES).toString('base64url');
    const deleteTokenHash = hashToken(deleteToken);
    const expiresAt = new Date(Date.now() + SHARE_LIFETIMES_MS[dto.expiresIn]);

    for (let attempt = 0; attempt < LIMITS.ID_GENERATION_RETRIES; attempt++) {
      const id = randomBytes(LIMITS.SHARE_ID_BYTES).toString('base64url');
      try {
        await this.repo.insert({
          id,
          content: ciphertext,
          encrypted: true,
          sizeBytes: ciphertext.length,
          deleteTokenHash,
          expiresAt,
        });
        return { id, deleteToken, expiresAt };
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
    this.assertValidId(id);
    const snippet = await this.repo.findActive(id, new Date());
    if (!snippet) {
      throw new NotFoundException({ error: 'This share does not exist or has expired' });
    }
    return snippet;
  }

  async delete(id: string, authorization: string | undefined): Promise<void> {
    this.assertValidId(id);
    const token = authorization?.match(/^Bearer (\S+)$/)?.[1];
    // One answer for every failure, so callers cannot probe which IDs exist.
    if (!token || !(await this.repo.deleteWithToken(id, hashToken(token)))) {
      throw new NotFoundException({ error: 'Share not found or delete token is wrong' });
    }
  }

  private assertValidId(id: string): void {
    if (!PATTERNS.SHARE_ID.test(id)) {
      throw new BadRequestException({ error: 'Invalid snippet ID format' });
    }
  }
}
