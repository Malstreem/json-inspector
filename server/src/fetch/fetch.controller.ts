import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../constants.js';
import { FetchService } from './fetch.service.js';

@Controller('fetch')
export class FetchController {
  constructor(@Inject(FetchService) private readonly fetchService: FetchService) {}

  @Get()
  @Throttle({ default: RATE_LIMITS.FETCH_PROXY })
  async proxy(@Query('url') rawUrl?: string) {
    if (!rawUrl) {
      throw new BadRequestException({ error: 'Missing url query parameter' });
    }
    return this.fetchService.fetchJson(rawUrl);
  }
}
