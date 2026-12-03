import { Injectable } from '@nestjs/common';
import { BadRequest, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { renderTemplateText, templatePayload } from '../campaigns/template-payload';
import type { MessageDoc } from '../database/documents';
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
  ) {}

  async send(id: string, body: SendMessageDto, actorId: number): Promise<{ conversation: ConversationSummary; message: MessageDoc }> {
    const conversation = await this.conversations.summary(id);
    const { payload, message } = await this.build(body);
    // La respuesta sale por el número (producto) al que escribió el cliente.
    const from = await this.products.numberFor(conversation.product_id);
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

  private async build(body: SendMessageDto): Promise<{ payload: Record<string, unknown>; message: Omit<MessageDoc, 'message_id' | 'timestamp' | 'sender'> }> {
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
        return this.buildTemplate(body);
    }
  }

  private async buildTemplate(body: SendMessageDto) {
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
    const template = await this.mongo.campaignTemplates.findOne({ _id: toObjectId(body.template_id, 'template_id'), delete_at: null });
    if (!template) throw new NotFound('La plantilla no existe');
    if (template.status !== 'APPROVED') throw new BadRequest(`La plantilla ${template.name} no está aprobada en Meta (${template.status})`);
    const params = { body: body.parameters ?? [] };
    return {
      payload: templatePayload(template, params),
      message: { type: 'template' as const, content: renderTemplateText(template, params) },
    };
  }
}
