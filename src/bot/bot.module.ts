import { Module } from '@nestjs/common';
import { AutoMessagesModule } from '../auto-messages/auto-messages.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { FlowsModule } from '../flows/flows.module';
import { BotService } from './bot.service';
import { ChatScheduleService } from './chat-schedule.service';
import { ComboPayService } from './combopay.service';

@Module({
  imports: [ConversationsModule, FlowsModule, AutoMessagesModule],
  providers: [BotService, ChatScheduleService, ComboPayService],
  exports: [BotService],
})
export class BotModule {}
