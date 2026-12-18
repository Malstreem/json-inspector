import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateShareDto } from '../dto/create-share.dto.js';

@Injectable()
export class CreateSharePipe implements PipeTransform {
  async transform(value: unknown): Promise<CreateShareDto> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException({ error: 'Invalid request body' });
    }

    const dto = plainToInstance(CreateShareDto, value);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    if (errors.length > 0) {
      throw new BadRequestException({
        error: 'Validation failed',
        details: errors.flatMap((e) => Object.values(e.constraints ?? {})),
      });
    }

    return dto;
  }
}
