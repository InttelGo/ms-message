import { Injectable } from '@nestjs/common';
import { BadRequest, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { snapshot } from '../campaigns/audience.service';
import { resolveParameters } from '../campaigns/campaigns.service';
import { MediaStorage } from '../campaigns/media.storage';
import { renderPreview, renderTemplateText, TemplateParameters, templatePayload, templateSlots } from '../campaigns/template-payload';
import { templateImagePath } from '../campaigns/templates.service';
import type { CampaignTemplateDoc, CampaignVariableDoc, MessageDoc, SentTemplate } from '../database/documents';
import { ServiceClient } from '../integrations/service.client';
import { PaymentClient } from '../integrations/payment.client';
import { ProcessDataClient } from '../integrations/process-data.client';
import type { MessageType } from '../database/schemas';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';
import { flowStateId, ProductsService } from '../products/products.service';
import { SendMessageDto } from './conversation.dto';
import { ConversationsService, ConversationSummary } from './conversations.service';

const DEFAULT_CONTENT: Record<string, string> = {
  image: 'Imagen enviada',
  video: 'Video enviado',
  document: 'Documento enviado',
  audio: 'Audio enviado',
  sticker: 'Sticker enviado',
  location: 'Ubicación enviada',
};

/** Mensajes que manda el asesor desde el App. */
@Injectable()
export class OutboundService {
  constructor(
    private readonly mongo: MongoService,
    private readonly conversations: ConversationsService,
    private readonly meta: MetaClient,
    private readonly products: ProductsService,
    private readonly services: ServiceClient,
    private readonly storage: MediaStorage,
    private readonly payments: PaymentClient,
    private readonly processes: ProcessDataClient,
  ) {}

  async send(id: string, body: SendMessageDto, actorId: number): Promise<{ conversation: ConversationSummary; message: MessageDoc }> {
    const conversation = await this.conversations.summary(id);
    // La respuesta sale por el número (producto) al que escribió el cliente.
    const from = await this.products.numberFor(conversation.product_id);
    const { payload, message } = await this.build(body, conversation, from);
    const wamid = await this.meta.send(
      {
        to: conversation.phone,
        ...payload,
        ...(body.reply_to ? { context: { message_id: body.reply_to } } : {}),
      },
      from,
    );
    const stored: MessageDoc = {
      ...message,
      message_id: wamid,
      timestamp: Date.now(),
      is_read: false,
      status: 'sent',
      sender: await this.conversations.agentSender(actorId),
      ...(body.reply_to ? { reply_to: body.reply_to } : {}),
      payload,
    };
    const updated = await this.conversations.recordOutbound(conversation._id, stored, 'agent');
    await this.closeBotFlow(conversation);
    return { conversation: updated ?? conversation, message: stored };
  }

  /**
   * Reintenta un mensaje que salió y falló: lo vuelve a enviar por el mismo número y queda como mensaje nuevo
   * (`retry_of`); el fallido queda marcado con `retried_by`. Usa lo que se mandó a Meta; los mensajes de antes de
   * guardarlo se arman otra vez desde lo guardado (texto, archivo, ubicación) y las plantillas con sus variables
   * llenas de nuevo con los datos actuales del cliente.
   */
  async retry(id: string, messageId: string, actorId: number): Promise<{ conversation: ConversationSummary; message: MessageDoc; retried: string }> {
    const conversation = await this.conversations.summary(id);
    const found = await this.mongo.conversations.findOne(
      { _id: conversation._id, 'messages.message_id': messageId },
      { projection: { 'messages.$': 1 } },
    );
    const original = found?.messages?.[0];
    if (!original) throw new NotFound('El mensaje no existe');
    if (original.sender?.is_client) throw new BadRequest('Solo se reintentan mensajes que salieron');
    if (original.status !== 'failed') throw new BadRequest('Solo se reintentan mensajes que fallaron');
    if (original.retried_by) throw new BadRequest('Este mensaje ya se reintentó');
    const from = await this.products.numberFor(conversation.product_id);
    const { payload, message } = await this.retryPayload(original, conversation, from);
    const wamid = await this.meta.send(
      { to: conversation.phone, ...payload, ...(original.reply_to ? { context: { message_id: original.reply_to } } : {}) },
      from,
    );
    const stored: MessageDoc = {
      ...message,
      message_id: wamid,
      timestamp: Date.now(),
      is_read: false,
      status: 'sent',
      sender: await this.conversations.agentSender(actorId),
      ...(original.reply_to ? { reply_to: original.reply_to } : {}),
      payload,
      retry_of: original.message_id,
    };
    await this.mongo.conversations.updateOne(
      { _id: conversation._id, 'messages.message_id': messageId },
      { $set: { 'messages.$.retried_by': wamid, 'messages.$.update_at': new Date() } },
    );
    const updated = await this.conversations.recordOutbound(conversation._id, stored, 'agent');
    return { conversation: updated ?? conversation, message: stored, retried: messageId };
  }

  private async retryPayload(
    original: MessageDoc,
    conversation: ConversationSummary,
    from: string | null,
  ): Promise<{ payload: Record<string, unknown>; message: Omit<MessageDoc, 'message_id' | 'timestamp' | 'sender'> }> {
    const copy = {
      type: original.type,
      content: original.content ?? null,
      ...(original.document_url ? { document_url: original.document_url } : {}),
      ...(original.file_name ? { file_name: original.file_name } : {}),
      ...(original.mime_type ? { mime_type: original.mime_type } : {}),
      ...(original.location ? { location: original.location } : {}),
      ...(original.template ? { template: original.template } : {}),
    } as Omit<MessageDoc, 'message_id' | 'timestamp' | 'sender'>;
    if (original.payload && typeof original.payload === 'object') {
      const { to: _to, context: _context, ...payload } = original.payload as Record<string, unknown>;
      return { payload, message: copy };
    }
    switch (original.type) {
      case 'text':
        if (!original.content?.trim()) throw new BadRequest('El mensaje no tiene texto para reenviar');
        return { payload: { type: 'text', text: { body: original.content, preview_url: true } }, message: copy };
      case 'image':
      case 'video':
      case 'document':
      case 'audio':
      case 'sticker': {
        // Meta guarda el archivo subido 30 días: después hay que volver a subirlo.
        if (!original.document_url) throw new BadRequest('El mensaje no tiene el archivo para reenviar');
        const media: Record<string, unknown> = { id: original.document_url };
        const caption = original.content && !Object.values(DEFAULT_CONTENT).includes(original.content) ? original.content : null;
        if (caption && ['image', 'video', 'document'].includes(original.type) && original.content !== original.file_name) media.caption = caption;
        if (original.type === 'document' && original.file_name) media.filename = original.file_name;
        return { payload: { type: original.type, [original.type]: media }, message: copy };
      }
      case 'location':
        if (!original.location) throw new BadRequest('El mensaje no tiene la ubicación para reenviar');
        return { payload: { type: 'location', location: original.location }, message: copy };
      case 'template': {
        if (!original.template?.id) throw new BadRequest('No se sabe qué plantilla era: envíala otra vez desde las plantillas');
        // La plantilla se arma de nuevo (aprobada, con sus variables llenas con los datos actuales del cliente).
        const rebuilt = await this.buildTemplate({ type: 'template', template_id: original.template.id } as SendMessageDto, conversation, from);
        return { payload: rebuilt.payload, message: { ...copy, ...rebuilt.message } };
      }
      default:
        throw new BadRequest(`Los mensajes de tipo ${original.type} no se pueden reintentar`);
    }
  }

  /**
   * El asesor intervino: si el cliente iba en un flujo del bot, el flujo se finaliza (como cuando escribe "asesor") y
   * el bot deja de responderle hasta que arranque otro flujo.
   */
  private async closeBotFlow(conversation: ConversationSummary): Promise<void> {
    const productId = conversation.product_id ?? (await this.products.defaultProduct())?._id ?? null;
    await this.mongo.flowUserStates.updateOne(
      { _id: flowStateId(conversation.phone, productId), status: { $in: ['active', 'waiting_agent'] } },
      { $set: { status: 'closed', update_at: new Date() } },
    );
  }

  private async build(body: SendMessageDto, conversation: ConversationSummary, from: string | null): Promise<{ payload: Record<string, unknown>; message: Omit<MessageDoc, 'message_id' | 'timestamp' | 'sender'> }> {
    const type = body.type ?? 'text';
    const content = body.content?.trim() || null;
    switch (type) {
      case 'text':
        if (!content) throw new BadRequest('content es obligatorio para un mensaje de texto');
        return { payload: { type: 'text', text: { body: content, preview_url: true } }, message: { type: 'text', content } };
      case 'image':
      case 'video':
      case 'document':
      case 'audio':
      case 'sticker': {
        if (!body.media_id) throw new BadRequest('media_id es obligatorio; súbelo primero en /media');
        const media: Record<string, unknown> = { id: body.media_id };
        if (content && ['image', 'video', 'document'].includes(type)) media.caption = content;
        if (type === 'document' && body.file_name) media.filename = body.file_name;
        return {
          payload: { type, [type]: media },
          message: {
            type: type as MessageType,
            content: content ?? (type === 'document' ? body.file_name ?? DEFAULT_CONTENT.document : DEFAULT_CONTENT[type]),
            document_url: body.media_id,
            file_name: body.file_name ?? null,
            mime_type: body.mime_type ?? null,
          },
        };
      }
      case 'location': {
        if (!body.location) throw new BadRequest('location es obligatorio');
        return {
          payload: { type: 'location', location: body.location },
          message: { type: 'location', content: body.location.address || body.location.name || DEFAULT_CONTENT.location, location: { ...body.location } },
        };
      }
      case 'template':
        return this.buildTemplate(body, conversation, from);
    }
  }

  /**
   * Plantilla para enviar en esta conversación: textos, botones y los valores de sus variables ya llenos con los
   * datos del cliente (servicio de la conversación). El asesor los puede cambiar antes de enviar.
   */
  async templateDraft(id: string, templateId: string) {
    const conversation = await this.conversations.summary(id);
    const template = await this.approvedTemplate(templateId);
    const variables = await this.variablesOf(template);
    const params = resolveParameters(variables, { data: await this.recipientData(conversation, variables) }, null, template);
    // Nombre de la variable de cada hueco (si las variables van por huecos), para rotular los campos.
    const slots = templateSlots(template);
    const aligned = slots.length > 0 && slots.length === variables.length;
    const label = (component: string, position: number, fallback: string) => {
      if (aligned) {
        const index = slots.findIndex((slot) => slot.component === component && slot.position === position);
        if (index >= 0) return variables[index].name;
      }
      return variables.find((variable) => variable.component === component && variable.position === position)?.name ?? fallback;
    };
    const headerCount = (params.header ?? []).length;
    return {
      template_id: template._id.toHexString(),
      name: template.name,
      language: template.language,
      header_type: template.header_type,
      header_text: template.header_text,
      body_text: template.body_text,
      footer_text: template.footer_text,
      buttons: template.buttons ?? [],
      image_url: template.header_image ? templateImagePath(template._id.toHexString()) : null,
      parameters: { header: params.header ?? [], body: params.body ?? [], buttons: params.buttons ?? {} },
      labels: {
        header: Array.from({ length: headerCount }, (_, i) => label('header', i + 1, `Encabezado {{${i + 1}}}`)),
        body: (params.body ?? []).map((_, i) => label('body', i + 1, `{{${i + 1}}}`)),
        buttons: Object.fromEntries(Object.keys(params.buttons ?? {}).map((index) => [index, label('button', Number(index), `Botón ${Number(index) + 1}`)])),
      },
    };
  }

  private async approvedTemplate(templateId: string): Promise<CampaignTemplateDoc> {
    const template = await this.mongo.campaignTemplates.findOne({ _id: toObjectId(templateId, 'template_id'), delete_at: null });
    if (!template) throw new NotFound('La plantilla no existe');
    if (template.status !== 'APPROVED') throw new BadRequest(`La plantilla ${template.name} no está aprobada en Meta (${template.status})`);
    return template;
  }

  private async variablesOf(template: CampaignTemplateDoc): Promise<CampaignVariableDoc[]> {
    const ids = template.variable_ids ?? [];
    if (ids.length === 0) return [];
    const rows = await this.mongo.campaignVariables.find({ _id: { $in: ids }, delete_at: null }).toArray();
    const byId = new Map(rows.map((row) => [row._id.toHexString(), row]));
    return ids.map((value) => byId.get(value.toHexString())).filter((row): row is CampaignVariableDoc => Boolean(row));
  }

  /**
   * Datos del destinatario para las variables: el servicio de la conversación (si lo tiene), su cliente y, si las
   * variables lo piden, su última factura, transacción, instalación, ticket y tarea.
   */
  private async recipientData(conversation: ConversationSummary, variables: CampaignVariableDoc[]): Promise<Record<string, unknown>> {
    const data: Record<string, unknown> = { phone: conversation.phone, name: conversation.name ?? null };
    if (!conversation.service_id) return data;
    try {
      const [service] = await this.services.sample([{ column: 'id', operator: 'in', value: [conversation.service_id] }], 1);
      if (service) {
        data.service = snapshot(service);
        data.name = service.client?.full_name ?? data.name;
      }
    } catch {
      // Sin ms-service las variables quedan con su valor por defecto.
    }
    const recipients = [{ service_id: conversation.service_id, data }];
    await Promise.all([this.payments.attach(recipients, variables), this.processes.attach(recipients, variables)]);
    return data;
  }

  private async buildTemplate(body: SendMessageDto, conversation: ConversationSummary, from: string | null) {
    if (body.template) {
      return {
        payload: {
          type: 'template',
          template: {
            name: body.template.name,
            language: { code: body.template.language },
            ...(body.template.components?.length ? { components: body.template.components } : {}),
          },
        },
        message: { type: 'template' as const, content: body.content?.trim() || `Plantilla ${body.template.name}` },
      };
    }
    if (!body.template_id) throw new BadRequest('template_id o template es obligatorio');
    const template = await this.approvedTemplate(body.template_id);
    // Sin valores llegan los de las variables con los datos del cliente; los que manda el asesor mandan.
    const resolved = body.parameters && body.header_parameters !== undefined && body.button_parameters !== undefined ? null
      : await this.variablesOf(template).then(async (variables) =>
          resolveParameters(variables, { data: await this.recipientData(conversation, variables) }, null, template));
    // Meta rechaza parámetros vacíos.
    const clean = (values: string[] | undefined) => (values ?? []).map((value) => (String(value ?? '').trim() ? String(value).trim() : '-'));
    const buttons: Record<number, string> = {};
    for (const [index, value] of Object.entries(body.button_parameters ?? resolved?.buttons ?? {})) {
      buttons[Number(index)] = String(value ?? '').trim() || '-';
    }
    const params: TemplateParameters = {
      header: clean(body.header_parameters ?? resolved?.header),
      body: clean(body.parameters ?? resolved?.body),
      buttons,
      header_media: null,
    };
    let image: { url: string | null; source: 'template' | null } = { url: null, source: null };
    if (String(template.header_type ?? 'NONE').toUpperCase() === 'IMAGE') {
      if (!template.header_image) throw new BadRequest(`La plantilla ${template.name} no tiene imagen guardada para el encabezado`);
      const buffer = await this.storage.read(template.header_image);
      const mediaId = await this.meta.uploadMedia(
        { buffer, mimetype: template.header_image.mime_type, originalname: template.header_image.name || template.header_image.file.split('/').pop()! },
        from,
      );
      params.header_media = { id: mediaId };
      image = { url: templateImagePath(template._id.toHexString()), source: 'template' };
    }
    const sent: SentTemplate = {
      id: template._id.toHexString(),
      name: template.name,
      language: template.language,
      preview: renderPreview(template, params, image),
    };
    return {
      payload: templatePayload(template, params),
      message: { type: 'template' as const, content: renderTemplateText(template, params), template: sent },
    };
  }
}
