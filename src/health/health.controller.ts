import { Controller, Get } from '@nestjs/common';
import { RawResponse } from '../common/response.interceptor';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';

@Controller('health')
export class HealthController {
  constructor(
    private readonly mongo: MongoService,
    private readonly meta: MetaClient,
  ) {}

  @Get()
  @RawResponse()
  async health() {
    let mongo = 'up';
    try {
      await this.mongo.db.command({ ping: 1 });
    } catch {
      mongo = 'down';
    }
    return { status: mongo === 'up' ? 'healthy' : 'degraded', service: 'ms-message', mongo, meta_configured: this.meta.configured };
  }
}
