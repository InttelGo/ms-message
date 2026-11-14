import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import { CreateMapNodeStatusDto, UpdateMapNodeStatusDto } from './map-node-status.dto';
import { MapNodeStatusesService } from './map-node-statuses.service';

@Controller('api/v1/message/map-node-statuses')
export class MapNodeStatusesController {
  constructor(private readonly statuses: MapNodeStatusesService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.statuses.list(query);
  }

  @Get('select')
  select() {
    return this.statuses.select();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.statuses.list(query, body.filters);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.statuses.get(id);
  }

  @Post()
  create(@Body() body: CreateMapNodeStatusDto, @ActorId() actorId: number) {
    return this.statuses.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateMapNodeStatusDto, @ActorId() actorId: number) {
    return this.statuses.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.statuses.remove(id, actorId);
  }
}
