import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { LIMITS } from '../../constants.js';

export class CreateShareDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(LIMITS.MAX_TITLE_LENGTH)
  title?: string;

  /** The JSON document as raw text, so it is stored exactly as written. */
  @IsString({ message: 'content must be a string of JSON text' })
  content!: string;
}
