import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import { CreateFlowDto, FlowBodyDto, FlowUserStateDto, ToggleFlowDto } from './flow.dto';
import { FlowUserStatesService } from './flow-user-states.service';
import { FlowsService } from './flows.service';

@Controller('api/v1/message/flows')
export class FlowsController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.flows.list(query);
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.flows.list(query, body.filters);
  }

  @Get('key/:key')
  byKey(@Param('key') key: string) {
    return this.flows.getByKey(key);
  }

  @Get('key/:key/graph')
  graph(@Param('key') key: string) {
    return this.flows.graphByKey(key);
  }

  @Post()
  create(@Body() body: CreateFlowDto, @ActorId() actorId: number) {
    return this.flows.create(body, actorId);
  }

  @Put('key/:key')
  update(@Param('key') key: string, @Body() body: FlowBodyDto, @ActorId() actorId: number) {
    return this.flows.update(key, body, actorId);
  }

  @Put(':id/active')
  toggle(@Param('id') id: string, @Body() body: ToggleFlowDto, @ActorId() actorId: number) {
    return this.flows.toggleActive(id, body.active, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.flows.remove(id, actorId);
  }
}

@Controller('api/v1/message/flow-user-states')
export class FlowUserStatesController {
  constructor(private readonly states: FlowUserStatesService) {}

  /** `product_id` (query) elige el número; sin él se usa el id tal cual (estados viejos o `wa_id:product_id`). */
  @Get(':user_id')
  get(@Param('user_id') userId: string, @Query('product_id') productId?: string) {
    return this.states.get(userId, productId);
  }

  @Put(':user_id')
  upsert(@Param('user_id') userId: string, @Body() body: FlowUserStateDto, @Query('product_id') productId?: string) {
    return this.states.save({ user_id: userId, product_id: productId ?? null, ...body, flow_key: body.flow_key ?? null });
  }

  @Delete(':user_id')
  clear(@Param('user_id') userId: string, @Query('product_id') productId?: string) {
    return this.states.clear(userId, productId);
  }
}
