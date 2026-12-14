import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Document, Filter, ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { AreasService } from '../areas/areas.service';
import { BadRequest, NotFound } from '../common/exceptions';
import { maybeObjectId, toObjectId } from '../common/object-id';
import { Page, pageOf } from '../common/pagination';
import { escapeRegex, trimOrNull } from '../common/text';
import type { AreaRef, ConversationDoc, MessageDoc, ProductDoc, Sender } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';
import { NotificationClient } from '../integrations/notification.client';
import { digits, toWaId } from '../integrations/phone';
import { ServiceClient, ServiceSummary } from '../integrations/service.client';
import { UserClient } from '../integrations/user.client';
import { ProductsService } from '../products/products.service';
import { SERVER_EVENTS } from '../realtime/events';
import { RealtimeService } from '../realtime/realtime.service';
import { TypingRegistry, TypingUser } from '../realtime/typing.registry';
import {
  ConversationListQuery,
  ConversationStatusQuery,
  MessageSearchQuery,
  MessagesQuery,
  RedirectDto,
  UpdateConversationDto,
} from './conversation.dto';

/** Lo que se lista y se manda por socket: la conversación sin su arreglo de mensajes. */
export type ConversationSummary = Omit<ConversationDoc, 'messages'>;

export interface ProductRef {
  id: ObjectId;
  key: string;
  name: string;
  display_phone_number: string | null;
}

export interface ConversationDetail extends ConversationSummary {
  area: AreaRef | null;
  product: ProductRef | null;
  service: ServiceSummary | null;
  services: ServiceSummary[];
  total_messages: number;
  redirections: MessageDoc[];
  last_client_message: MessageDoc | null;
}

export interface MessagePage extends Page<MessageDoc> {
  typing_users: TypingUser[];
}

export interface IncomingMessage {
  /** Producto (número de la empresa) que recibió el mensaje. */
  product: ProductDoc;
  wa_id: string;
  profile_name: string | null;
  message: MessageDoc;
}

const SUMMARY_PROJECTION = { messages: 0 } as const;
const NOT_REDIRECTION = { $ne: ['$$m.type', 'redirection'] };

export const BOT_SENDER: Sender = { id: 'bot', name: 'Asistente Inttelgo', is_client: false };

/** Etapas de actualización que recalculan contador de no leídos y último mensaje sin drift. */
const RECOUNT_STAGE = {
  $set: {
    unread_count: {
      $size: {
        $filter: {
          input: { $ifNull: ['$messages', []] },
          as: 'm',
          cond: { $and: [{ $eq: ['$$m.is_read', false] }, { $eq: ['$$m.sender.is_client', true] }] },
        },
      },
    },
  },
};

/** Conversación de la lista con el resumen del servicio (ms-service). */
export type ConversationListItem = ConversationSummary & {
  service: { id: number; code: string | null; client: { id: number | null; full_name: string | null } | null } | null;
};

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly areas: AreasService,
    private readonly services: ServiceClient,
    private readonly users: UserClient,
    private readonly meta: MetaClient,
    private readonly realtime: RealtimeService,
    private readonly typing: TypingRegistry,
    private readonly notifications: NotificationClient,
    private readonly products: ProductsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ─── Consultas ────────────────────────────────────────────────────────────

  async list(query: ConversationListQuery): Promise<Page<ConversationListItem> & { matched_messages: unknown[] }> {
    const skip = Math.max(query.skip ?? 0, 0);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);
    const base = this.baseFilter(query.area_id, query.read, query.product_id);
    const search = query.search?.trim();
    const filter: Filter<ConversationDoc> = search ? { $and: [base, this.searchFilter(search)] } : base;
    const [items, total, matched] = await Promise.all([
      this.mongo.conversations
        .find(filter, { projection: SUMMARY_PROJECTION })
        .sort({ pinned: -1, last_message_at: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      this.mongo.conversations.countDocuments(filter),
      search ? this.searchMessagesInArea(base, search) : Promise.resolve([]),
    ]);
    const withService = await this.attachServiceSummary(items as ConversationSummary[]);
    return { ...pageOf(withService, total, skip, limit), matched_messages: matched };
  }

  /**
   * Para la lista del chat: código del servicio y nombre del cliente de cada conversación.
   * Una sola consulta a ms-service por página; si no responde, la lista sale sin `service`.
   */
  private async attachServiceSummary(items: ConversationSummary[]): Promise<ConversationListItem[]> {
    const found = await this.services.findByIds(items.map((item) => Number(item.service_id)));
    return items.map((item) => {
      const service = item.service_id != null ? found.get(Number(item.service_id)) : undefined;
      return {
        ...item,
        service: service
          ? {
              id: service.id,
              code: service.code ?? null,
              client: service.client ? { id: service.client.id, full_name: service.client.full_name ?? null } : null,
            }
          : null,
      };
    });
  }

  /** Conversaciones con mensajes del cliente sin leer y sin pendientes, por área. */
  async status(query: ConversationStatusQuery): Promise<{ key: string; label: string; total: number }[]> {
    const search = query.search?.trim();
    const withSearch = (filter: Filter<ConversationDoc>) => (search ? { $and: [filter, this.searchFilter(search)] } : filter);
    const [unread, read] = await Promise.all([
      this.mongo.conversations.countDocuments(withSearch(this.baseFilter(query.area_id, 'unread', query.product_id))),
      this.mongo.conversations.countDocuments(withSearch(this.baseFilter(query.area_id, 'read', query.product_id))),
    ]);
    return [
      { key: 'unread', label: 'No leídos', total: unread },
      { key: 'read', label: 'Leídos', total: read },
    ];
  }

  /** Detalle: área, datos del servicio en ms-service (y los demás servicios del teléfono), redirecciones. */
  async get(id: string): Promise<ConversationDetail> {
    const _id = toObjectId(id);
    const [doc] = await this.mongo.conversations
      .aggregate<ConversationSummary & { total_messages: number; redirections: MessageDoc[]; last_client_message: MessageDoc | null }>([
        { $match: { _id } },
        {
          $addFields: {
            total_messages: { $size: { $ifNull: ['$messages', []] } },
            redirections: {
              $sortArray: {
                input: { $filter: { input: { $ifNull: ['$messages', []] }, as: 'm', cond: { $eq: ['$$m.type', 'redirection'] } } },
                sortBy: { timestamp: 1 },
              },
            },
            last_client_message: {
              $first: {
                $sortArray: {
                  input: {
                    $filter: {
                      input: { $ifNull: ['$messages', []] },
                      as: 'm',
                      cond: { $and: [{ $eq: ['$$m.sender.is_client', true] }, NOT_REDIRECTION] },
                    },
                  },
                  sortBy: { timestamp: -1 },
                },
              },
            },
          },
        },
        { $project: SUMMARY_PROJECTION },
      ])
      .toArray();
    if (!doc) throw new NotFound('Conversación no encontrada');

    let conversation = doc;
    if (!conversation.service_id && (conversation.service_ids ?? []).length === 0) {
      conversation = { ...conversation, ...(await this.lookupService(conversation._id, conversation.phone)) };
    }
    const ids = [...new Set([conversation.service_id, ...(conversation.service_ids ?? [])].filter((value): value is number => Boolean(value)))];
    const [found, area, product] = await Promise.all([
      this.services.findByIds(ids),
      this.mongo.areas.findOne({ _id: conversation.area_id }),
      this.products.byId(conversation.product_id),
    ]);
    return {
      ...conversation,
      area: area ? { id: area._id, name: area.name, key: area.key } : null,
      product: product
        ? { id: product._id, key: product.key, name: product.name, display_phone_number: product.display_phone_number }
        : null,
      service: conversation.service_id ? found.get(conversation.service_id) ?? null : null,
      services: ids.map((serviceId) => found.get(serviceId)).filter((service): service is ServiceSummary => Boolean(service)),
      last_client_message: conversation.last_client_message ?? null,
    };
  }

  async summary(id: ObjectId | string): Promise<ConversationSummary> {
    const doc = await this.mongo.conversations.findOne({ _id: toObjectId(id) }, { projection: SUMMARY_PROJECTION });
    if (!doc) throw new NotFound('Conversación no encontrada');
    return doc as ConversationSummary;
  }

  /** Mensajes paginados desde el más reciente; cada página sale en orden cronológico, con quién está escribiendo. */
  async messages(id: string, query: MessagesQuery): Promise<MessagePage> {
    const _id = toObjectId(id);
    const skip = Math.max(query.skip ?? 0, 0);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);
    const input = query.include_redirections
      ? { $ifNull: ['$messages', []] }
      : { $filter: { input: { $ifNull: ['$messages', []] }, as: 'm', cond: NOT_REDIRECTION } };
    const [result] = await this.mongo.conversations
      .aggregate<{ total: number; items: MessageDoc[] }>([
        { $match: { _id } },
        { $project: { selected: input } },
        {
          $project: {
            total: { $size: '$selected' },
            items: { $reverseArray: { $slice: [{ $sortArray: { input: '$selected', sortBy: { timestamp: -1 } } }, skip, limit] } },
          },
        },
      ])
      .toArray();
    if (!result) throw new NotFound('Conversación no encontrada');
    return { ...pageOf(result.items, result.total, skip, limit), typing_users: this.typing.list(id) };
  }

  async searchMessages(id: string, query: MessageSearchQuery): Promise<MessagePage> {
    const _id = toObjectId(id);
    await this.summary(_id);
    const skip = Math.max(query.skip ?? 0, 0);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);
    const [result] = await this.mongo.conversations
      .aggregate<{ items: MessageDoc[]; total: { rows: number }[] }>([
        { $match: { _id } },
        { $unwind: '$messages' },
        { $match: { 'messages.content': { $regex: escapeRegex(query.query.trim()), $options: 'i' }, 'messages.type': { $ne: 'redirection' } } },
        { $sort: { 'messages.timestamp': -1 } },
        {
          $facet: {
            items: [{ $skip: skip }, { $limit: limit }, { $replaceRoot: { newRoot: '$messages' } }],
            total: [{ $count: 'rows' }],
          },
        },
      ])
      .toArray();
    return { ...pageOf(result?.items ?? [], result?.total?.[0]?.rows ?? 0, skip, limit), typing_users: this.typing.list(id) };
  }

  // ─── Cambios ──────────────────────────────────────────────────────────────

  async update(id: string, body: UpdateConversationDto): Promise<ConversationDetail> {
    const current = await this.summary(id);
    const changes: Partial<ConversationDoc> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.pinned !== undefined) changes.pinned = body.pinned;
    if (body.service_id !== undefined) {
      if (body.service_id === null) {
        changes.service_id = null;
      } else {
        const service = await this.services.findById(body.service_id);
        if (!service) throw new NotFound(`Servicio ${body.service_id} no existe o ms-service no responde`);
        changes.service_id = service.id;
        changes.service_ids = [...new Set([service.id, ...(current.service_ids ?? [])])];
        if (service.client?.full_name && body.name === undefined) changes.name = service.client.full_name;
      }
    }
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.conversations.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date() } });
    const updated = await this.summary(current._id);
    this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_UPDATED, { conversation: updated, area_id: updated.area_id });
    return this.get(id);
  }

  /** Vuelve a buscar en ms-service los servicios con el teléfono del chat. */
  async refreshService(id: string): Promise<ConversationDetail> {
    const current = await this.summary(id);
    await this.lookupService(current._id, current.phone, true);
    return this.get(id);
  }

  /**
   * Un teléfono se creó, cambió o se quitó en ms-service: vuelve a buscar el servicio de todas las conversaciones de
   * esos números. Un mismo número puede tener chat en varios productos (Ventas, Soporte…), así que se revisan todos.
   */
  async refreshPhones(phones: unknown[]): Promise<{ phones: string[]; updated: number; conversations: RefreshedConversation[] }> {
    const country = this.config.chat.country_code;
    const waIds = [...new Set((phones ?? []).map((phone) => toWaId(phone, country)).filter((id): id is string => !!id))];
    if (waIds.length === 0) throw new BadRequest('Envía al menos un teléfono válido');
    // Las conversaciones guardan el wa_id (con indicativo); las migradas pueden haber quedado con el número local.
    const local = waIds.filter((id) => country && id.startsWith(country)).map((id) => id.slice(country.length));
    const found = await this.mongo.conversations
      .find({ phone: { $in: [...waIds, ...local] } }, { projection: { _id: 1, phone: 1, product_id: 1, service_id: 1, name: 1 } })
      .toArray();
    const conversations: RefreshedConversation[] = [];
    for (const conversation of found) {
      const before = conversation.service_id ?? null;
      const lookup = await this.findServices(conversation.phone);
      const changes: Partial<ConversationDoc> = { service_ids: lookup.service_ids };
      if (!before || !lookup.service_ids.includes(before)) changes.service_id = lookup.service_id;
      // Si antes no tenía servicio, el chat toma el nombre del cliente (como al crearlo).
      if (!before && lookup.service_id && lookup.name) changes.name = lookup.name;
      await this.mongo.conversations.updateOne({ _id: conversation._id }, { $set: { ...changes, update_at: new Date() } });
      const updated = await this.summary(conversation._id);
      this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_UPDATED, { conversation: updated, area_id: updated.area_id });
      conversations.push({
        id: String(conversation._id),
        phone: conversation.phone,
        product_id: conversation.product_id ? String(conversation.product_id) : null,
        service_id: updated.service_id ?? null,
        service_ids: updated.service_ids ?? [],
      });
    }
    return { phones: waIds, updated: conversations.length, conversations };
  }

  /** Pasa la conversación a otra área. El mensaje guarda solo el área destino y el contenido. */
  async redirect(id: string, body: RedirectDto, actorId: number): Promise<{ conversation: ConversationSummary; message: MessageDoc }> {
    const current = await this.summary(id);
    const area = await this.areas.ref(body.area_id);
    const message: MessageDoc = {
      message_id: `redirection-${randomUUID()}`,
      content: body.content.trim(),
      type: 'redirection',
      is_read: null,
      timestamp: Date.now(),
      sender: await this.agentSender(actorId),
      redirection: { area },
    };
    await this.mongo.conversations.updateOne(
      { _id: current._id },
      { $set: { area_id: area.id, update_at: new Date() }, $push: { messages: message } },
    );
    const conversation = await this.summary(current._id);
    this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_REDIRECTED, {
      conversation_id: current._id,
      from_area_id: current.area_id,
      area,
      conversation,
      message,
    });
    this.notifications.notify({
      groups: this.config.notifications.conversation_groups,
      event: 'conversation.redirected',
      action: `ha redirigido la conversación de ${conversation.name ?? conversation.phone} al área ${area.name}`,
      content: message.content,
      reference_id: String(current._id),
      sender_id: actorId,
      data: { area_id: String(area.id), area_key: area.key, phone: conversation.phone },
    });
    return { conversation, message };
  }

  async markRead(id: string, messageId: string, isRead: boolean): Promise<{ message_id: string; is_read: boolean; unread_count: number }> {
    const _id = toObjectId(id);
    const found = await this.mongo.conversations.findOne(
      { _id, messages: { $elemMatch: { message_id: messageId, type: { $ne: 'redirection' } } } },
      { projection: { area_id: 1, product_id: 1, 'messages.$': 1 } },
    );
    if (!found) throw new NotFound('El mensaje no existe o es un redireccionamiento');
    await this.mongo.conversations.updateOne(
      { _id, 'messages.message_id': messageId },
      { $set: { 'messages.$.is_read': isRead, 'messages.$.update_at': new Date() } },
    );
    const unread = await this.recount(_id);
    const message = found.messages?.[0];
    if (isRead && message?.sender?.is_client) this.sendReadReceipt(messageId, found.product_id);
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_READ, {
      conversation_id: _id,
      area_id: found.area_id,
      product_id: found.product_id ?? null,
      message_id: messageId,
      is_read: isRead,
      unread_count: unread,
    });
    return { message_id: messageId, is_read: isRead, unread_count: unread };
  }

  /** Marca como leídos todos los mensajes del cliente. */
  async markAllRead(id: string): Promise<{ updated: number; unread_count: number }> {
    const _id = toObjectId(id);
    const current = await this.mongo.conversations.findOne({ _id }, { projection: { area_id: 1, product_id: 1, last_message: 1 } });
    if (!current) throw new NotFound('Conversación no encontrada');
    const result = await this.mongo.conversations.updateOne(
      { _id },
      { $set: { 'messages.$[m].is_read': true, 'messages.$[m].update_at': new Date() } },
      { arrayFilters: [{ 'm.is_read': false, 'm.sender.is_client': true }] },
    );
    await this.recount(_id);
    const lastClient = await this.lastClientMessageId(_id);
    if (lastClient) this.sendReadReceipt(lastClient, current.product_id);
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_READ, {
      conversation_id: _id,
      area_id: current.area_id,
      product_id: current.product_id ?? null,
      message_id: null,
      all: true,
      is_read: true,
      unread_count: 0,
    });
    return { updated: result.modifiedCount, unread_count: 0 };
  }

  // ─── Entrada y salida de mensajes ─────────────────────────────────────────

  /**
   * Mensaje del cliente que llega por el webhook. Si es la primera vez que ese teléfono escribe a ese producto,
   * crea la conversación en el área del producto (o la de por defecto) y busca en ms-service el servicio con ese teléfono.
   */
  async receive(incoming: IncomingMessage): Promise<{ conversation: ConversationSummary; message: MessageDoc; created: boolean } | null> {
    const phone = digits(incoming.wa_id);
    const productId = incoming.product._id;
    let existing = (await this.mongo.conversations.findOne({ phone, product_id: productId }, { projection: SUMMARY_PROJECTION })) as ConversationSummary | null;
    let created = false;
    if (!existing) {
      const lookup = await this.findServices(phone);
      ({ conversation: existing, created } = await this.openConversation(incoming.product, phone, {
        ...lookup,
        name: lookup.name ?? incoming.profile_name,
      }));
    }
    if (!existing) return null;
    // El chat pudo crearlo una plantilla nuestra: para el equipo es nuevo cuando el cliente escribe por primera vez.
    const firstFromClient = created || !(await this.hasClientMessages(existing._id));
    const stored = await this.append(existing._id, incoming.message);
    if (!stored) return null;
    if (incoming.profile_name && existing.name === phone) {
      await this.mongo.conversations.updateOne({ _id: existing._id, name: phone }, { $set: { name: incoming.profile_name } });
    }
    const conversation = await this.summary(existing._id);
    if (created) {
      this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_CREATED, { conversation, message: incoming.message, area_id: conversation.area_id });
    }
    if (firstFromClient) {
      this.notifications.notify({
        groups: this.config.notifications.conversation_groups,
        event: 'conversation.created',
        sender_name: conversation.name ?? conversation.phone,
        action: `ha iniciado una nueva conversación de WhatsApp (${incoming.product.name})`,
        content: incoming.message.content,
        reference_id: String(conversation._id),
        data: { phone: conversation.phone, product_id: String(productId), product_key: incoming.product.key },
      });
    }
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_CREATED, {
      conversation,
      message: incoming.message,
      area_id: conversation.area_id,
      origin: 'client',
    });
    return { conversation, message: incoming.message, created };
  }

  /** Guarda un mensaje que ya salió por WhatsApp (asesor, bot o campaña) y lo avisa por socket. */
  async recordOutbound(conversationId: ObjectId, message: MessageDoc, origin: 'agent' | 'bot' | 'campaign'): Promise<ConversationSummary | null> {
    const stored = await this.append(conversationId, message);
    if (!stored) return null;
    const conversation = await this.summary(conversationId);
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_CREATED, { conversation, message, area_id: conversation.area_id, origin });
    return conversation;
  }

  /**
   * Plantilla que salió a un teléfono (envío directo o campaña). Si el cliente nunca ha escrito a ese producto, aquí se
   * crea su conversación. El mensaje se guarda de una vez (Meta puede avisar "entregado" enseguida) y el servicio se busca después.
   */
  async recordTemplate(phone: string, product: ProductDoc, message: MessageDoc, name: string | null = null): Promise<ConversationSummary | null> {
    const number = digits(phone);
    const existing = await this.findByPhone(number, product._id);
    if (existing) return this.recordOutbound(existing._id, message, 'campaign');
    const { conversation: opened, created } = await this.openConversation(product, number, { service_id: null, service_ids: [], name });
    if (!opened) return null;
    if (!created) return this.recordOutbound(opened._id, message, 'campaign');
    if (!(await this.append(opened._id, message))) return null;
    const conversation = await this.summary(opened._id);
    this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_CREATED, { conversation, message, area_id: conversation.area_id });
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_CREATED, { conversation, message, area_id: conversation.area_id, origin: 'campaign' });
    // Aparte: quien envió la plantilla no espera a ms-service.
    void this.attachService(opened._id, number).catch((error) => this.log.warn(`Servicio del chat ${number}: ${error.message}`));
    return conversation;
  }

  /** Completa una conversación recién creada con el servicio y el nombre del cliente de ese teléfono. */
  private async attachService(id: ObjectId, phone: string): Promise<void> {
    const lookup = await this.findServices(phone);
    if (!lookup.service_id) return;
    const result = await this.mongo.conversations.updateOne(
      { _id: id, service_id: null },
      { $set: { service_id: lookup.service_id, service_ids: lookup.service_ids, ...(lookup.name ? { name: lookup.name } : {}) } },
    );
    if (result.modifiedCount === 0) return;
    const conversation = await this.summary(id);
    this.realtime.broadcast(SERVER_EVENTS.CONVERSATION_UPDATED, { conversation, area_id: conversation.area_id });
  }

  async exists(messageId: string): Promise<boolean> {
    return (await this.mongo.conversations.countDocuments({ 'messages.message_id': messageId }, { limit: 1 })) > 0;
  }

  async findByPhone(phone: string, productId: ObjectId): Promise<ConversationSummary | null> {
    return (await this.mongo.conversations.findOne(
      { phone: digits(phone), product_id: productId },
      { projection: SUMMARY_PROJECTION },
    )) as ConversationSummary | null;
  }

  /** Estado de entrega de un mensaje que salió (webhook `statuses`). */
  async applyStatus(messageId: string, status: 'sent' | 'delivered' | 'read' | 'failed', error: string | null): Promise<boolean> {
    const set: Record<string, unknown> = { 'messages.$.status': status, 'messages.$.update_at': new Date() };
    if (status === 'read') set['messages.$.is_read'] = true;
    if (error) set['messages.$.error'] = error;
    const conversation = await this.mongo.conversations.findOneAndUpdate(
      { 'messages.message_id': messageId },
      { $set: set },
      { projection: { area_id: 1, product_id: 1, unread_count: 1 } },
    );
    if (!conversation) return false;
    this.realtime.broadcast(SERVER_EVENTS.MESSAGE_STATUS, { conversation_id: conversation._id, area_id: conversation.area_id, message_id: messageId, status, error });
    if (status === 'read') {
      this.realtime.broadcast(SERVER_EVENTS.MESSAGE_READ, {
        conversation_id: conversation._id,
        area_id: conversation.area_id,
        product_id: conversation.product_id ?? null,
        message_id: messageId,
        is_read: true,
        unread_count: conversation.unread_count ?? 0,
      });
    }
    return true;
  }

  async agentSender(actorId: number): Promise<Sender> {
    const user = await this.users.findById(actorId);
    return { id: actorId, name: user?.full_name ?? null, is_client: false };
  }

  // ─── Internos ─────────────────────────────────────────────────────────────

  /** Crea la conversación de ese teléfono con ese producto, en el área del producto; si ya existe la devuelve igual. */
  private async openConversation(
    product: ProductDoc,
    phone: string,
    data: { service_id: number | null; service_ids: number[]; name: string | null },
  ): Promise<{ conversation: ConversationSummary | null; created: boolean }> {
    const areaId = product.area_id ?? (await this.areas.defaultArea())._id;
    const result = await this.mongo.conversations.findOneAndUpdate(
      { phone, product_id: product._id },
      {
        $setOnInsert: {
          phone,
          product_id: product._id,
          name: data.name ?? phone,
          service_id: data.service_id,
          service_ids: data.service_ids,
          area_id: areaId,
          pinned: false,
          bot_state: null,
          unread_count: 0,
          last_message: null,
          last_message_at: null,
          messages: [],
          create_at: new Date(),
          update_at: null,
        },
      },
      { upsert: true, returnDocument: 'after', includeResultMetadata: true, projection: SUMMARY_PROJECTION },
    );
    return { conversation: result.value as ConversationSummary | null, created: Boolean(result.lastErrorObject?.upserted) };
  }

  private async hasClientMessages(id: ObjectId): Promise<boolean> {
    return (await this.mongo.conversations.countDocuments({ _id: id, 'messages.sender.is_client': true }, { limit: 1 })) > 0;
  }

  /** Agrega el mensaje si no existe (los webhooks se repiten) y recalcula no leídos y último mensaje. */
  private async append(conversationId: ObjectId, message: MessageDoc): Promise<boolean> {
    const literal = { $literal: message };
    const result = await this.mongo.conversations.updateOne({ _id: conversationId, 'messages.message_id': { $ne: message.message_id } }, [
      { $set: { messages: { $concatArrays: [{ $ifNull: ['$messages', []] }, [literal]] } } },
      RECOUNT_STAGE,
      {
        $set: {
          update_at: '$$NOW',
          last_message: {
            $cond: [
              { $or: [{ $eq: [{ $ifNull: ['$last_message_at', null] }, null] }, { $gte: [{ $toDate: message.timestamp }, '$last_message_at'] }] },
              literal,
              '$last_message',
            ],
          },
          last_message_at: {
            $cond: [
              { $or: [{ $eq: [{ $ifNull: ['$last_message_at', null] }, null] }, { $gte: [{ $toDate: message.timestamp }, '$last_message_at'] }] },
              { $toDate: message.timestamp },
              '$last_message_at',
            ],
          },
        },
      },
    ] as Document[]);
    return result.modifiedCount > 0;
  }

  private async recount(conversationId: ObjectId): Promise<number> {
    const updated = await this.mongo.conversations.findOneAndUpdate({ _id: conversationId }, [RECOUNT_STAGE] as Document[], {
      returnDocument: 'after',
      projection: { unread_count: 1 },
    });
    return updated?.unread_count ?? 0;
  }

  private async lastClientMessageId(conversationId: ObjectId): Promise<string | null> {
    const [row] = await this.mongo.conversations
      .aggregate<{ id: string | null }>([
        { $match: { _id: conversationId } },
        {
          $project: {
            id: {
              $first: {
                $map: {
                  input: {
                    $sortArray: {
                      input: { $filter: { input: '$messages', as: 'm', cond: { $eq: ['$$m.sender.is_client', true] } } },
                      sortBy: { timestamp: -1 },
                    },
                  },
                  as: 'm',
                  in: '$$m.message_id',
                },
              },
            },
          },
        },
      ])
      .toArray();
    return row?.id ?? null;
  }

  private sendReadReceipt(messageId: string, productId: ObjectId | null | undefined): void {
    if (!this.config.meta.send_read_receipts || !this.meta.configured || messageId.startsWith('redirection-')) return;
    this.products
      .numberFor(productId)
      .then((from) => this.meta.markRead(messageId, from))
      .catch((error) => this.log.debug(`Confirmación de lectura no enviada: ${error.message}`));
  }

  /** Servicios de ms-service con ese teléfono. Si ms-service no responde, la conversación sigue sin servicio. */
  private async findServices(phone: string): Promise<{ service_id: number | null; service_ids: number[]; name: string | null }> {
    try {
      const found = await this.services.findByPhone(phone);
      return {
        service_id: found[0]?.id ?? null,
        service_ids: found.map((service) => service.id),
        name: found[0]?.client?.full_name ?? null,
      };
    } catch (error) {
      this.log.warn(`No se pudo buscar el servicio del teléfono ${phone}: ${error.message}`);
      return { service_id: null, service_ids: [], name: null };
    }
  }

  private async lookupService(id: ObjectId, phone: string, force = false): Promise<Partial<ConversationSummary>> {
    const lookup = await this.findServices(phone);
    if (lookup.service_ids.length === 0 && !force) return {};
    const changes: Partial<ConversationSummary> = { service_ids: lookup.service_ids };
    const current = await this.mongo.conversations.findOne({ _id: id }, { projection: { service_id: 1 } });
    if (!current?.service_id || !lookup.service_ids.includes(current.service_id)) {
      changes.service_id = lookup.service_id;
    }
    await this.mongo.conversations.updateOne({ _id: id }, { $set: { ...changes, update_at: new Date() } });
    return changes;
  }

  private baseFilter(areaId: string | undefined, read: 'unread' | 'read' | undefined, productId?: string): Filter<ConversationDoc> {
    const clauses: Filter<ConversationDoc>[] = [];
    const area = trimOrNull(areaId);
    if (area) clauses.push({ area_id: toObjectId(area, 'area_id') });
    const product = trimOrNull(productId);
    if (product) clauses.push({ product_id: toObjectId(product, 'product_id') });
    if (read === 'unread') clauses.push({ unread_count: { $gt: 0 } });
    if (read === 'read') clauses.push({ unread_count: { $in: [0, null as unknown as number] }, last_message_at: { $ne: null } });
    return clauses.length === 0 ? {} : clauses.length === 1 ? clauses[0] : { $and: clauses };
  }

  private searchFilter(search: string): Filter<ConversationDoc> {
    const regex = { $regex: escapeRegex(search), $options: 'i' };
    const clauses: Filter<ConversationDoc>[] = [{ name: regex }, { phone: regex }];
    const numeric = Number(search);
    if (Number.isInteger(numeric) && numeric > 0) clauses.push({ service_ids: numeric });
    const id = maybeObjectId(search);
    if (id) clauses.push({ _id: id });
    return { $or: clauses };
  }

  /** Mensajes que contienen el texto buscado dentro de las conversaciones del área (máximo 50). */
  private searchMessagesInArea(base: Filter<ConversationDoc>, search: string): Promise<unknown[]> {
    return this.mongo.conversations
      .aggregate([
        { $match: base },
        { $unwind: '$messages' },
        { $match: { 'messages.content': { $regex: escapeRegex(search), $options: 'i' }, 'messages.type': { $ne: 'redirection' } } },
        { $sort: { 'messages.timestamp': -1 } },
        { $limit: 50 },
        { $project: { _id: 0, conversation_id: '$_id', phone: 1, name: 1, area_id: 1, product_id: 1, pinned: 1, message: '$messages' } },
      ])
      .toArray();
  }
}

export interface RefreshedConversation {
  id: string;
  phone: string;
  product_id: string | null;
  service_id: number | null;
  service_ids: number[];
}
