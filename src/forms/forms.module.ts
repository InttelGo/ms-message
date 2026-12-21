import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { FormResponsesController, FormsController } from './forms.controller';
import { FormsService } from './forms.service';

@Module({
  imports: [ConversationsModule],
  controllers: [FormResponsesController, FormsController],
  providers: [FormsService],
  exports: [FormsService],
})
export class FormsModule {}
