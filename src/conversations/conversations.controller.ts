import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { APP_CONFIG, AppConfig } from '../config/env';
import { ActorId } from '../common/actor';
import { BadRequest } from '../common/exceptions';
import { checkFile } from '../common/file-guard';
import { RawResponse } from '../common/response.interceptor';
import { MetaClient } from '../integrations/meta.client';
import { ProcessClient, ProcessKind } from '../integrations/process.client';
import { ProductsService } from '../products/products.service';
import {
  ConversationListQuery,
  ConversationStatusQuery,
  MarkReadDto,
  MessageSearchQuery,
  MessagesQuery,
  ProcessQuery,
  ProcessSearchDto,
  RedirectDto,
  SendMessageDto,
  RefreshPhonesDto,
  UpdateConversationDto,
} from './conversation.dto';
import { ConversationsService } from './conversations.service';
import { OutboundService } from './outbound.service';

const MAX_UPLOAD = 100 * 1024 * 1024;
/** Campos que agrega el proxy al body y no son del otro microservicio. */
const PROXY_FIELDS = ['usuario', 'cliente', 'origen', 'token'];

@Controller('api/v1/message/conversations')
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly outbound: OutboundService,
    private readonly meta: MetaClient,
    private readonly processes: ProcessClient,
    private readonly products: ProductsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  list(@Query() query: ConversationListQuery) {
    return this.conversations.list(query);
  }

  @Get('status')
  status(@Query() query: ConversationStatusQuery) {
    return this.conversations.status(query);
  }

  /** ms-service avisa que cambiaron estos teléfonos: { phones: ["3001112233", ...] }. */
  @Post('phones/refresh')
  @HttpCode(200)
  refreshPhones(@Body() body: RefreshPhonesDto) {
    return this.conversations.refreshPhones(body.phones);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.conversations.get(id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateConversationDto) {
    return this.conversations.update(id, body);
  }

  @Post(':id/service/refresh')
  @HttpCode(200)
  refreshService(@Param('id') id: string) {
    return this.conversations.refreshService(id);
  }

  @Post(':id/redirection')
  redirect(@Param('id') id: string, @Body() body: RedirectDto, @ActorId() actorId: number) {
    return this.conversations.redirect(id, body, actorId);
  }

  // ─── Mensajes ─────────────────────────────────────────────────────────────

  @Get(':id/messages')
  messages(@Param('id') id: string, @Query() query: MessagesQuery) {
    return this.conversations.messages(id, query);
  }

  @Get(':id/messages/search')
  searchMessages(@Param('id') id: string, @Query() query: MessageSearchQuery) {
    return this.conversations.searchMessages(id, query);
  }

  /** Plantilla aprobada lista para enviar aquí: textos y variables llenas con los datos del cliente. */
  @Get(':id/templates/:template_id')
  templateDraft(@Param('id') id: string, @Param('template_id') templateId: string) {
    return this.outbound.templateDraft(id, templateId);
  }

  @Post(':id/messages')
  send(@Param('id') id: string, @Body() body: SendMessageDto, @ActorId() actorId: number) {
    return this.outbound.send(id, body, actorId);
  }

  /** Vuelve a enviar un mensaje que falló (texto, archivo, ubicación o plantilla). */
  @Post(':id/messages/:message_id/retry')
  @HttpCode(200)
  retry(@Param('id') id: string, @Param('message_id') messageId: string, @ActorId() actorId: number) {
    return this.outbound.retry(id, messageId, actorId);
  }

  @Put(':id/messages/read')
  markAllRead(@Param('id') id: string) {
    return this.conversations.markAllRead(id);
  }

  @Put(':id/messages/:message_id')
  markRead(@Param('id') id: string, @Param('message_id') messageId: string, @Body() body: MarkReadDto) {
    return this.conversations.markRead(id, messageId, body.is_read);
  }

  /** Sube un archivo a Meta (campo `file`) y devuelve `media_id` para enviarlo en `POST /messages`. */
  @Post(':id/media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD } }))
  async upload(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    const conversation = await this.conversations.summary(id);
    if (!file) throw new BadRequest('No se recibió ningún archivo (campo file)');
    checkFile(file);
    const mediaId = await this.meta.uploadMedia(file, await this.products.numberFor(conversation.product_id));
    return { media_id: mediaId, mime_type: file.mimetype, file_name: file.originalname, size: file.size };
  }

  /** Descarga un archivo de la conversación desde Meta (imagen, audio, documento…). */
  @Get(':id/media/:media_id')
  @RawResponse()
  async download(@Param('id') id: string, @Param('media_id') mediaId: string, @Query('download') download: string, @Res() response: Response) {
    await this.conversations.summary(id);
    const file = await this.meta.downloadMedia(mediaId);
    response.setHeader('Content-Type', file.content_type);
    if (file.content_length) response.setHeader('Content-Length', file.content_length);
    const disposition = download === 'true' || download === '1' ? 'attachment' : 'inline';
    response.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(file.file_name)}"`);
    Readable.fromWeb(file.body as any).pipe(response);
  }

  // ─── Procesos del cliente en ms-ticket y ms-work ──────────────────────────

  @Get(':id/tickets')
  tickets(@Param('id') id: string, @Query() query: ProcessQuery) {
    return this.listProcesses('ticket', id, query);
  }

  @Post(':id/tickets/search')
  @HttpCode(200)
  searchTickets(@Param('id') id: string, @Query() query: ProcessQuery, @Body() body: ProcessSearchDto) {
    return this.listProcesses('ticket', id, query, body.filters ?? []);
  }

  @Post(':id/tickets')
  createTicket(@Param('id') id: string, @Query() query: ProcessQuery, @Body() body: Record<string, unknown>, @ActorId() actorId: number) {
    const payload = this.clean(body);
    if (payload.origin_id === undefined && this.config.chat.ticket_origin_id) payload.origin_id = this.config.chat.ticket_origin_id;
    return this.createProcess('ticket', id, query, payload, actorId);
  }

  @Get(':id/works')
  works(@Param('id') id: string, @Query() query: ProcessQuery) {
    return this.listProcesses('work', id, query);
  }

  @Post(':id/works/search')
  @HttpCode(200)
  searchWorks(@Param('id') id: string, @Query() query: ProcessQuery, @Body() body: ProcessSearchDto) {
    return this.listProcesses('work', id, query, body.filters ?? []);
  }

  @Post(':id/works')
  createWork(@Param('id') id: string, @Query() query: ProcessQuery, @Body() body: Record<string, unknown>, @ActorId() actorId: number) {
    return this.createProcess('work', id, query, this.clean(body), actorId);
  }

  private async listProcesses(kind: ProcessKind, id: string, query: ProcessQuery, filters?: unknown[]) {
    const serviceId = await this.serviceOf(id, query.service_id);
    const page = { skip: query.skip, limit: query.limit, sort_by: query.sort_by, sort_order: query.sort_order };
    const data = filters ? await this.processes.search(kind, serviceId, page, filters) : await this.processes.list(kind, serviceId, page);
    return { service_id: serviceId, ...(data as object) };
  }

  private async createProcess(kind: ProcessKind, id: string, query: ProcessQuery, body: Record<string, unknown>, actorId: number) {
    const serviceId = await this.serviceOf(id, query.service_id);
    return this.processes.create(kind, serviceId, body, actorId);
  }

  private async serviceOf(id: string, requested?: number): Promise<number> {
    const conversation = await this.conversations.summary(id);
    if (requested) {
      if (requested !== conversation.service_id && !(conversation.service_ids ?? []).includes(requested)) {
        throw new BadRequest(`El servicio ${requested} no está asociado a esta conversación`);
      }
      return requested;
    }
    if (!conversation.service_id) {
      throw new BadRequest('La conversación no tiene un servicio asociado; asígnalo con PUT /conversations/{id} (service_id)');
    }
    return conversation.service_id;
  }

  private clean(body: Record<string, unknown>): Record<string, unknown> {
    const payload: Record<string, unknown> = { ...(body ?? {}) };
    for (const field of PROXY_FIELDS) delete payload[field];
    return payload;
  }
}

/** Catálogos de ms-ticket y ms-work para los formularios del chat (tipos, estados, orígenes). */
@Controller('api/v1/message/processes')
export class ProcessCatalogController {
  constructor(private readonly processes: ProcessClient) {}

  @Get(':kind/:catalog/select')
  select(@Param('kind') kind: string, @Param('catalog') catalog: string) {
    if (kind !== 'ticket' && kind !== 'work') throw new BadRequest('kind debe ser ticket o work');
    if (!['types', 'statuses', 'origins'].includes(catalog)) throw new BadRequest('catalog debe ser types, statuses u origins');
    if (kind === 'work' && catalog === 'origins') throw new BadRequest('ms-work no maneja orígenes');
    return this.processes.select(kind, catalog as 'types' | 'statuses' | 'origins');
  }
}

