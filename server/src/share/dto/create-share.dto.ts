import { Transform } from 'class-transformer';
import { IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { LIMITS } from '../../constants.js';

export class CreateShareDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(LIMITS.MAX_TITLE_LENGTH)
  title?: string;

  @IsDefined({ message: 'JSON data is required' })
  data!: unknown;
}
