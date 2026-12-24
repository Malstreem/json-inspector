import { IsIn, IsString } from 'class-validator';
import { SHARE_LIFETIMES_MS, type ShareLifetime } from '../../constants.js';

export class CreateShareDto {
  /** The document, already encrypted by the browser, as base64url text. */
  @IsString({ message: 'ciphertext must be a string' })
  ciphertext!: string;

  @IsIn(Object.keys(SHARE_LIFETIMES_MS), {
    message: `expiresIn must be one of: ${Object.keys(SHARE_LIFETIMES_MS).join(', ')}`,
  })
  expiresIn!: ShareLifetime;
}
