import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { CampaignCategoryDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { ClientClient } from '../integrations/client.client';
import { toWaId } from '../integrations/phone';
import { ServiceClient, ServiceSummary } from '../integrations/service.client';
import { AudienceMember, AudienceService } from './audience.service';
import { ImportType, MAX_IMPORT_FILE, readImport } from './audience-import';
import { CreateCategoryDto, UpdateCategoryDto } from './campaign.dto';

const COLUMNS = { ...AUDIT_COLUMNS, name: { type: 'string' as const }, description: { type: 'string' as const } };
const PAGE = { sortable: ['id', 'name', 'create_at', 'update_at'], default_sort: 'name', default_order: 'asc' as const };
const ALIVE: Filter<CampaignCategoryDoc> = { delete_at: null };

const uniq = <T>(values: T[] | undefined): T[] => [...new Set(values ?? [])];

export interface ImportCheck {
  type: ImportType;
  total_rows: number;
  /** Filas con un id que ya salió más arriba. */
  repeated: number;
  /** Registrados. `phones`: teléfonos a los que les llegaría (0: no recibe). */
  items: { id: number; code: string | null; name: string | null; identification: string | null; phones: number }[];
  missing: { row: number; id: number | null; name: string | null; reason: string }[];
}

/** Categorías: audiencias reutilizables de servicios (por id, por cliente o filtros de ms-service). Los envíos van a sus teléfonos. */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
    private readonly audience: AudienceService,
    private readonly clients: ClientClient,
    private readonly services: ServiceClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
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
        clients: row.client_ids?.length ?? 0,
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

  /**
   * Revisa los ids de un Excel sin guardar nada: cuáles están registrados, cuáles no y cuáles no tienen teléfono en
   * sus servicios (no recibirían). La App agrega los registrados al grupo.
   */
  async checkImport(file: Express.Multer.File | undefined, type: ImportType): Promise<ImportCheck> {
    if (!file?.buffer?.length) throw new BadRequest('Adjunta el Excel en el campo file');
    if (file.size > MAX_IMPORT_FILE) throw new BadRequest('El Excel supera 10 MB');
    const rows = await readImport(file.buffer, type);
    const ids = uniq(rows.map((row) => row.id).filter((id): id is number => id !== null));

    const registered = type === 'client' ? await this.clients.findByIds(ids) : null;
    const services = await this.services.collectIn(type === 'client' ? 'client_id' : 'id', registered ? [...registered.keys()] : ids);
    const owner = (service: ServiceSummary) => (type === 'client' ? service.client_id : service.id);
    const phones = new Map<number, Set<string>>();
    const byId = new Map<number, ServiceSummary>();
    for (const service of services) {
      const id = owner(service);
      if (id === null) continue;
      byId.set(id, service);
      const list = phones.get(id) ?? new Set<string>();
      for (const phone of service.phones) {
        const waId = toWaId(phone.number, this.config.chat.country_code);
        if (waId) list.add(waId);
      }
      phones.set(id, list);
    }

    const items: ImportCheck['items'] = [];
    const missing: ImportCheck['missing'] = [];
    const seen = new Set<number>();
    let repeated = 0;
    for (const row of rows) {
      if (row.id === null) {
        missing.push({ row: row.row, id: null, name: row.name, reason: row.value ? `"${row.value}" no es un id` : 'Sin id' });
        continue;
      }
      if (seen.has(row.id)) {
        repeated += 1;
        continue;
      }
      seen.add(row.id);
      const client = registered?.get(row.id);
      const service = byId.get(row.id);
      if (type === 'client' ? !client : !service) {
        missing.push({ row: row.row, id: row.id, name: row.name, reason: 'No registrado' });
        continue;
      }
      items.push({
        id: row.id,
        code: type === 'service' ? (service?.code ?? null) : null,
        name: client?.full_name ?? service?.client?.full_name ?? row.name,
        identification: client?.identification ?? service?.client?.identification ?? null,
        phones: phones.get(row.id)?.size ?? 0,
      });
    }
    return { type, total_rows: rows.length, repeated, items, missing };
  }

  async create(body: CreateCategoryDto, actorId: number): Promise<CampaignCategoryDoc> {
    await this.ensureUnique(body.name);
    this.ensureAudience(body);
    const { insertedId } = await this.mongo.campaignCategories.insertOne({
      name: body.name.trim(),
      description: body.description?.trim() || null,
      service_ids: uniq(body.service_ids),
      client_ids: uniq(body.client_ids),
      phones: [],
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
    if (body.client_ids !== undefined) changes.client_ids = uniq(body.client_ids);
    // Las categorías viejas con teléfonos sueltos los pierden al editarse (ya no se usan).
    if ((current.phones?.length ?? 0) > 0) changes.phones = [];
    if (body.filters !== undefined) changes.filters = body.filters;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    const merged = { ...current, ...changes };
    this.ensureAudience(merged);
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

  private ensureAudience(audience: { service_ids?: number[]; client_ids?: number[]; filters?: unknown[] }): void {
    if (!audience.service_ids?.length && !audience.client_ids?.length && !audience.filters?.length) {
      throw new BadRequest('La categoría necesita clientes, servicios o filtros de servicios (los envíos masivos solo van a teléfonos de servicios)');
    }
  }

  private async ensureUnique(name: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.campaignCategories.findOne({ name: name.trim(), delete_at: null });
    if (existing && existing._id.toHexString() !== exceptId) throw new Conflict(`Ya existe la categoría ${name}`);
  }
}
