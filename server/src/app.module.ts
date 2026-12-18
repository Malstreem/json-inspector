import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module.js';
import { FetchModule } from './fetch/fetch.module.js';
import { HealthModule } from './health/health.module.js';
import { ShareModule } from './share/share.module.js';

@Module({
  imports: [DatabaseModule, HealthModule, ShareModule, FetchModule],
})
export class AppModule {}
