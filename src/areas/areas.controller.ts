import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import { CreateAreaDto, UpdateAreaDto } from './area.dto';
import { AreasService } from './areas.service';

@Controller('api/v1/message/areas')
export class AreasController {
  constructor(private readonly areas: AreasService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.areas.list(query);
  }

  @Get('select')
  select() {
    return this.areas.select();
  }

  /** Áreas con `unread_chats`: conversaciones con mensajes del cliente sin leer. */
  @Get('unread')
  unread() {
    return this.areas.withUnread();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.areas.list(query, body.filters);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.areas.get(id);
  }

  @Post()
  create(@Body() body: CreateAreaDto, @ActorId() actorId: number) {
    return this.areas.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateAreaDto, @ActorId() actorId: number) {
    return this.areas.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.areas.remove(id, actorId);
  }
}
