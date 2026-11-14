import { Module } from '@nestjs/common';
import { AreasModule } from '../areas/areas.module';
import { ConversationsController, ProcessCatalogController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { OutboundService } from './outbound.service';

@Module({
  imports: [AreasModule],
  controllers: [ConversationsController, ProcessCatalogController],
  providers: [ConversationsService, OutboundService],
  exports: [ConversationsService],
})
export class ConversationsModule {}
