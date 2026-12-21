import { Module } from '@nestjs/common';
import { BotModule } from '../bot/bot.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { FormsModule } from '../forms/forms.module';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';

@Module({
  imports: [ConversationsModule, CampaignsModule, BotModule, FormsModule],
  controllers: [WebhookController],
  providers: [WebhookService],
})
export class WebhookModule {}
