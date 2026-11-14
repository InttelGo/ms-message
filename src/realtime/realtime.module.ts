import { Global, Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';
import { RealtimeService } from './realtime.service';
import { TypingRegistry } from './typing.registry';

@Global()
@Module({
  providers: [ChatGateway, RealtimeService, TypingRegistry],
  exports: [RealtimeService, TypingRegistry],
})
export class RealtimeModule {}
