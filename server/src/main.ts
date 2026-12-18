import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app-setup.js';
import { DEFAULTS } from './constants.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);

  const port = Number(process.env.PORT ?? DEFAULTS.PORT);
  await app.listen(port);
  console.log(`JSON Inspector NestJS API listening on http://localhost:${port}/api`);
}

void bootstrap();
