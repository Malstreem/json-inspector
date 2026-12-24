import { ValidationPipe, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import { DEFAULTS, LIMITS } from './constants.js';

export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');

  // Behind a reverse proxy every request appears to come from the proxy's own address, which
  // would make all visitors share one rate limit. This says how many proxies to look past.
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (proxyHops > 0) {
    (app as NestExpressApplication).set('trust proxy', proxyHops);
  }

  app.use(express.json({ limit: LIMITS.MAX_REQUEST_BODY_BYTES }));

  const corsOrigins = process.env.CORS_ORIGIN?.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins?.length ? corsOrigins : DEFAULTS.CORS_ORIGIN,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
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
