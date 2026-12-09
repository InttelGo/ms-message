import { Module } from '@nestjs/common';
import { AreasModule } from '../areas/areas.module';
import { MediaStorage } from '../campaigns/media.storage';
import { ConversationsController, ProcessCatalogController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { OutboundService } from './outbound.service';

@Module({
  imports: [AreasModule],
  controllers: [ConversationsController, ProcessCatalogController],
  providers: [ConversationsService, OutboundService, MediaStorage],
  exports: [ConversationsService],
})
export class ConversationsModule {}
