import { Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { CampaignCategoryDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { AudienceMember, AudienceService } from './audience.service';
import { CreateCategoryDto, UpdateCategoryDto } from './campaign.dto';

const COLUMNS = { ...AUDIT_COLUMNS, name: { type: 'string' as const }, description: { type: 'string' as const } };
const PAGE = { sortable: ['id', 'name', 'create_at', 'update_at'], default_sort: 'name', default_order: 'asc' as const };
const ALIVE: Filter<CampaignCategoryDoc> = { delete_at: null };

const uniq = <T>(values: T[] | undefined): T[] => [...new Set(values ?? [])];

/** Categorías: audiencias reutilizables (servicios, filtros de ms-service o teléfonos sueltos). */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
    private readonly audience: AudienceService,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<CampaignCategoryDoc>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<CampaignCategoryDoc>;
    const page = await paginate(this.mongo.campaignCategories, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async select() {
    const rows = await this.mongo.campaignCategories.find(ALIVE).sort({ name: 1 }).toArray();
    return {
      items: rows.map((row) => ({
        value: row._id.toHexString(),
        label: row.name,
        services: row.service_ids?.length ?? 0,
        phones: row.phones?.length ?? 0,
        has_filters: (row.filters?.length ?? 0) > 0,
      })),
    };
  }

  async get(id: string): Promise<CampaignCategoryDoc> {
    const row = await this.mongo.campaignCategories.findOne({ _id: toObjectId(id), delete_at: null });
    if (!row) throw new NotFound('La categoría no existe');
    return (await this.users.attach([row]))[0];
  }

  /** Destinatarios que saldrían hoy de la categoría (primeros `limit`) y el total. */
  async preview(id: string, limit = 50): Promise<{ total: number; items: AudienceMember[] }> {
    const members = await this.audience.resolve([await this.get(id)]);
    return { total: members.length, items: members.slice(0, Math.min(Math.max(limit, 1), 500)) };
  }

  async create(body: CreateCategoryDto, actorId: number): Promise<CampaignCategoryDoc> {
    await this.ensureUnique(body.name);
    this.ensureAudience(body.service_ids, body.phones, body.filters);
    const { insertedId } = await this.mongo.campaignCategories.insertOne({
      name: body.name.trim(),
      description: body.description?.trim() || null,
      service_ids: uniq(body.service_ids),
      phones: uniq(body.phones?.map((phone) => phone.trim()).filter(Boolean)),
      filters: body.filters ?? [],
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as CampaignCategoryDoc);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateCategoryDto, actorId: number): Promise<CampaignCategoryDoc> {
    const current = await this.get(id);
    const changes: Partial<CampaignCategoryDoc> = {};
    if (body.name !== undefined) {
      await this.ensureUnique(body.name, id);
      changes.name = body.name.trim();
    }
    if (body.description !== undefined) changes.description = body.description?.trim() || null;
    if (body.service_ids !== undefined) changes.service_ids = uniq(body.service_ids);
    if (body.phones !== undefined) changes.phones = uniq(body.phones.map((phone) => phone.trim()).filter(Boolean));
    if (body.filters !== undefined) changes.filters = body.filters;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    const merged = { ...current, ...changes };
    this.ensureAudience(merged.service_ids, merged.phones, merged.filters);
    await this.mongo.campaignCategories.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    const used = await this.mongo.campaigns.countDocuments({ category_ids: current._id, delete_at: null, status: { $in: ['draft', 'scheduled', 'running', 'paused'] } });
    if (used > 0) throw new Conflict('Hay campañas sin terminar que usan esta categoría');
    await this.mongo.campaignCategories.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Categoría ${current.name} eliminada` };
  }

  private ensureAudience(serviceIds?: number[], phones?: string[], filters?: unknown[]): void {
    if (!serviceIds?.length && !phones?.length && !filters?.length) {
      throw new BadRequest('La categoría necesita servicios, teléfonos o filtros');
    }
  }

  private async ensureUnique(name: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.campaignCategories.findOne({ name: name.trim(), delete_at: null });
    if (existing && existing._id.toHexString() !== exceptId) throw new Conflict(`Ya existe la categoría ${name}`);
  }
}
