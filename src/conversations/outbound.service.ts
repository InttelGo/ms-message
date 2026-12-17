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
    };
    const updated = await this.conversations.recordOutbound(conversation._id, stored, 'agent');
    await this.closeBotFlow(conversation);
    return { conversation: updated ?? conversation, message: stored };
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
   * variables lo piden, su última factura y transacción.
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
    await this.payments.attach([{ service_id: conversation.service_id, data }], variables);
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
