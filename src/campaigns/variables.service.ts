import { Injectable } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { CampaignVariableDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateVariableDto, UpdateVariableDto } from './campaign.dto';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  component: { type: 'string' as const },
  name: { type: 'string' as const },
  position: { type: 'number' as const },
  origin_type: { type: 'string' as const },
  origin_field: { type: 'string' as const },
  description: { type: 'string' as const },
};
const PAGE = { sortable: ['id', 'name', 'component', 'position', 'create_at'], default_sort: 'name', default_order: 'asc' as const };
const ALIVE: Filter<CampaignVariableDoc> = { delete_at: null };

/** Variables de plantilla: de dónde sale el valor de cada {{n}} para cada destinatario. */
@Injectable()
export class VariablesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<CampaignVariableDoc>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<CampaignVariableDoc>;
    const page = await paginate(this.mongo.campaignVariables, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async select() {
    const rows = await this.mongo.campaignVariables.find(ALIVE).sort({ name: 1 }).toArray();
    return { items: rows.map((row) => ({ value: row._id.toHexString(), label: row.name, component: row.component, position: row.position })) };
  }

  async get(id: string): Promise<CampaignVariableDoc> {
    const row = await this.mongo.campaignVariables.findOne({ _id: toObjectId(id), delete_at: null });
    if (!row) throw new NotFound('La variable no existe');
    return (await this.users.attach([row]))[0];
  }

  async create(body: CreateVariableDto, actorId: number): Promise<CampaignVariableDoc> {
    await this.ensureUnique(body.name);
    this.ensureOrigin(body.origin_type, body.origin_field, body.default_value);
    const { insertedId } = await this.mongo.campaignVariables.insertOne({
      component: body.component ?? 'body',
      name: body.name.trim(),
      position: body.position ?? 0,
      origin_type: body.origin_type,
      origin_field: body.origin_field?.trim() || null,
      default_value: body.default_value ?? null,
      description: body.description?.trim() || null,
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as CampaignVariableDoc);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateVariableDto, actorId: number): Promise<CampaignVariableDoc> {
    const current = await this.get(id);
    const changes: Partial<CampaignVariableDoc> = {};
    if (body.name !== undefined) {
      await this.ensureUnique(body.name, id);
      changes.name = body.name.trim();
    }
    if (body.component !== undefined) changes.component = body.component;
    if (body.position !== undefined) changes.position = body.position;
    if (body.origin_type !== undefined) changes.origin_type = body.origin_type;
    if (body.origin_field !== undefined) changes.origin_field = body.origin_field?.trim() || null;
    if (body.default_value !== undefined) changes.default_value = body.default_value ?? null;
    if (body.description !== undefined) changes.description = body.description?.trim() || null;
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    const merged = { ...current, ...changes };
    this.ensureOrigin(merged.origin_type, merged.origin_field, merged.default_value);
    await this.mongo.campaignVariables.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    const used = await this.mongo.campaignTemplates.findOne({ variable_ids: current._id, delete_at: null }, { projection: { name: 1 } });
    if (used) throw new Conflict(`La plantilla ${used.name} usa esta variable`);
    await this.mongo.campaignVariables.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Variable ${current.name} eliminada` };
  }

  private ensureOrigin(origin: string, field: string | null | undefined, fallback: string | null | undefined): void {
    if (origin === 'static' && !fallback) throw new BadRequest('Una variable estática necesita default_value');
    if (origin !== 'static' && !field?.trim()) throw new BadRequest('origin_field es obligatorio para variables que salen del servicio, cliente, destinatario, factura, transacción, instalación, ticket, tarea o de quien llama');
  }

  private async ensureUnique(name: string, exceptId?: string): Promise<void> {
    const existing = await this.mongo.campaignVariables.findOne({ name: name.trim(), delete_at: null });
    if (existing && existing._id.toHexString() !== exceptId) throw new Conflict(`Ya existe la variable ${name}`);
  }
}
