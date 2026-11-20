import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { SearchBody } from '../common/search';
import { CreateQuickResponseDto, QuickResponseQuery, UpdateQuickResponseDto } from './quick-response.dto';
import { QuickResponsesService } from './quick-responses.service';

/**
 * Respuestas rápidas de los asesores (antes en backend_pipelines, colección `quickanswers`).
 * Las rutas fijas (`me`, `user/:id`, `search`) van antes de `:id`.
 */
@Controller('api/v1/message/quick-responses')
export class QuickResponsesController {
  constructor(private readonly quickResponses: QuickResponsesService) {}

  /** Todas; `?user_id=` y `?active=` filtran. */
  @Get()
  list(@Query() query: QuickResponseQuery) {
    return this.quickResponses.list(query);
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: QuickResponseQuery, @Body() body: SearchBody) {
    return this.quickResponses.list(query, body.filters);
  }

  /** Las del usuario que consulta (X-User-Id): las usa el chat. */
  @Get('me')
  mine(@Query() query: QuickResponseQuery, @ActorId() actorId: number) {
    return this.quickResponses.list(query, undefined, actorId);
  }

  @Post('me/search')
  @HttpCode(200)
  searchMine(@Query() query: QuickResponseQuery, @Body() body: SearchBody, @ActorId() actorId: number) {
    return this.quickResponses.list(query, body.filters, actorId);
  }

  @Get('user/:userId')
  byUser(@Param('userId', ParseIntPipe) userId: number, @Query() query: QuickResponseQuery) {
    return this.quickResponses.list(query, undefined, userId);
  }

  @Post('user/:userId/search')
  @HttpCode(200)
  searchByUser(@Param('userId', ParseIntPipe) userId: number, @Query() query: QuickResponseQuery, @Body() body: SearchBody) {
    return this.quickResponses.list(query, body.filters, userId);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.quickResponses.get(id);
  }

  @Post()
  create(@Body() body: CreateQuickResponseDto, @ActorId() actorId: number) {
    return this.quickResponses.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateQuickResponseDto, @ActorId() actorId: number) {
    return this.quickResponses.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.quickResponses.remove(id, actorId);
  }
}
