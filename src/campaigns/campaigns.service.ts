import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AnyBulkWriteOperation, Filter, ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, dayRange, SearchFilter } from '../common/search';
import { ConversationsService } from '../conversations/conversations.service';
import type { CampaignDoc, CampaignRecipientDoc, CampaignTemplateDoc, CampaignVariableDoc } from '../database/documents';
import type { CampaignStatus } from '../database/schemas';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';
import { UserClient } from '../integrations/user.client';
import { ProductsService } from '../products/products.service';
import { SERVER_EVENTS } from '../realtime/events';
import { RealtimeService } from '../realtime/realtime.service';
import { AudienceService } from './audience.service';
import { CreateCampaignDto, UpdateCampaignDto } from './campaign.dto';
import { renderTemplateText, TemplateParameters, templatePayload } from './template-payload';
import { TemplatesService } from './templates.service';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  name: { type: 'string' as const },
  description: { type: 'string' as const },
  status: { type: 'string' as const },
  program_at: { type: 'date' as const },
  template_id: { type: 'object_id' as const },
  category_ids: { type: 'object_id' as const },
  init_at: { type: 'date' as const },
  end_at: { type: 'date' as const },
};
const RECIPIENT_COLUMNS = {
  id: { type: 'object_id' as const },
  phone: { type: 'string' as const },
  name: { type: 'string' as const },
  service_id: { type: 'number' as const },
  status: { type: 'string' as const },
  message_id: { type: 'string' as const },
  error: { type: 'string' as const },
  sent_at: { type: 'date' as const },
  delivered_at: { type: 'date' as const },
  read_at: { type: 'date' as const },
  failed_at: { type: 'date' as const },
};
const PAGE = { sortable: ['id', 'name', 'status', 'program_at', 'init_at', 'end_at', 'create_at', 'update_at'], default_sort: 'create_at', default_order: 'desc' as const };
const RECIPIENT_PAGE = { sortable: ['id', 'phone', 'name', 'status', 'sent_at', 'read_at', 'create_at'], default_sort: 'create_at', default_order: 'asc' as const };
const ALIVE: Filter<CampaignDoc> = { delete_at: null };
const EDITABLE: CampaignStatus[] = ['draft', 'scheduled', 'paused'];

/** Valor de un campo con puntos (`client.full_name`) dentro de los datos del destinatario. */
export function pick(source: unknown, path: string | null | undefined): string | null {
  if (!path) return null;
  const value = path.split('.').reduce<unknown>((current, key) => (current && typeof current === 'object' ? (current as any)[key] : undefined), source);
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return String(value);
}

/** Parámetros de la plantilla para un destinatario según el origen de cada variable. */
export function resolveParameters(variables: CampaignVariableDoc[], recipient: Pick<CampaignRecipientDoc, 'data'>, headerMediaUrl: string | null): TemplateParameters {
  const params: TemplateParameters = { header: [], body: [], buttons: {}, header_media_url: headerMediaUrl };
  const data = recipient.data ?? {};
  const sorted = [...variables].sort((a, b) => a.position - b.position);
  for (const variable of sorted) {
    let value: string | null = null;
    if (variable.origin_type === 'service') value = pick((data as any).service, variable.origin_field);
    else if (variable.origin_type === 'client') value = pick((data as any).service?.client, variable.origin_field);
    else if (variable.origin_type === 'recipient') value = pick(data, variable.origin_field);
    const text = value ?? variable.default_value ?? '-';
    if (variable.component === 'header') params.header!.push(text);
    else if (variable.component === 'body') params.body!.push(text);
    else params.buttons![variable.position] = text;
  }
  return params;
}

@Injectable()
export class CampaignsService {
  private readonly log = new Logger(CampaignsService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
    private readonly templates: TemplatesService,
    private readonly audience: AudienceService,
    private readonly meta: MetaClient,
    private readonly conversations: ConversationsService,
    private readonly realtime: RealtimeService,
    private readonly products: ProductsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<CampaignDoc>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<CampaignDoc>;
    const page = await paginate(this.mongo.campaigns, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async get(id: string | ObjectId) {
    const campaign = await this.mongo.campaigns.findOne({ _id: toObjectId(id), delete_at: null });
    if (!campaign) throw new NotFound('La campaña no existe');
    const [template, categories, pending] = await Promise.all([
      this.mongo.campaignTemplates.findOne({ _id: campaign.template_id }, { projection: { name: 1, language: 1, status: 1, body_text: 1, header_type: 1 } }),
      this.mongo.campaignCategories.find({ _id: { $in: campaign.category_ids } }, { projection: { name: 1 } }).toArray(),
      this.mongo.campaignRecipients.countDocuments({ campaign_id: campaign._id, status: 'pending' }),
    ]);
    return { ...(await this.users.attach([campaign]))[0], template, categories, total_pending: pending };
  }

  async create(body: CreateCampaignDto, actorId: number) {
    const template = await this.requireTemplate(body.template_id);
    const categoryIds = await this.requireCategories(body.category_ids);
    const now = new Date();
    const { insertedId } = await this.mongo.campaigns.insertOne({
      name: body.name.trim(),
      description: body.description?.trim() || null,
      status: 'draft',
      program_at: body.program_at ? new Date(body.program_at) : null,
      header_media_url: body.header_media_url?.trim() || null,
      daily_shipping_rate: body.daily_shipping_rate ?? null,
      template_id: template._id,
      product_id: await this.requireProduct(body.product_id),
      category_ids: categoryIds,
      total_recipients: 0,
      total_sent: 0,
      total_received: 0,
      total_read: 0,
      total_failed: 0,
      init_at: null,
      end_at: null,
      create_at: now,
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as CampaignDoc);
    return this.get(insertedId);
  }

  /** Borrador: se cambia todo. Programada o pausada: nombre, descripción, fecha, tope diario y archivo del encabezado. */
  async update(id: string, body: UpdateCampaignDto, actorId: number) {
    const current = await this.get(id);
    if (!EDITABLE.includes(current.status)) throw new Conflict(`No se puede editar una campaña ${current.status}`);
    const changes: Partial<CampaignDoc> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.description !== undefined) changes.description = body.description?.trim() || null;
    if (body.program_at !== undefined) changes.program_at = body.program_at ? new Date(body.program_at) : null;
    if (body.daily_shipping_rate !== undefined) changes.daily_shipping_rate = body.daily_shipping_rate ?? null;
    if (body.header_media_url !== undefined) changes.header_media_url = body.header_media_url?.trim() || null;
    if (body.template_id !== undefined || body.category_ids !== undefined || body.product_id !== undefined) {
      if (current.status !== 'draft') throw new Conflict('La plantilla, el número y las categorías solo se cambian en borrador');
      if (body.product_id !== undefined) changes.product_id = await this.requireProduct(body.product_id);
      if (body.template_id !== undefined) changes.template_id = (await this.requireTemplate(body.template_id))._id;
      if (body.category_ids !== undefined) changes.category_ids = await this.requireCategories(body.category_ids);
    }
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.campaigns.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.notify(current._id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    if (current.status === 'running') throw new Conflict('Pausa o cancela la campaña antes de eliminarla');
    await this.mongo.campaigns.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    if (current.status !== 'completed') {
      await this.mongo.campaignRecipients.updateMany({ campaign_id: current._id, status: 'pending' }, { $set: { status: 'skipped', update_at: new Date() } });
    }
    return { message: `Campaña ${current.name} eliminada` };
  }

  /** Arma la lista de destinatarios desde las categorías y la deja programada o en envío. */
  async start(id: string, actorId: number) {
    const current = await this.get(id);
    if (current.status !== 'draft') throw new Conflict(`La campaña ya fue iniciada (${current.status})`);
    const template = await this.requireTemplate(current.template_id);
    if (template.status !== 'APPROVED') throw new BadRequest(`La plantilla ${template.name} no está aprobada en Meta (${template.status})`);
    this.ensureHeaderMedia(template, current.header_media_url);
    if (!this.meta.configured) throw new BadRequest('La integración con WhatsApp no está configurada');
    const categories = await this.mongo.campaignCategories.find({ _id: { $in: current.category_ids }, delete_at: null }).toArray();
    const members = await this.audience.resolve(categories);
    if (members.length === 0) throw new BadRequest('Las categorías no tienen destinatarios con teléfono');

    const now = new Date();
    const operations: AnyBulkWriteOperation<CampaignRecipientDoc>[] = members.map((member) => ({
      updateOne: {
        filter: { campaign_id: current._id, phone: member.phone },
        update: {
          $setOnInsert: {
            campaign_id: current._id,
            phone: member.phone,
            service_id: member.service_id,
            name: member.name,
            data: member.data,
            parameters: null,
            status: 'pending',
            message_id: null,
            error: null,
            sent_at: null,
            delivered_at: null,
            read_at: null,
            failed_at: null,
            create_at: now,
            update_at: null,
          },
        },
        upsert: true,
      },
    }));
    for (let from = 0; from < operations.length; from += 1000) {
      await this.mongo.campaignRecipients.bulkWrite(operations.slice(from, from + 1000), { ordered: false });
    }
    const future = current.program_at && current.program_at.getTime() > Date.now();
    await this.mongo.campaigns.updateOne(
      { _id: current._id, status: 'draft' },
      {
        $set: {
          status: future ? 'scheduled' : 'running',
          total_recipients: members.length,
          ...(future ? {} : { init_at: now }),
          update_at: now,
          update_by: actorId,
        },
      },
    );
    return this.notify(current._id);
  }

  async pause(id: string, actorId: number) {
    return this.transition(id, ['running', 'scheduled'], 'paused', actorId);
  }

  async resume(id: string, actorId: number) {
    const current = await this.get(id);
    const future = current.program_at && current.program_at.getTime() > Date.now();
    return this.transition(id, ['paused'], future ? 'scheduled' : 'running', actorId);
  }

  async cancel(id: string, actorId: number) {
    const result = await this.transition(id, ['draft', 'scheduled', 'running', 'paused'], 'cancelled', actorId, { end_at: new Date() });
    await this.mongo.campaignRecipients.updateMany({ campaign_id: toObjectId(id), status: 'pending' }, { $set: { status: 'skipped', update_at: new Date() } });
    return result;
  }

  async recipients(id: string, query: PageQuery, filters?: SearchFilter[]): Promise<Page<CampaignRecipientDoc>> {
    const campaign = await this.get(id);
    const filter = { $and: [{ campaign_id: campaign._id }, buildFilter(filters, RECIPIENT_COLUMNS)] } as Filter<CampaignRecipientDoc>;
    return paginate(this.mongo.campaignRecipients, filter, query, RECIPIENT_PAGE);
  }

  /** Conteo de destinatarios por estado (resumen de la campaña). */
  async stats(id: string): Promise<Record<string, number>> {
    const campaign = await this.get(id);
    const rows = await this.mongo.campaignRecipients
      .aggregate<{ _id: string; total: number }>([{ $match: { campaign_id: campaign._id } }, { $group: { _id: '$status', total: { $sum: 1 } } }])
      .toArray();
    const stats: Record<string, number> = { pending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 };
    for (const row of rows) stats[row._id] = row.total;
    return { ...stats, total: rows.reduce((sum, row) => sum + row.total, 0) };
  }

  // ─── Envío (lo llama el worker) ───────────────────────────────────────────

  /** Programadas cuya hora llegó pasan a envío. */
  async activateScheduled(): Promise<void> {
    const due = await this.mongo.campaigns.find({ ...ALIVE, status: 'scheduled', $or: [{ program_at: null }, { program_at: { $lte: new Date() } }] }).toArray();
    for (const campaign of due) {
      await this.mongo.campaigns.updateOne({ _id: campaign._id, status: 'scheduled' }, { $set: { status: 'running', init_at: campaign.init_at ?? new Date(), update_at: new Date() } });
      this.notify(campaign._id).catch(() => undefined);
    }
  }

  /** Envía un lote de la campaña respetando el tope diario. Devuelve cuántos se enviaron. */
  async sendBatch(campaign: CampaignDoc): Promise<number> {
    let quota = this.config.campaigns.batch_size;
    if (campaign.daily_shipping_rate) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: this.config.timezone }).format(new Date());
      const sentToday = await this.mongo.campaignRecipients.countDocuments({ campaign_id: campaign._id, sent_at: { $gte: dayRange(today).start } });
      quota = Math.min(quota, campaign.daily_shipping_rate - sentToday);
    }
    if (quota <= 0) return 0;
    const pending = await this.mongo.campaignRecipients.find({ campaign_id: campaign._id, status: 'pending' }).sort({ _id: 1 }).limit(quota).toArray();
    if (pending.length === 0) {
      await this.mongo.campaigns.updateOne({ _id: campaign._id, status: 'running' }, { $set: { status: 'completed', end_at: new Date(), update_at: new Date() } });
      await this.notify(campaign._id).catch(() => undefined);
      return 0;
    }
    const template = await this.mongo.campaignTemplates.findOne({ _id: campaign.template_id });
    if (!template || template.status !== 'APPROVED') {
      await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $set: { status: 'failed', end_at: new Date(), update_at: new Date() } });
      this.log.warn(`Campaña ${campaign.name}: la plantilla ya no está aprobada; se detiene`);
      await this.notify(campaign._id).catch(() => undefined);
      return 0;
    }
    const variables = await this.templates.variablesOf(template);
    let sent = 0;
    for (const recipient of pending) {
      const current = await this.mongo.campaigns.findOne({ _id: campaign._id }, { projection: { status: 1 } });
      if (current?.status !== 'running') break;
      if (await this.sendOne(campaign, template, variables, recipient)) sent++;
    }
    await this.notify(campaign._id).catch(() => undefined);
    return sent;
  }

  private async sendOne(campaign: CampaignDoc, template: CampaignTemplateDoc, variables: CampaignVariableDoc[], recipient: CampaignRecipientDoc): Promise<boolean> {
    const params = resolveParameters(variables, recipient, campaign.header_media_url);
    const parameters = [...(params.header ?? []), ...(params.body ?? [])];
    try {
      const product = await this.products.byId(campaign.product_id);
      const wamid = await this.meta.send({ to: recipient.phone, ...templatePayload(template, params) }, product?.phone_number_id);
      const now = new Date();
      await this.mongo.campaignRecipients.updateOne(
        { _id: recipient._id },
        { $set: { status: 'sent', message_id: wamid, parameters, sent_at: now, error: null, update_at: now } },
      );
      await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $inc: { total_sent: 1 } });
      if (product) await this.copyToConversation(campaign, template, params, recipient.phone, wamid, product._id);
      return true;
    } catch (error) {
      const now = new Date();
      await this.mongo.campaignRecipients.updateOne(
        { _id: recipient._id },
        { $set: { status: 'failed', parameters, error: String(error.message ?? error).slice(0, 500), failed_at: now, update_at: now } },
      );
      await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $inc: { total_failed: 1 } });
      return false;
    }
  }

  /** Si el cliente ya tiene chat, la plantilla queda en la conversación para que el asesor la vea. */
  private async copyToConversation(
    campaign: CampaignDoc,
    template: CampaignTemplateDoc,
    params: TemplateParameters,
    phone: string,
    wamid: string,
    productId: ObjectId,
  ): Promise<void> {
    try {
      const conversation = await this.conversations.findByPhone(phone, productId);
      if (!conversation) return;
      await this.conversations.recordOutbound(
        conversation._id,
        {
          message_id: wamid,
          content: renderTemplateText(template, params),
          type: 'template',
          is_read: false,
          status: 'sent',
          timestamp: Date.now(),
          sender: { id: 'campaign', name: `Campaña: ${campaign.name}`, is_client: false },
          campaign_id: campaign._id,
        },
        'campaign',
      );
    } catch (error) {
      this.log.debug(`No se copió la campaña al chat ${phone}: ${error.message}`);
    }
  }

  /** Estado de entrega desde el webhook. Cuenta cada destinatario una sola vez por estado. */
  async applyStatus(messageId: string, status: 'sent' | 'delivered' | 'read' | 'failed', error: string | null): Promise<boolean> {
    const now = new Date();
    let before: CampaignRecipientDoc | null = null;
    const inc: Record<string, number> = {};
    if (status === 'delivered') {
      before = await this.mongo.campaignRecipients.findOneAndUpdate({ message_id: messageId, status: 'sent' }, { $set: { status: 'delivered', delivered_at: now, update_at: now } });
      if (before) inc.total_received = 1;
    } else if (status === 'read') {
      before = await this.mongo.campaignRecipients.findOneAndUpdate(
        { message_id: messageId, status: { $in: ['sent', 'delivered'] } },
        { $set: { status: 'read', read_at: now, update_at: now } },
      );
      if (before) {
        inc.total_read = 1;
        if (before.status === 'sent') inc.total_received = 1;
      }
    } else if (status === 'failed') {
      before = await this.mongo.campaignRecipients.findOneAndUpdate(
        { message_id: messageId, status: { $ne: 'failed' } },
        { $set: { status: 'failed', error: error ?? 'Meta reportó la entrega como fallida', failed_at: now, update_at: now } },
      );
      if (before) inc.total_failed = 1;
    }
    if (!before) return false;
    await this.mongo.campaigns.updateOne({ _id: before.campaign_id }, { $inc: inc });
    return true;
  }

  async running(): Promise<CampaignDoc[]> {
    return this.mongo.campaigns.find({ ...ALIVE, status: 'running' }).toArray();
  }

  private async transition(id: string, from: CampaignStatus[], to: CampaignStatus, actorId: number, extra: Partial<CampaignDoc> = {}) {
    const current = await this.get(id);
    if (!from.includes(current.status)) throw new Conflict(`No se puede pasar de ${current.status} a ${to}`);
    await this.mongo.campaigns.updateOne(
      { _id: current._id, status: current.status },
      { $set: { status: to, ...(to === 'running' && !current.init_at ? { init_at: new Date() } : {}), ...extra, update_at: new Date(), update_by: actorId } },
    );
    return this.notify(current._id);
  }

  private async notify(id: ObjectId) {
    const campaign = await this.get(id);
    this.realtime.broadcast(SERVER_EVENTS.CAMPAIGN_UPDATED, { campaign });
    return campaign;
  }

  /** Producto que envía la campaña; vacío: null (se usa el principal al enviar). */
  private async requireProduct(id: string | null | undefined): Promise<ObjectId | null> {
    if (!id?.trim()) return null;
    const product = await this.mongo.products.findOne({ _id: toObjectId(id, 'product_id'), delete_at: null });
    if (!product) throw new NotFound('El producto no existe');
    return product._id;
  }

  private async requireTemplate(id: string | ObjectId): Promise<CampaignTemplateDoc> {
    const template = await this.mongo.campaignTemplates.findOne({ _id: toObjectId(id, 'template_id'), delete_at: null });
    if (!template) throw new NotFound('La plantilla no existe');
    return template;
  }

  private async requireCategories(ids: string[]): Promise<ObjectId[]> {
    const objectIds = [...new Set(ids)].map((id) => toObjectId(id, 'category_ids'));
    if (objectIds.length === 0) throw new BadRequest('La campaña necesita al menos una categoría');
    const found = await this.mongo.campaignCategories.countDocuments({ _id: { $in: objectIds }, delete_at: null });
    if (found !== objectIds.length) throw new NotFound('Alguna de las categorías no existe');
    return objectIds;
  }

  private ensureHeaderMedia(template: CampaignTemplateDoc, url: string | null | undefined): void {
    if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(template.header_type) && !url?.trim()) {
      throw new BadRequest(`La plantilla ${template.name} tiene encabezado ${template.header_type}: falta header_media_url`);
    }
  }
}
