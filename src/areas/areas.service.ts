import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import { slugify } from '../common/text';
import type { AreaDoc, AreaRef } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateAreaDto, UpdateAreaDto } from './area.dto';

const COLUMNS = { ...AUDIT_COLUMNS, name: { type: 'string' as const }, key: { type: 'string' as const } };
const PAGE = { sortable: ['id', 'name', 'key', 'create_at', 'update_at'], default_sort: 'name', default_order: 'asc' as const };
const ACTIVE: Filter<AreaDoc> = { delete_at: null };

/** General abre la lista; el resto sigue en orden alfabético. */
function generalFirst<T extends { key?: string | null; name?: string | null }>(areas: T[]): T[] {
  return [...areas].sort((left, right) => {
    const rank = (area: T) => (area.key === 'general' || area.name?.toLowerCase() === 'general' ? 0 : 1);
    const byRank = rank(left) - rank(right);
    if (byRank !== 0) return byRank;
    return String(left.name ?? '').localeCompare(String(right.name ?? ''), 'es');
  });
}

@Injectable()
export class AreasService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<AreaDoc>> {
    const filter = { $and: [ACTIVE, buildFilter(filters, COLUMNS)] } as Filter<AreaDoc>;
    const page = await paginate(this.mongo.areas, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async select(): Promise<{ items: { value: string; label: string; key: string }[] }> {
    const areas = generalFirst(await this.mongo.areas.find(ACTIVE).toArray());
    return { items: areas.map((area) => ({ value: area._id.toHexString(), label: area.name, key: area.key })) };
  }

  /** Áreas con la cantidad de conversaciones que tienen mensajes del cliente sin leer. */
  async withUnread(productId?: string): Promise<(AreaDoc & { unread_chats: number })[]> {
    const product = productId?.trim() ? { product_id: toObjectId(productId.trim(), 'product_id') } : {};
    const [areas, counts] = await Promise.all([
      this.mongo.areas.find(ACTIVE).toArray(),
      this.mongo.conversations
        .aggregate<{ _id: unknown; total: number }>([
          { $match: { unread_count: { $gt: 0 }, ...product } },
          { $group: { _id: '$area_id', total: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const byArea = new Map(counts.map((row) => [String(row._id), row.total]));
    return generalFirst(areas).map((area) => ({ ...area, unread_chats: byArea.get(area._id.toHexString()) ?? 0 }));
  }

  async get(id: string): Promise<AreaDoc> {
    const area = await this.mongo.areas.findOne({ _id: toObjectId(id), delete_at: null });
    if (!area) throw new NotFound(`Área ${id} no existe`);
    return (await this.users.attach([area]))[0];
  }

  async ref(id: unknown): Promise<AreaRef> {
    const area = await this.mongo.areas.findOne({ _id: toObjectId(id, 'area_id'), delete_at: null });
    if (!area) throw new NotFound('El área no existe');
    return { id: area._id, name: area.name, key: area.key };
  }

  /** Área donde entran las conversaciones nuevas cuando el producto no tiene una (DEFAULT_AREA_KEY, por defecto `general`). */
  async defaultArea(): Promise<AreaDoc> {
    const area = await this.mongo.areas.findOne({ key: this.config.chat.default_area_key, delete_at: null });
    if (!area) throw new NotFound(`Área por defecto "${this.config.chat.default_area_key}" no configurada`);
    return area;
  }

  async create(body: CreateAreaDto, actorId: number): Promise<AreaDoc> {
    const key = body.key?.trim() || slugify(body.name);
    if (!key) throw new BadRequest('No se pudo generar la key del área');
    await this.ensureUniqueKey(key);
    const doc = {
      name: body.name.trim(),
      key,
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    };
    const { insertedId } = await this.mongo.areas.insertOne(doc as AreaDoc);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateAreaDto, actorId: number): Promise<AreaDoc> {
    const current = await this.get(id);
    const changes: Partial<AreaDoc> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.key !== undefined && body.key !== current.key) {
      if (current.key === this.config.chat.default_area_key) {
        throw new Conflict('No se puede cambiar la key del área por defecto');
      }
      await this.ensureUniqueKey(body.key, current._id.toHexString());
      changes.key = body.key;
    }
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.areas.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const area = await this.get(id);
    if (area.key === this.config.chat.default_area_key) {
      throw new Conflict('No se puede eliminar el área por defecto');
    }
    const inUse = await this.mongo.conversations.countDocuments({ area_id: area._id }, { limit: 1 });
    if (inUse > 0) throw new Conflict('El área tiene conversaciones; redirígelas antes de eliminarla');
    await this.mongo.areas.updateOne({ _id: area._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Área ${area.name} eliminada` };
  }

  private async ensureUniqueKey(key: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.areas.findOne({ key });
    if (existing && existing._id.toHexString() !== exceptId) {
      throw new Conflict(`Ya existe un área con la key ${key}`);
    }
  }
}
