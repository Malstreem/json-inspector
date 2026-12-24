import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { DEFAULTS } from '../constants.js';
import { DatabaseService } from '../db/database.service.js';

@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get()
  async check() {
    const dbOk = await this.database.checkHealth();
    if (!dbOk) {
      throw new ServiceUnavailableException({
        ok: false,
        service: DEFAULTS.SERVICE_NAME,
        database: 'unreachable',
      });
    }
    return {
      ok: true,
      service: DEFAULTS.SERVICE_NAME,
      database: 'connected',
    };
  }
}
