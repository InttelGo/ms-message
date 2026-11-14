import { Module } from '@nestjs/common';
import { FlowsController, FlowUserStatesController } from './flows.controller';
import { FlowUserStatesService } from './flow-user-states.service';
import { FlowsService } from './flows.service';

@Module({
  controllers: [FlowsController, FlowUserStatesController],
  providers: [FlowsService, FlowUserStatesService],
  exports: [FlowsService, FlowUserStatesService],
})
export class FlowsModule {}
