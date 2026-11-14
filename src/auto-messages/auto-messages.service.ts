import { Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import { AUTO_MESSAGE_DEFAULTS } from '../bot/auto-message-keys';
import type { AutoMessageDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateAutoMessageDto, UpdateAutoMessageDto } from './auto-message.dto';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  key: { type: 'string' as const },
  title: { type: 'string' as const },
  icon: { type: 'string' as const },
  content: { type: 'string' as const },
};
const PAGE = { sortable: ['id', 'key', 'title', 'create_at', 'update_at'], default_sort: 'title', default_order: 'asc' as const };
const ACTIVE: Filter<AutoMessageDoc> = { delete_at: null };
const FALLBACKS = new Map(AUTO_MESSAGE_DEFAULTS.map((message) => [message.key, message.content]));

/** Reemplaza `{{variable}}` por su valor. */
export const renderTemplate = (content: string, variables: Record<string, unknown> = {}): string =>
  Object.entries(variables).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value ?? '')), content);

@Injectable()
export class AutoMessagesService {
  private readonly cache = new Map<string, AutoMessageDoc | null>();

  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<AutoMessageDoc>> {
    const filter = { $and: [ACTIVE, buildFilter(filters, COLUMNS)] } as Filter<AutoMessageDoc>;
    const page = await paginate(this.mongo.autoMessages, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async get(id: string): Promise<AutoMessageDoc> {
    const message = await this.mongo.autoMessages.findOne({ _id: toObjectId(id), delete_at: null });
    if (!message) throw new NotFound(`Mensaje automático ${id} no existe`);
    return (await this.users.attach([message]))[0];
  }

  async getByKey(key: string): Promise<AutoMessageDoc> {
    const message = await this.mongo.autoMessages.findOne({ key: key.trim(), delete_at: null });
    if (!message) throw new NotFound(`Mensaje automático ${key} no existe`);
    return (await this.users.attach([message]))[0];
  }

  async create(body: CreateAutoMessageDto, actorId: number): Promise<AutoMessageDoc> {
    if (await this.mongo.autoMessages.findOne({ key: body.key })) {
      throw new Conflict(`Ya existe un mensaje automático con la key ${body.key}`);
    }
    const { insertedId } = await this.mongo.autoMessages.insertOne({
      key: body.key,
      title: body.title.trim(),
      icon: body.icon?.trim() || null,
      content: body.content,
      actions: [],
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as AutoMessageDoc);
    this.cache.delete(body.key);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateAutoMessageDto, actorId: number): Promise<AutoMessageDoc> {
    const current = await this.get(id);
    const changes: Partial<AutoMessageDoc> = {};
    if (body.title !== undefined) changes.title = body.title.trim();
    if (body.icon !== undefined) changes.icon = body.icon?.trim() || null;
    if (body.content !== undefined) changes.content = body.content;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.autoMessages.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    this.cache.delete(current.key);
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    const usedBy = await this.mongo.flows.findOne(
      { delete_at: null, $or: [{ entry_message_key: current.key }, { 'graph.nodes.data.message_key': current.key }] },
      { projection: { key: 1 } },
    );
    if (usedBy) throw new Conflict(`El flujo ${usedBy.key} usa este mensaje automático`);
    await this.mongo.autoMessages.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    this.cache.delete(current.key);
    return { message: `Mensaje automático ${current.key} eliminado` };
  }

  /** Mensaje por key para el bot (con caché; se invalida al editar). */
  async findForBot(key: string): Promise<AutoMessageDoc | null> {
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    const message = await this.mongo.autoMessages.findOne({ key, delete_at: null });
    this.cache.set(key, message);
    return message;
  }

  /** Contenido listo para enviar: el guardado o el texto por defecto, con las variables reemplazadas. */
  async render(key: string, variables: Record<string, unknown> = {}): Promise<string> {
    const message = await this.findForBot(key);
    return renderTemplate(message?.content ?? FALLBACKS.get(key) ?? '', variables);
  }

  clearCache(): void {
    this.cache.clear();
  }
}
