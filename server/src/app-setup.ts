import { ValidationPipe, type INestApplication } from '@nestjs/common';
import express from 'express';
import { DEFAULTS, LIMITS } from './constants.js';

export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');

  app.use(express.json({ limit: LIMITS.MAX_SHARE_BODY_BYTES }));

  const corsOrigins = process.env.CORS_ORIGIN?.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins?.length ? corsOrigins : DEFAULTS.CORS_ORIGIN,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    })
  );

  app.enableShutdownHooks();
}
