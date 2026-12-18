import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { FetchService } from './fetch.service.js';

@Controller('fetch')
export class FetchController {
  constructor(@Inject(FetchService) private readonly fetchService: FetchService) {}

  @Get()
  async proxy(@Query('url') rawUrl?: string) {
    if (!rawUrl) {
      throw new BadRequestException({ error: 'Missing url query parameter' });
    }
    return this.fetchService.fetchJson(rawUrl);
  }
}
