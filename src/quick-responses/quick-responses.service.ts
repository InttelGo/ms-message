import { Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { QuickResponseDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateQuickResponseDto, QuickResponseQuery, UpdateQuickResponseDto } from './quick-response.dto';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  user_id: { type: 'number' as const },
  key: { type: 'string' as const },
  content: { type: 'string' as const },
  active: { type: 'bool' as const },
};
const PAGE = { sortable: ['id', 'key', 'active', 'user_id', 'create_at', 'update_at'], default_sort: 'key', default_order: 'asc' as const };
const DUPLICATE_KEY = 11000;

@Injectable()
export class QuickResponsesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
  ) {}

  /** Todas (o las de `user_id` si viene), con filtros opcionales del buscador. */
  async list(query: QuickResponseQuery, filters?: SearchFilter[], userId?: number): Promise<Page<QuickResponseDoc>> {
    const owner = userId ?? query.user_id;
    const base: Filter<QuickResponseDoc> = { delete_at: null };
    if (owner) base.user_id = owner;
    if (query.active !== undefined) base.active = query.active;
    const filter = { $and: [base, buildFilter(filters, COLUMNS)] } as Filter<QuickResponseDoc>;
    const page = await paginate(this.mongo.quickResponses, filter, query, PAGE);
    return { ...page, items: await this.withUsers(page.items) };
  }

  async get(id: string): Promise<QuickResponseDoc> {
    const found = await this.mongo.quickResponses.findOne({ _id: toObjectId(id), delete_at: null });
    if (!found) throw new NotFound(`La respuesta rápida ${id} no existe`);
    return (await this.withUsers([found]))[0];
  }

  async create(body: CreateQuickResponseDto, actorId: number): Promise<QuickResponseDoc> {
    const userId = body.user_id ?? actorId;
    const key = body.key.trim();
    await this.assertKeyFree(userId, key);
    try {
      const { insertedId } = await this.mongo.quickResponses.insertOne({
        user_id: userId,
        key,
        content: body.content,
        active: body.active ?? true,
        create_at: new Date(),
        create_by: actorId,
        update_at: null,
        update_by: null,
        delete_at: null,
      } as unknown as QuickResponseDoc);
      return this.get(insertedId.toHexString());
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) throw this.duplicated(key);
      throw error;
    }
  }

  async update(id: string, body: UpdateQuickResponseDto, actorId: number): Promise<QuickResponseDoc> {
    const current = await this.get(id);
    const changes: Partial<QuickResponseDoc> = {};
    if (body.key !== undefined && body.key.trim() !== current.key) {
      await this.assertKeyFree(current.user_id, body.key.trim(), current._id.toHexString());
      changes.key = body.key.trim();
    }
    if (body.content !== undefined) changes.content = body.content;
    if (body.active !== undefined) changes.active = body.active;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    try {
      await this.mongo.quickResponses.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) throw this.duplicated(changes.key ?? current.key);
      throw error;
    }
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    await this.mongo.quickResponses.updateOne(
      { _id: current._id },
      { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } },
    );
    return { message: `Respuesta rápida ${current.key} eliminada` };
  }

  /** Agrega `user` (dueño) y `create_user` / `update_user` desde ms-user; `user_id` sigue siendo el id. */
  private async withUsers(items: QuickResponseDoc[]): Promise<QuickResponseDoc[]> {
    const [withAudit, owners] = await Promise.all([
      this.users.attach(items),
      this.users.findByIds(items.map((item) => item.user_id)),
    ]);
    return withAudit.map((item) => ({ ...item, user: owners.get(item.user_id) ?? null }));
  }

  private async assertKeyFree(userId: number, key: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.quickResponses.findOne({ user_id: userId, key, delete_at: null }, { projection: { _id: 1 } });
    if (existing && existing._id.toHexString() !== exceptId) throw this.duplicated(key);
  }

  private duplicated(key: string): Conflict {
    return new Conflict(`Ya tienes una respuesta rápida con el atajo ${key}`);
  }
}
