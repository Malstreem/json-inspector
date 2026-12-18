import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { CreateShareDto } from './dto/create-share.dto.js';
import { CreateSharePipe } from './pipes/create-share.pipe.js';
import { ShareService } from './share.service.js';

@Controller('share')
export class ShareController {
  constructor(@Inject(ShareService) private readonly shareService: ShareService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body(CreateSharePipe) dto: CreateShareDto) {
    return this.shareService.create(dto);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.shareService.findById(id);
  }
}
