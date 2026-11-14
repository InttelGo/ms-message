import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { loadDotEnv, readConfig } from './config/env';

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const { createApp } = await import('./app.factory');
  const config = readConfig();
  const app = await createApp();
  await app.listen(config.port, '0.0.0.0');
  Logger.log(`ms-message escuchando en el puerto ${config.port}`, 'Bootstrap');
}

void bootstrap();
