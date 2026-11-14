import { Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { escapeRegex } from '../common/text';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { MapNodeStatusDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateMapNodeStatusDto, UpdateMapNodeStatusDto } from './map-node-status.dto';

const COLUMNS = { ...AUDIT_COLUMNS, description: { type: 'string' as const }, color: { type: 'string' as const } };
const PAGE = { sortable: ['id', 'description', 'color', 'create_at', 'update_at'], default_sort: 'id', default_order: 'asc' as const };
const ACTIVE: Filter<MapNodeStatusDoc> = { delete_at: null };

/** Estados del mapa de nodos (catálogo: descripción y color). */
@Injectable()
export class MapNodeStatusesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<MapNodeStatusDoc>> {
    const filter = { $and: [ACTIVE, buildFilter(filters, COLUMNS)] } as Filter<MapNodeStatusDoc>;
    const page = await paginate(this.mongo.mapNodeStatuses, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async select(): Promise<{ items: { value: string; label: string; color: string | null }[] }> {
    const rows = await this.mongo.mapNodeStatuses.find(ACTIVE).sort({ description: 1 }).toArray();
    return { items: rows.map((row) => ({ value: row._id.toHexString(), label: row.description, color: row.color })) };
  }

  async get(id: string): Promise<MapNodeStatusDoc> {
    const row = await this.mongo.mapNodeStatuses.findOne({ _id: toObjectId(id), delete_at: null });
    if (!row) throw new NotFound(`Estado ${id} no existe`);
    return (await this.users.attach([row]))[0];
  }

  async create(body: CreateMapNodeStatusDto, actorId: number): Promise<MapNodeStatusDoc> {
    await this.ensureUnique(body.description);
    const { insertedId } = await this.mongo.mapNodeStatuses.insertOne({
      description: body.description.trim(),
      color: body.color?.trim() || null,
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as MapNodeStatusDoc);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateMapNodeStatusDto, actorId: number): Promise<MapNodeStatusDoc> {
    const current = await this.get(id);
    const changes: Partial<MapNodeStatusDoc> = {};
    if (body.description !== undefined) {
      await this.ensureUnique(body.description, id);
      changes.description = body.description.trim();
    }
    if (body.color !== undefined) changes.color = body.color?.trim() || null;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.mapNodeStatuses.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    await this.mongo.mapNodeStatuses.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Estado ${current.description} eliminado` };
  }

  private async ensureUnique(description: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.mapNodeStatuses.findOne({
      delete_at: null,
      description: { $regex: `^${escapeRegex(description.trim())}$`, $options: 'i' },
    });
    if (existing && existing._id.toHexString() !== exceptId) {
      throw new Conflict(`Ya existe el estado ${description}`);
    }
  }
}
