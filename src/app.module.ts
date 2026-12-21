import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AreasModule } from './areas/areas.module';
import { AutoMessagesModule } from './auto-messages/auto-messages.module';
import { QuickResponsesModule } from './quick-responses/quick-responses.module';
import { BotModule } from './bot/bot.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { ResponseInterceptor } from './common/response.interceptor';
import { APP_CONFIG, readConfig } from './config/env';
import { ConversationsModule } from './conversations/conversations.module';
import { DatabaseModule } from './database/database.module';
import { FlowsModule } from './flows/flows.module';
import { FormsModule } from './forms/forms.module';
import { HealthController } from './health/health.controller';
import { IntegrationsModule } from './integrations/integrations.module';
import { MapNodeStatusesModule } from './map-node-statuses/map-node-statuses.module';
import { ProductsModule } from './products/products.module';
import { RealtimeModule } from './realtime/realtime.module';
import { WebhookModule } from './webhook/webhook.module';

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: readConfig }],
  exports: [APP_CONFIG],
})
class ConfigModule {}

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    IntegrationsModule,
    RealtimeModule,
    ProductsModule,
    AreasModule,
    AutoMessagesModule,
    QuickResponsesModule,
    MapNodeStatusesModule,
    FlowsModule,
    ConversationsModule,
    BotModule,
    // Antes que campañas: GET /campaigns/forms no debe caer en GET /campaigns/:id.
    FormsModule,
    CampaignsModule,
    WebhookModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
  ],
})
export class AppModule {}
