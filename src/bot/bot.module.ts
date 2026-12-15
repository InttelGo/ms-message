import { Module } from '@nestjs/common';
import { AutoMessagesModule } from '../auto-messages/auto-messages.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { FlowsModule } from '../flows/flows.module';
import { BotService } from './bot.service';
import { ChatConfigController } from './chat-config.controller';
import { ChatScheduleService } from './chat-schedule.service';
import { ComboPayService } from './combopay.service';
import { ConditionEvaluator } from './condition-evaluator';

@Module({
  imports: [ConversationsModule, FlowsModule, AutoMessagesModule],
  controllers: [ChatConfigController],
  providers: [BotService, ConditionEvaluator, ChatScheduleService, ComboPayService],
  exports: [BotService, ChatScheduleService, ComboPayService],
})
export class BotModule {}
