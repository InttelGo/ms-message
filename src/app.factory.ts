import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { BadRequest } from './common/exceptions';
import { readConfig } from './config/env';

export async function createApp(): Promise<NestExpressApplication> {
  const config = readConfig();
  // rawBody: la firma del webhook de Meta se calcula sobre el body tal cual llegó.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: config.app_env === 'test' ? ['error'] : ['error', 'warn', 'log'] });
  app.useBodyParser('json', { limit: '5mb' });
  app.enableCors({ origin: config.cors_origins, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      // El proxy agrega `usuario` y `origen` al body: se descartan sin error.
      forbidNonWhitelisted: false,
      exceptionFactory: (errors) =>
        new BadRequest(
          errors
            .flatMap((error) => [
              ...Object.values(error.constraints ?? {}),
              ...(error.children ?? []).flatMap((child) => Object.values(child.constraints ?? {})),
            ])
            .join('; ') || 'Datos inválidos',
        ),
    }),
  );
  app.enableShutdownHooks();
  return app;
}
