import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { LIMITS } from '../constants.js';
import { ShareRepository } from './share.repository.js';

/**
 * Removes expired shares at startup and then on a timer. Reads already ignore expired
 * shares, so this only reclaims space and makes sure old data is really gone.
 */
@Injectable()
export class ShareCleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ShareCleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(@Inject(ShareRepository) private readonly repo: ShareRepository) {}

  onApplicationBootstrap(): void {
    void this.removeExpired();
    this.timer = setInterval(() => void this.removeExpired(), LIMITS.SHARE_CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async removeExpired(): Promise<void> {
    try {
      const count = await this.repo.deleteExpired(new Date());
      if (count > 0) this.logger.log(`Removed ${count} expired share(s)`);
    } catch (err) {
      this.logger.error('Could not remove expired shares', err instanceof Error ? err.stack : err);
    }
  }
}
