import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ActorId } from '../common/actor';
import { BadRequest } from '../common/exceptions';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import type { FormTargetType } from '../database/documents';
import { FORM_TARGET_TYPES } from '../database/schemas';
import { CreateFormDto, FormMetricsQuery, LinkResponseDto, SendFormDto, TargetRatingsDto, UpdateFormDto } from './forms.dto';
import { FormsService } from './forms.service';

/** Respuestas de los formularios (rutas fijas: van antes que /forms/:id). */
@Controller('api/v1/message/campaigns/forms/responses')
export class FormResponsesController {
  constructor(private readonly forms: FormsService) {}

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.forms.responses(query, body.filters);
  }

  /** Respuestas de una instalación, ticket, tarea, servicio o cliente (para su detalle). */
  @Get('target/:type/:id')
  ofTarget(@Param('type') type: string, @Param('id', ParseIntPipe) id: number) {
    if (!(FORM_TARGET_TYPES as readonly string[]).includes(type) || type === 'none') throw new BadRequest('Tipo de asociación no válido');
    return this.forms.ofTarget(type as FormTargetType, id);
  }

  /** Calificación que dio el cliente en cada uno (reporte de técnicos de ms-installation). */
  @Post('target/:type/ratings')
  @HttpCode(200)
  ratings(@Param('type') type: string, @Body() body: TargetRatingsDto) {
    if (!(FORM_TARGET_TYPES as readonly string[]).includes(type) || type === 'none') throw new BadRequest('Tipo de asociación no válido');
    return this.forms.ratings(type as FormTargetType, body.target_ids);
  }

  @Put(':id/link')
  link(@Param('id') id: string, @Body() body: LinkResponseDto, @ActorId() actorId: number) {
    return this.forms.link(id, body, actorId);
  }
}

/** Formularios de WhatsApp (WhatsApp Flows). */
@Controller('api/v1/message/campaigns/forms')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.forms.list(query);
  }

  @Get('select')
  select() {
    return this.forms.select();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.forms.list(query, body.filters);
  }

  /** Trae de Meta el estado de todos los formularios que ya están allá. */
  @Post('sync')
  @HttpCode(200)
  sync() {
    return this.forms.sync();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.forms.get(id);
  }

  /** Promedios, evolución y de qué hablan los comentarios. */
  @Get(':id/metrics')
  metrics(@Param('id') id: string, @Query() query: FormMetricsQuery) {
    return this.forms.metrics(id, query);
  }

  @Post()
  create(@Body() body: CreateFormDto, @ActorId() actorId: number) {
    return this.forms.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateFormDto, @ActorId() actorId: number) {
    return this.forms.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.forms.remove(id, actorId);
  }

  /** Crea el Flow en Meta (o lo actualiza si sigue en borrador) y sube el formulario. */
  @Post(':id/submit')
  @HttpCode(200)
  submit(@Param('id') id: string, @ActorId() actorId: number) {
    return this.forms.submit(id, actorId);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string, @ActorId() actorId: number) {
    return this.forms.publish(id, actorId);
  }

  @Post(':id/deprecate')
  @HttpCode(200)
  deprecate(@Param('id') id: string, @ActorId() actorId: number) {
    return this.forms.deprecate(id, actorId);
  }

  /** Estado, errores y vista previa desde Meta. */
  @Post(':id/refresh')
  @HttpCode(200)
  refresh(@Param('id') id: string) {
    return this.forms.refresh(id);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id') id: string, @Body() body: SendFormDto, @ActorId() actorId: number) {
    return this.forms.send(id, body, actorId);
  }
}
