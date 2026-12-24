import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../constants.js';
import { CreateShareDto } from './dto/create-share.dto.js';
import { CreateSharePipe } from './pipes/create-share.pipe.js';
import { ShareService } from './share.service.js';

@Controller('share')
export class ShareController {
  constructor(@Inject(ShareService) private readonly shareService: ShareService) {}

  @Post()
  @Throttle({ default: RATE_LIMITS.CREATE_SHARE })
  @HttpCode(HttpStatus.CREATED)
  create(@Body(CreateSharePipe) dto: CreateShareDto) {
    return this.shareService.create(dto);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.shareService.findById(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string, @Headers('authorization') authorization?: string) {
    return this.shareService.delete(id, authorization);
  }
}
