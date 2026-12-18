import { HttpException, Injectable } from '@nestjs/common';
import { SafeFetchError } from '../lib/errors.js';
import { safeFetchJsonText } from '../lib/safe-fetch.js';

@Injectable()
export class FetchService {
  async fetchJson(url: string) {
    try {
      return await safeFetchJsonText(url);
    } catch (err) {
      if (err instanceof SafeFetchError) {
        throw new HttpException({ error: err.message }, err.status);
      }
      throw err;
    }
  }
}
