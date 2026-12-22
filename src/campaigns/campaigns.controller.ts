import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import { ActorId } from '../common/actor';
import { RawResponse } from '../common/response.interceptor';
import { MAX_HEADER_IMAGE } from './media.storage';
import { PageQuery } from '../common/pagination';
import { SearchBody } from '../common/search';
import {
  AutoSendDto,
  InstallationFinishedDto,
  CreateCampaignDto,
  CreateCategoryDto,
  CreateTemplateDto,
  SendTemplateDto,
  SendToInstallationDto,
  CreateVariableDto,
  ImportCategoryQuery,
  UpdateCampaignDto,
  UpdateCategoryDto,
  UpdateTemplateDto,
  UpdateVariableDto,
} from './campaign.dto';
import { AutoSendService } from './auto-send.service';
import { CampaignsService } from './campaigns.service';
import { MAX_IMPORT_FILE } from './audience-import';
import { CategoriesService } from './categories.service';
import { TemplatesService } from './templates.service';
import { VariablesService } from './variables.service';

@Controller('api/v1/message/campaigns/templates')
export class TemplatesController {
  constructor(
    private readonly templates: TemplatesService,
    private readonly campaigns: CampaignsService,
    private readonly autoSend: AutoSendService,
  ) {}

  /** ms-installation avisa que el técnico finalizó: se envía la plantilla marcada para ese momento, si hay una. */
  @Post('events/installation-finished')
  @HttpCode(200)
  installationFinished(@Body() body: InstallationFinishedDto, @ActorId() actorId: number) {
    return this.autoSend.installationFinished(body.installation_id, actorId);
  }

  @Put(':id/auto-send')
  configureAutoSend(@Param('id') id: string, @Body() body: AutoSendDto, @ActorId() actorId: number) {
    return this.autoSend.configure(id, body.event ?? null, actorId);
  }

  /** Desde la instalación en App: la plantilla elegida, al número elegido, con los datos de esa instalación. */
  @Post(':id/send-installation')
  @HttpCode(200)
  sendToInstallation(@Param('id') id: string, @Body() body: SendToInstallationDto, @ActorId() actorId: number) {
    return this.autoSend.sendToInstallation(id, body.installation_id, body.phone, actorId);
  }

  @Get(':id/auto-sends')
  autoSends(@Param('id') id: string) {
    return this.autoSend.history(id);
  }

  /**
   * Envía una plantilla aprobada a un solo número con los valores que llegan (ms-verification manda así el enlace
   * de verificación de identidad). `X-User-Id` obligatorio.
   */
  @Post('send')
  @HttpCode(200)
  send(@Body() body: SendTemplateDto, @ActorId() actorId: number) {
    return this.campaigns.sendDirect(body, actorId);
  }

  @Get()
  list(@Query() query: PageQuery) {
    return this.templates.list(query);
  }

  @Get('select')
  select() {
    return this.templates.select();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.templates.list(query, body.filters);
  }

  /** Trae de Meta las plantillas de la cuenta (estado, textos y botones). */
  @Post('sync')
  @HttpCode(200)
  sync(@ActorId() actorId: number) {
    return this.templates.sync(actorId);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.templates.get(id);
  }

  @Post()
  create(@Body() body: CreateTemplateDto, @ActorId() actorId: number) {
    return this.templates.create(body, actorId);
  }

  /** Cómo se verá la plantilla (encabezado, cuerpo con valores de ejemplo, pie y botones). */
  @Get(':id/preview')
  preview(@Param('id') id: string) {
    return this.templates.preview(id);
  }

  /** Imagen del encabezado (JPG o PNG ≤ 5 MB, campo `file`): ejemplo para Meta e imagen por defecto de las campañas. */
  @Post(':id/header-image')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_HEADER_IMAGE + 1 } }))
  saveHeaderImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @ActorId() actorId: number) {
    return this.templates.saveHeaderImage(id, file, actorId);
  }

  @Get(':id/header-image')
  @RawResponse()
  async headerImage(@Param('id') id: string, @Res() response: Response) {
    sendImage(response, await this.templates.headerImage(id));
  }

  @Delete(':id/header-image')
  removeHeaderImage(@Param('id') id: string, @ActorId() actorId: number) {
    return this.templates.removeHeaderImage(id, actorId);
  }

  /** Envía la plantilla a revisión de Meta. */
  @Post(':id/submit')
  @HttpCode(200)
  submit(@Param('id') id: string, @ActorId() actorId: number) {
    return this.templates.submit(id, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateTemplateDto, @ActorId() actorId: number) {
    return this.templates.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.templates.remove(id, actorId);
  }
}

@Controller('api/v1/message/campaigns/variables')
export class VariablesController {
  constructor(private readonly variables: VariablesService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.variables.list(query);
  }

  @Get('select')
  select() {
    return this.variables.select();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.variables.list(query, body.filters);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.variables.get(id);
  }

  @Post()
  create(@Body() body: CreateVariableDto, @ActorId() actorId: number) {
    return this.variables.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateVariableDto, @ActorId() actorId: number) {
    return this.variables.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.variables.remove(id, actorId);
  }
}

@Controller('api/v1/message/campaigns/categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.categories.list(query);
  }

  @Get('select')
  select() {
    return this.categories.select();
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.categories.list(query, body.filters);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.categories.get(id);
  }

  /** Destinatarios que saldrían hoy de la categoría. */
  @Get(':id/audience')
  audience(@Param('id') id: string, @Query('limit') limit?: string) {
    return this.categories.preview(id, Number(limit) || 50);
  }

  /** Revisa un Excel (campo `file`) con ids de clientes o servicios: registrados, no registrados y sin teléfono. No guarda. */
  @Post('import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_FILE + 1 } }))
  checkImport(@Query() query: ImportCategoryQuery, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.categories.checkImport(file, query.type);
  }

  @Post()
  create(@Body() body: CreateCategoryDto, @ActorId() actorId: number) {
    return this.categories.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateCategoryDto, @ActorId() actorId: number) {
    return this.categories.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.categories.remove(id, actorId);
  }
}

@Controller('api/v1/message/campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  list(@Query() query: PageQuery) {
    return this.campaigns.list(query);
  }

  @Post('search')
  @HttpCode(200)
  search(@Query() query: PageQuery, @Body() body: SearchBody) {
    return this.campaigns.list(query, body.filters);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.campaigns.get(id);
  }

  /** Métricas: a quién no le llegó (y por qué), quién lo recibió, quién solo lo vio y quién respondió. */
  @Get(':id/stats')
  stats(@Param('id') id: string) {
    return this.campaigns.stats(id);
  }

  /** Cómo le llegará el mensaje a un destinatario (`recipient`: id o teléfono; vacío: el primero). */
  @Get(':id/preview')
  preview(@Param('id') id: string, @Query('recipient') recipient?: string) {
    return this.campaigns.preview(id, recipient);
  }

  /** Imagen propia de la campaña (JPG o PNG ≤ 5 MB, campo `file`); sin ella se usa la de la plantilla. */
  @Post(':id/header-image')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_HEADER_IMAGE + 1 } }))
  saveHeaderImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @ActorId() actorId: number) {
    return this.campaigns.saveHeaderImage(id, file, actorId);
  }

  /** La imagen que se enviará (la de la campaña o la de la plantilla). */
  @Get(':id/header-image')
  @RawResponse()
  async headerImage(@Param('id') id: string, @Res() response: Response) {
    sendImage(response, await this.campaigns.headerImage(id));
  }

  @Delete(':id/header-image')
  removeHeaderImage(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.removeHeaderImage(id, actorId);
  }

  @Get(':id/recipients')
  recipients(@Param('id') id: string, @Query() query: PageQuery) {
    return this.campaigns.recipients(id, query);
  }

  @Post(':id/recipients/search')
  @HttpCode(200)
  searchRecipients(@Param('id') id: string, @Query() query: PageQuery, @Body() body: SearchBody) {
    return this.campaigns.recipients(id, query, body.filters);
  }

  @Post()
  create(@Body() body: CreateCampaignDto, @ActorId() actorId: number) {
    return this.campaigns.create(body, actorId);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: UpdateCampaignDto, @ActorId() actorId: number) {
    return this.campaigns.update(id, body, actorId);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.remove(id, actorId);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.start(id, actorId);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.pause(id, actorId);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.resume(id, actorId);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @ActorId() actorId: number) {
    return this.campaigns.cancel(id, actorId);
  }
}

function sendImage(response: Response, file: { stream: Readable; size: number; mime_type: string; name: string }): void {
  response.setHeader('Content-Type', file.mime_type);
  response.setHeader('Content-Length', String(file.size));
  response.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.name)}"`);
  response.setHeader('Cache-Control', 'private, max-age=300');
  file.stream.pipe(response);
}
