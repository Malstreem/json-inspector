import { Module } from '@nestjs/common';
import { FetchController } from './fetch.controller.js';
import { FetchService } from './fetch.service.js';

@Module({
  controllers: [FetchController],
  providers: [FetchService],
})
export class FetchModule {}
