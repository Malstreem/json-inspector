import { Module } from '@nestjs/common';
import { ShareController } from './share.controller.js';
import { PostgresShareRepository, ShareRepository } from './share.repository.js';
import { ShareService } from './share.service.js';

@Module({
  controllers: [ShareController],
  providers: [
    ShareService,
    {
      provide: ShareRepository,
      useClass: PostgresShareRepository,
    },
  ],
})
export class ShareModule {}
