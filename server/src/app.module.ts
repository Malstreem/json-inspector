import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RATE_LIMITS } from './constants.js';
import { DatabaseModule } from './db/database.module.js';
import { FetchModule } from './fetch/fetch.module.js';
import { HealthModule } from './health/health.module.js';
import { ShareModule } from './share/share.module.js';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [RATE_LIMITS.DEFAULT],
      errorMessage: 'Too many requests. Please wait a minute and try again.',
    }),
    DatabaseModule,
    HealthModule,
    ShareModule,
    FetchModule,
  ],
  // Runs before every route; controllers can tighten or skip the default limit.
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
