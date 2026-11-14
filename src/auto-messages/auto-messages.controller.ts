import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import { CreateAutoMessageDto, UpdateAutoMessageDto } from './auto-message.dto';
import { AutoMessagesService } from './auto-messages.service';

@Controller('api/v1/message/auto-messages')
export class AutoMessagesController {
  constructor(private readonly messages: AutoMessagesService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.messages.list(query);
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.messages.list(query, body.filters);
  }

  @Get('key/:key')
  byKey(@Param('key') key: string) {
    return this.messages.getByKey(key);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.messages.get(id);
  }

  @Post()
  create(@Body() body: CreateAutoMessageDto, @ActorId() actorId: number) {
    return this.messages.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateAutoMessageDto, @ActorId() actorId: number) {
    return this.messages.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.messages.remove(id, actorId);
  }
}
