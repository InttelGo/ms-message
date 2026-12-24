import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AnyBulkWriteOperation, Filter, ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BadGateway, BadRequest, Conflict, NotFound } from '../common/exceptions';
import { maybeObjectId, toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, dayRange, SearchFilter } from '../common/search';
import { ConversationsService } from '../conversations/conversations.service';
import type { CampaignDoc, CampaignRecipientDoc, CampaignTemplateDoc, CampaignVariableDoc, ProductDoc, StoredFile, UploadedMedia } from '../database/documents';
import type { CampaignStatus } from '../database/schemas';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';
import { UserClient } from '../integrations/user.client';
import { PaymentClient } from '../integrations/payment.client';
import { PROCESS_ORIGINS, ProcessDataClient } from '../integrations/process-data.client';
import { ProductsService } from '../products/products.service';
import { SERVER_EVENTS } from '../realtime/events';
import { RealtimeService } from '../realtime/realtime.service';
import { AudienceService } from './audience.service';
import { CreateCampaignDto, SendTemplateDto, UpdateCampaignDto } from './campaign.dto';
import { deliveryReason, DeliveryError, errorCodeOf } from './delivery-errors';
import { MediaStorage } from './media.storage';
import { countParameters, renderPreview, renderTemplateText, TemplateParameters, templatePayload, TemplatePreview, templateSlots } from './template-payload';
import { toWaId } from '../integrations/phone';
import { sendableHeader, templateImagePath, TemplatesService } from './templates.service';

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
  replied_at: { type: 'date' as const },
  failed_at: { type: 'date' as const },
  error_code: { type: 'number' as const },
  error_reason: { type: 'string' as const },
  reply: { type: 'string' as const },
};
const PAGE = { sortable: ['id', 'name', 'status', 'program_at', 'init_at', 'end_at', 'create_at', 'update_at'], default_sort: 'create_at', default_order: 'desc' as const };
const RECIPIENT_PAGE = { sortable: ['id', 'phone', 'name', 'status', 'sent_at', 'delivered_at', 'read_at', 'replied_at', 'failed_at', 'error_code', 'create_at'], default_sort: 'create_at', default_order: 'asc' as const };
const ALIVE: Filter<CampaignDoc> = { delete_at: null };
const EDITABLE: CampaignStatus[] = ['draft', 'scheduled', 'paused'];
/** Los media_id de Meta vencen a los 30 días: se vuelven a subir antes. */
const MEDIA_ID_TTL_MS = 25 * 24 * 60 * 60 * 1000;
/** Ruta (vía proxy) de la imagen guardada de una campaña. */
const campaignImagePath = (id: string) => `/campaigns/${id}/header-image`;

/** Un mensaje del cliente que puede ser respuesta a una campaña. */
export interface InboundForCampaign {
  product_id: ObjectId;
  wa_id: string;
  message_id: string;
  /** Texto que se guarda como respuesta (texto, botón, "Imagen recibida"…). */
  content: string;
  /** wamid citado (el cliente respondió sobre la plantilla) o al que reaccionó. */
  context_id: string | null;
  timestamp: Date;
}

/** Valor de un campo con puntos (`client.full_name`) dentro de los datos del destinatario. */
export function pick(source: unknown, path: string | null | undefined): string | null {
  if (!path) return null;
  const value = path.split('.').reduce<unknown>((current, key) => (current && typeof current === 'object' ? (current as any)[key] : undefined), source);
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return String(value);
}

/** Valor de una variable para un destinatario (con el valor por defecto si el dato está vacío). */
export function variableValue(variable: CampaignVariableDoc, recipient: Pick<CampaignRecipientDoc, 'data'>): string {
  const data = recipient.data ?? {};
  let value: string | null = null;
  // Del servicio también se llega al cliente: origin_field `client.full_name`.
  if (variable.origin_type === 'service') value = pick((data as any).service, variable.origin_field);
  else if (variable.origin_type === 'client') value = pick((data as any).service?.client, variable.origin_field);
  else if (variable.origin_type === 'recipient') value = pick(data, variable.origin_field);
  // Las llena PaymentClient.attach al armar los destinatarios (solo si la plantilla las usa).
  else if (variable.origin_type === 'build') value = pick((data as any).build, variable.origin_field);
  else if (variable.origin_type === 'transaction') value = pick((data as any).transaction, variable.origin_field);
  // Las llena ProcessDataClient.attach: última instalación, ticket o tarea.
  else if ((PROCESS_ORIGINS as readonly string[]).includes(variable.origin_type)) value = pick((data as any)[variable.origin_type], variable.origin_field);
  // Las envía otro sistema al mandar la plantilla (SendTemplateDto.values), p. ej. ms-pse con el comprobante de pago.
  else if (variable.origin_type === 'request') value = pick((data as any).request, variable.origin_field);
  return value ?? variable.default_value ?? '-';
}

/**
 * Comprobante de pago (ms-pse manda `payer_name`, `cus`...): los mismos datos para las variables `transaccion_*` y
 * `cliente_nombre`. En un envío directo no hay servicio de dónde sacarlas y, si la plantilla las usa en vez de las
 * `comprobante_*`, saldrían con su valor por defecto ("cliente", "-").
 */
export function receiptData(values: Record<string, string> | undefined): Record<string, unknown> {
  if (!values?.payer_name || !values.cus) return {};
  return {
    service: { client: { full_name: values.payer_name } },
    transaction: {
      ...values,
      payer_identification: values.identification,
      service_value: values.value,
      response_date: values.date,
    },
  };
}

/**
 * Parámetros de la plantilla para un destinatario. Las variables (`variable_ids` de la plantilla) van en el orden de
 * sus huecos (`templateSlots`): así una misma variable sirve en cualquier {{n}} y en cualquier plantilla.
 * Si no coinciden en número (plantillas viejas), se usa la posición y el componente guardados en cada variable.
 */
export function resolveParameters(
  variables: CampaignVariableDoc[],
  recipient: Pick<CampaignRecipientDoc, 'data'>,
  headerMedia: TemplateParameters['header_media'] = null,
  template?: Pick<CampaignTemplateDoc, 'header_type' | 'header_text' | 'body_text' | 'buttons'>,
): TemplateParameters {
  const params: TemplateParameters = { header: [], body: [], buttons: {}, header_media: headerMedia };
  const slots = template ? templateSlots(template) : [];
  if (slots.length > 0 && slots.length === variables.length) {
    slots.forEach((slot, index) => {
      const text = variableValue(variables[index], recipient);
      if (slot.component === 'header') params.header!.push(text);
      else if (slot.component === 'body') params.body!.push(text);
      else params.buttons![slot.position] = text;
    });
    return params;
  }
  const sorted = [...variables].sort((a, b) => a.position - b.position);
  for (const variable of sorted) {
    const text = variableValue(variable, recipient);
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
    private readonly storage: MediaStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly payments: PaymentClient,
    private readonly processes: ProcessDataClient,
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
      this.mongo.campaignTemplates.findOne(
        { _id: campaign.template_id },
        { projection: { name: 1, language: 1, status: 1, body_text: 1, header_type: 1, header_text: 1, footer_text: 1, buttons: 1, header_image: 1 } },
      ),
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
      header_image: null,
      header_media: [],
      daily_shipping_rate: body.daily_shipping_rate ?? null,
      template_id: template._id,
      product_id: await this.requireProduct(body.product_id),
      category_ids: categoryIds,
      total_recipients: 0,
      total_sent: 0,
      total_received: 0,
      total_read: 0,
      total_failed: 0,
      total_replied: 0,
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
    if (!sendableHeader(template.header_type)) {
      throw new BadRequest(`La plantilla ${template.name} tiene encabezado ${template.header_type}: las campañas solo envían texto o imagen en el encabezado`);
    }
    this.ensureHeaderMedia(template, current);
    const byRequest = await this.mongo.campaignVariables
      .find({ _id: { $in: template.variable_ids ?? [] }, origin_type: 'request' }, { projection: { name: 1 } })
      .toArray();
    if (byRequest.length) {
      throw new BadRequest(
        `La plantilla ${template.name} usa variables que envía otro sistema (${byRequest.map((v) => v.name).join(', ')}): no sirve para campañas`,
      );
    }
    if (!this.meta.configured) throw new BadRequest('La integración con WhatsApp no está configurada');
    const categories = await this.mongo.campaignCategories.find({ _id: { $in: current.category_ids }, delete_at: null }).toArray();
    const members = await this.audience.resolve(categories);
    if (members.length === 0) throw new BadRequest('Los servicios de las categorías no tienen teléfonos');
    // Última factura, transacción, instalación, ticket y tarea de cada servicio, solo lo que use la plantilla.
    const variables = await this.templates.variablesOf(template);
    await Promise.all([this.payments.attach(members, variables), this.processes.attach(members, variables)]);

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
            error_code: null,
            error_reason: null,
            sent_at: null,
            delivered_at: null,
            read_at: null,
            replied_at: null,
            reply: null,
            reply_message_id: null,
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

  /**
   * Métricas exactas por destinatario (cada uno cuenta en un solo grupo, el más avanzado):
   * - not_delivered: no le llegó (failed), con el motivo en failure_reasons.
   * - unconfirmed: Meta lo aceptó pero WhatsApp aún no confirma la entrega (celular apagado, sin datos…).
   * - delivered: le llegó y no lo ha abierto.
   * - read: lo abrió y no respondió (solo si el cliente tiene activas las confirmaciones de lectura).
   * - replied: respondió (texto, botón, imagen, reacción…).
   */
  async stats(id: string) {
    const campaign = await this.get(id);
    const [rows, reasons] = await Promise.all([
      this.mongo.campaignRecipients
        .aggregate<{ _id: string; total: number }>([{ $match: { campaign_id: campaign._id } }, { $group: { _id: '$status', total: { $sum: 1 } } }])
        .toArray(),
      this.mongo.campaignRecipients
        .aggregate<{ _id: { code: number | null; reason: string | null }; total: number }>([
          { $match: { campaign_id: campaign._id, status: 'failed' } },
          { $group: { _id: { code: { $ifNull: ['$error_code', null] }, reason: { $ifNull: ['$error_reason', '$error'] } }, total: { $sum: 1 } } },
          { $sort: { total: -1 } },
        ])
        .toArray(),
    ]);
    const stats: Record<string, number> = { pending: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, skipped: 0 };
    for (const row of rows) stats[row._id] = row.total;
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    const reached = stats.delivered + stats.read + stats.replied;
    const percent = (value: number, of: number) => (of > 0 ? Math.round((value / of) * 1000) / 10 : 0);
    return {
      ...stats,
      total,
      summary: {
        not_delivered: stats.failed,
        unconfirmed: stats.sent,
        delivered: stats.delivered,
        read: stats.read,
        replied: stats.replied,
        pending: stats.pending,
        skipped: stats.skipped,
      },
      /** Porcentajes sobre los enviados (entregados sobre enviados; lectura y respuesta sobre entregados). */
      rates: {
        delivered: percent(reached, reached + stats.sent + stats.failed),
        read: percent(stats.read + stats.replied, reached),
        replied: percent(stats.replied, reached),
      },
      failure_reasons: reasons.map((row) => ({ code: row._id.code, reason: row._id.reason ?? 'Sin detalle', total: row.total })),
    };
  }

  // ─── Imagen del encabezado y vista previa ─────────────────────────────────

  /** Imagen propia de la campaña (si no tiene, se usa la de la plantilla). Se puede cambiar mientras sea editable. */
  async saveHeaderImage(id: string, file: Express.Multer.File | undefined, actorId: number) {
    const current = await this.get(id);
    if (!EDITABLE.includes(current.status)) throw new Conflict(`No se puede cambiar la imagen de una campaña ${current.status}`);
    const template = await this.requireTemplate(current.template_id);
    if (template.header_type !== 'IMAGE') throw new BadRequest(`La plantilla ${template.name} no tiene encabezado de imagen`);
    const stored = await this.storage.saveImage(`campaigns/${current._id.toHexString()}`, file);
    await this.mongo.campaigns.updateOne(
      { _id: current._id },
      { $set: { header_image: stored, header_media: [], update_at: new Date(), update_by: actorId } },
    );
    await this.storage.remove(current.header_image);
    return this.notify(current._id);
  }

  async removeHeaderImage(id: string, actorId: number) {
    const current = await this.get(id);
    if (!EDITABLE.includes(current.status)) throw new Conflict(`No se puede cambiar la imagen de una campaña ${current.status}`);
    if (!current.header_image) throw new NotFound('La campaña no tiene imagen propia');
    await this.mongo.campaigns.updateOne({ _id: current._id }, { $set: { header_image: null, header_media: [], update_at: new Date(), update_by: actorId } });
    await this.storage.remove(current.header_image);
    return this.notify(current._id);
  }

  /** La imagen que se va a enviar: la de la campaña o, si no tiene, la de la plantilla. */
  async headerImage(id: string) {
    const current = await this.get(id);
    const template = await this.requireTemplate(current.template_id);
    return this.storage.stream(current.header_image ?? template.header_image);
  }

  /**
   * Cómo le llegará el mensaje a un destinatario: el indicado (recipient_id o phone) o, si no, el primero de la
   * campaña; en borrador, el primer servicio de las categorías. Las variables se llenan con sus datos reales.
   */
  async preview(id: string, recipientKey?: string): Promise<TemplatePreview & { recipient: { phone: string; name: string | null; service_id: number | null } | null }> {
    const campaign = await this.get(id);
    const template = await this.requireTemplate(campaign.template_id);
    const variables = await this.templates.variablesOf(template);
    let recipient: Pick<CampaignRecipientDoc, 'phone' | 'name' | 'service_id' | 'data'> | null = null;
    if (recipientKey?.trim()) {
      const key = recipientKey.trim();
      const byId = /^[a-f0-9]{24}$/i.test(key) ? { _id: toObjectId(key) } : { phone: key.replace(/\D/g, '') };
      recipient = await this.mongo.campaignRecipients.findOne({ campaign_id: campaign._id, ...byId });
      if (!recipient) throw new NotFound('El destinatario no está en la campaña');
    } else {
      recipient = await this.mongo.campaignRecipients.findOne({ campaign_id: campaign._id }, { sort: { _id: 1 } });
      if (!recipient) {
        const categories = await this.mongo.campaignCategories.find({ _id: { $in: campaign.category_ids }, delete_at: null }).toArray();
        recipient = await this.audience.sample(categories).catch(() => null);
        if (recipient) await Promise.all([this.payments.attach([recipient], variables), this.processes.attach([recipient], variables)]);
      }
    }
    const params = resolveParameters(variables, recipient ?? { data: {} }, null, template);
    const image = this.previewImage(campaign, template);
    return {
      ...renderPreview(template, params, image),
      recipient: recipient ? { phone: recipient.phone, name: recipient.name, service_id: recipient.service_id } : null,
    };
  }

  private previewImage(campaign: CampaignDoc, template: CampaignTemplateDoc): { url: string | null; source: 'link' | 'campaign' | 'template' | null } {
    if (campaign.header_media_url) return { url: campaign.header_media_url, source: 'link' };
    if (campaign.header_image) return { url: campaignImagePath(campaign._id.toHexString()), source: 'campaign' };
    if (template.header_image) return { url: templateImagePath(template._id.toHexString()), source: 'template' };
    return { url: null, source: null };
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
    const product = await this.products.byId(campaign.product_id);
    const from = product?.phone_number_id ?? (this.config.meta.number_id || null);
    // Una sola vez por lote: el link o el media_id de la imagen (si falla, el lote se reintenta en el siguiente ciclo).
    const headerMedia = await this.headerMediaFor(campaign, template, from);
    let sent = 0;
    for (const recipient of pending) {
      const current = await this.mongo.campaigns.findOne({ _id: campaign._id }, { projection: { status: 1 } });
      if (current?.status !== 'running') break;
      if (await this.sendOne(campaign, template, variables, recipient, headerMedia, product ?? null, from)) sent++;
    }
    await this.notify(campaign._id).catch(() => undefined);
    return sent;
  }

  private async sendOne(
    campaign: CampaignDoc,
    template: CampaignTemplateDoc,
    variables: CampaignVariableDoc[],
    recipient: CampaignRecipientDoc,
    headerMedia: TemplateParameters['header_media'],
    product: ProductDoc | null,
    from: string | null,
  ): Promise<boolean> {
    const params = resolveParameters(variables, recipient, headerMedia, template);
    const parameters = [...(params.header ?? []), ...(params.body ?? [])];
    let wamid: string;
    let sentPayload: Record<string, unknown> | null = null;
    try {
      sentPayload = templatePayload(template, params);
      wamid = await this.meta.send({ to: recipient.phone, ...sentPayload }, from);
    } catch (error) {
      const now = new Date();
      const code = errorCodeOf(error);
      const message = String(error?.message ?? error).slice(0, 500);
      await this.mongo.campaignRecipients.updateOne(
        { _id: recipient._id },
        {
          $set: {
            status: 'failed',
            parameters,
            error: message,
            error_code: code,
            error_reason: deliveryReason({ code, title: message, details: null }),
            failed_at: now,
            update_at: now,
          },
        },
      );
      await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $inc: { total_failed: 1 } });
      return false;
    }
    const now = new Date();
    await this.mongo.campaignRecipients.updateOne(
      { _id: recipient._id },
      { $set: { status: 'sent', message_id: wamid, parameters, sent_at: now, error: null, update_at: now } },
    );
    await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $inc: { total_sent: 1 } });
    await this.replayBufferedStatuses(wamid);
    if (product) await this.copyToConversation(campaign, template, params, recipient, wamid, product, sentPayload);
    return true;
  }

  /**
   * Envía una plantilla aprobada a un solo número con los valores que llegan (no pasa por grupos ni variables).
   * Los huecos vacíos van como "-" porque Meta rechaza parámetros vacíos. Queda en el chat del cliente; si nunca ha
   * escrito, se crea.
   */
  async sendDirect(
    body: SendTemplateDto,
    actorId: number,
    /** Envío automático: datos para las variables (como los de una campaña) y tokens de los botones de formulario. */
    context?: { data: Record<string, unknown>; flow_tokens?: Record<number, string> },
  ): Promise<{ message_id: string; to: string; template: string; product_id: ObjectId | null }> {
    const id = maybeObjectId(body.template);
    const filter: Filter<CampaignTemplateDoc> = id
      ? { _id: id, delete_at: null }
      : { name: body.template.trim(), delete_at: null, ...(body.language ? { language: body.language } : {}) };
    const template = await this.mongo.campaignTemplates.findOne(filter, { sort: { status: 1 } });
    if (!template) throw new NotFound(`La plantilla ${body.template} no existe`);
    if (template.status !== 'APPROVED') throw new BadRequest(`La plantilla ${template.name} no está aprobada por Meta (${template.status})`);
    const headerType = String(template.header_type ?? 'NONE').toUpperCase();
    const image = context && headerType === 'IMAGE' ? template.header_image : null;
    if (['IMAGE', 'VIDEO'].includes(headerType) && !image) {
      throw new BadRequest('El envío directo no admite plantillas con imagen o video en el encabezado');
    }
    // Plantillas con documento en el encabezado: el archivo llega en el cuerpo (base64) y se sube a Meta.
    let document: { buffer: Buffer; filename: string } | null = null;
    if (headerType === 'DOCUMENT') {
      if (!body.document) throw new BadRequest(`La plantilla ${template.name} lleva un documento en el encabezado: falta document`);
      const buffer = Buffer.from(body.document.content_base64, 'base64');
      if (buffer.length === 0) throw new BadRequest('El documento llegó vacío');
      if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequest('El documento debe ser un PDF');
      document = { buffer, filename: body.document.filename.trim() };
    }
    const to = toWaId(body.phone, this.config.chat.country_code);
    if (!to) throw new BadRequest('El teléfono no es válido');

    const fill = (values: string[] | undefined, count: number, where: string): string[] => {
      const given = values ?? [];
      if (given.length < count) throw new BadRequest(`La plantilla ${template.name} pide ${count} valores en ${where} y llegaron ${given.length}`);
      return given.slice(0, count).map((value) => (String(value ?? '').trim() ? String(value).trim() : '-'));
    };
    // Con `values` y variables en la plantilla, cada {{n}} toma el valor de su variable (por su origin_field): así en la
    // plantilla se elige qué dato va en cada hueco. Sin ellas, los valores van en orden (header, body, buttons).
    const variables = body.values || context ? await this.templates.variablesOf(template) : [];
    const byName = variables.length > 0;
    const params: TemplateParameters = byName
      ? resolveParameters(variables, { data: { ...receiptData(body.values), ...context?.data, request: body.values } } as any, null, template)
      : {
          header: String(template.header_type ?? 'NONE').toUpperCase() === 'TEXT' ? fill(body.header, countParameters(template.header_text), 'el encabezado') : [],
          body: fill(body.body, countParameters(template.body_text), 'el cuerpo'),
          buttons: {},
        };
    if (byName) {
      params.header = (params.header ?? []).map((value) => (String(value ?? '').trim() ? String(value).trim() : '-'));
      params.body = (params.body ?? []).map((value) => (String(value ?? '').trim() ? String(value).trim() : '-'));
    }
    (template.buttons ?? []).forEach((button, index) => {
      if (byName && params.buttons![index]) return;
      if (String(button.type).toUpperCase() !== 'URL' || countParameters(button.url) === 0) return;
      const value = String(body.buttons?.[String(index)] ?? '').trim();
      if (!value) throw new BadRequest(`Falta el valor del botón ${index} (${button.text}) de la plantilla ${template.name}`);
      params.buttons![index] = value;
    });

    if (context?.flow_tokens) params.flow_tokens = context.flow_tokens;

    const product = body.product_id ? await this.products.byId(toObjectId(body.product_id, 'product_id')) : await this.products.defaultProduct();
    if (body.product_id && !product) throw new NotFound(`Producto ${body.product_id} no existe`);
    const from = product?.phone_number_id ?? (this.config.meta.number_id || null);
    let wamid: string;
    let directPayload: Record<string, unknown> | null = null;
    try {
      if (document) {
        const mediaId = await this.meta.uploadMedia({ buffer: document.buffer, mimetype: 'application/pdf', originalname: document.filename }, from);
        params.header_media = { id: mediaId, filename: document.filename };
      }
      if (image) {
        const buffer = await this.storage.read(image);
        params.header_media = { id: await this.meta.uploadMedia({ buffer, mimetype: image.mime_type, originalname: image.name || 'imagen' }, from) };
      }
      directPayload = templatePayload(template, params);
      wamid = await this.meta.send({ to, ...directPayload }, from);
    } catch (error) {
      this.log.warn(`Plantilla ${template.name} (${template.language}) a ${to} rechazada: ${error?.message ?? error}`);
      // Con el nombre e idioma que se enviaron: el 132001 de Meta es que no tiene esa plantilla con ese nombre e idioma.
      throw new BadGateway(`WhatsApp no envió la plantilla ${template.name} (${template.language}): ${String(error?.message ?? error).slice(0, 300)}`);
    }
    this.log.log(`Plantilla ${template.name} enviada a ${to} por el usuario ${actorId}`);
    if (product?._id) {
      try {
        await this.conversations.recordTemplate(to, product, {
          message_id: wamid,
          content: renderTemplateText(template, params),
          type: 'template',
          is_read: false,
          status: 'sent',
          timestamp: Date.now(),
          sender: { id: String(actorId), name: `Plantilla: ${template.name}`, is_client: false },
          payload: directPayload,
          template: { id: template._id.toHexString(), name: template.name, language: template.language, preview: renderPreview(template, params) },
        });
      } catch (error) {
        this.log.warn(`No se guardó la plantilla en el chat ${to}: ${error.message}`);
      }
    }
    return { message_id: wamid, to, template: template.name, product_id: product?._id ?? null };
  }

  /**
   * Imagen del encabezado para el envío. WhatsApp acepta un `link` público HTTPS o el `id` de un archivo subido
   * a Meta. Un link escrito en la campaña se usa tal cual; la imagen guardada aquí se sube a Meta una vez por
   * número y se reutiliza su media_id hasta que esté por vencer (30 días).
   */
  private async headerMediaFor(campaign: CampaignDoc, template: CampaignTemplateDoc, from: string | null): Promise<TemplateParameters['header_media']> {
    if (template.header_type !== 'IMAGE') return null;
    if (campaign.header_media_url) return { link: campaign.header_media_url };
    const image: StoredFile | null | undefined = campaign.header_image ?? template.header_image;
    if (!image) throw new BadRequest(`La campaña ${campaign.name} no tiene imagen para el encabezado`);
    const number = from ?? '';
    const fresh = await this.mongo.campaigns.findOne({ _id: campaign._id }, { projection: { header_media: 1 } });
    const cached = (fresh?.header_media ?? []).find(
      (item) => item.phone_number_id === number && item.file === image.file && Date.now() - new Date(item.uploaded_at).getTime() < MEDIA_ID_TTL_MS,
    );
    if (cached) return { id: cached.media_id };
    const buffer = await this.storage.read(image);
    const mediaId = await this.meta.uploadMedia({ buffer, mimetype: image.mime_type, originalname: image.name || image.file.split('/').pop()! }, from);
    const entry: UploadedMedia = { phone_number_id: number, media_id: mediaId, file: image.file, uploaded_at: new Date() };
    await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $pull: { header_media: { phone_number_id: number } } });
    await this.mongo.campaigns.updateOne({ _id: campaign._id }, { $push: { header_media: entry } });
    return { id: mediaId };
  }

  /** La plantilla queda en la conversación del cliente (se crea si nunca ha escrito) para que el asesor la vea. */
  private async copyToConversation(
    campaign: CampaignDoc,
    template: CampaignTemplateDoc,
    params: TemplateParameters,
    recipient: CampaignRecipientDoc,
    wamid: string,
    product: ProductDoc,
    payload: Record<string, unknown> | null = null,
  ): Promise<void> {
    try {
      await this.conversations.recordTemplate(
        recipient.phone,
        product,
        {
          message_id: wamid,
          content: renderTemplateText(template, params),
          type: 'template',
          is_read: false,
          status: 'sent',
          timestamp: Date.now(),
          sender: { id: 'campaign', name: `Campaña: ${campaign.name}`, is_client: false },
          campaign_id: campaign._id,
          payload,
          template: {
            id: template._id.toHexString(),
            name: template.name,
            language: template.language,
            preview: renderPreview(template, params, this.previewImage(campaign, template)),
          },
        },
        recipient.name,
      );
    } catch (error) {
      this.log.warn(`No se guardó la campaña en el chat ${recipient.phone}: ${error.message}`);
    }
  }

  /**
   * Estado de entrega desde el webhook. Cada destinatario queda en su estado más avanzado y cuenta una sola vez
   * por estado aunque Meta repita o desordene los eventos. Si el wamid aún no está guardado (el webhook le ganó
   * a la escritura del envío), el evento queda en espera y se aplica al guardar el envío.
   */
  async applyStatus(
    messageId: string,
    status: 'sent' | 'delivered' | 'read' | 'failed',
    error: DeliveryError | null = null,
    at: Date | null = null,
  ): Promise<boolean> {
    const applied = await this.applyKnownStatus(messageId, status, error, at);
    if (applied !== null) return applied;
    if (status !== 'sent') {
      await this.mongo.campaignStatusBuffer.insertOne({ message_id: messageId, status, error, timestamp: at, create_at: new Date() }).catch(() => undefined);
    }
    return false;
  }

  /** null: el wamid no es de ninguna campaña (todavía). */
  private async applyKnownStatus(messageId: string, status: string, error: DeliveryError | null, at: Date | null): Promise<boolean | null> {
    const when = at ?? new Date();
    const now = new Date();
    const recipient = await this.mongo.campaignRecipients.findOne({ message_id: messageId }, { projection: { _id: 1, campaign_id: 1, status: 1 } });
    if (!recipient) return null;
    const inc: Record<string, number> = {};
    let before: CampaignRecipientDoc | null = null;
    if (status === 'delivered') {
      before = await this.mongo.campaignRecipients.findOneAndUpdate(
        { _id: recipient._id, status: 'sent' },
        { $set: { status: 'delivered', delivered_at: when, update_at: now } },
      );
      if (before) inc.total_received = 1;
      // Llegó tarde, después de leído o respondido: solo se completa la hora de entrega.
      else await this.mongo.campaignRecipients.updateOne({ _id: recipient._id, delivered_at: null, status: { $in: ['read', 'replied'] } }, { $set: { delivered_at: when } });
    } else if (status === 'read') {
      before = await this.mongo.campaignRecipients.findOneAndUpdate(
        { _id: recipient._id, status: { $in: ['sent', 'delivered'] } },
        [{ $set: { status: 'read', read_at: when, delivered_at: { $ifNull: ['$delivered_at', when] }, update_at: now } }],
      );
      if (before) {
        inc.total_read = 1;
        if (before.status === 'sent') inc.total_received = 1;
      } else {
        await this.mongo.campaignRecipients.updateOne({ _id: recipient._id, read_at: null, status: 'replied' }, { $set: { read_at: when } });
      }
    } else if (status === 'failed') {
      // Solo antes de confirmarse la entrega: un mensaje entregado no "deja de llegar".
      before = await this.mongo.campaignRecipients.findOneAndUpdate(
        { _id: recipient._id, status: { $in: ['pending', 'sent'] } },
        {
          $set: {
            status: 'failed',
            error: [error?.code, error?.title, error?.details].filter(Boolean).join(' - ') || 'Meta reportó la entrega como fallida',
            error_code: error?.code ?? null,
            error_reason: deliveryReason(error),
            failed_at: when,
            update_at: now,
          },
        },
      );
      if (before) inc.total_failed = 1;
    }
    if (!before) return false;
    await this.mongo.campaigns.updateOne({ _id: before.campaign_id }, { $inc: inc });
    return true;
  }

  /** Aplica, en orden, los estados que llegaron antes de guardar el envío. */
  private async replayBufferedStatuses(messageId: string): Promise<void> {
    const pending = await this.mongo.campaignStatusBuffer.find({ message_id: messageId }).sort({ create_at: 1 }).toArray();
    if (pending.length === 0) return;
    const order = ['delivered', 'read', 'failed'];
    pending.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
    for (const event of pending) {
      await this.applyKnownStatus(messageId, event.status, event.error, event.timestamp).catch(() => undefined);
    }
    await this.mongo.campaignStatusBuffer.deleteMany({ message_id: messageId });
  }

  /**
   * Respuesta del cliente a una campaña: si cita la plantilla (o reacciona a ella) se asocia a ese envío; si no, al
   * último envío a ese número desde el mismo producto dentro de CAMPAIGN_REPLY_WINDOW_HOURS. Responder implica
   * haberlo recibido y leído (aunque el cliente tenga desactivadas las confirmaciones de lectura).
   */
  async applyInbound(inbound: InboundForCampaign): Promise<boolean> {
    let recipient: CampaignRecipientDoc | null = null;
    if (inbound.context_id) {
      recipient = await this.mongo.campaignRecipients.findOne({ message_id: inbound.context_id });
    }
    if (!recipient) {
      const since = new Date(inbound.timestamp.getTime() - this.config.campaigns.reply_window_hours * 3600 * 1000);
      const candidates = await this.mongo.campaignRecipients
        // WhatsApp manda la hora en segundos: un minuto de margen para respuestas casi inmediatas.
        .find({ phone: inbound.wa_id, status: { $in: ['sent', 'delivered', 'read'] }, sent_at: { $gte: since, $lte: new Date(inbound.timestamp.getTime() + 60_000) } })
        .sort({ sent_at: -1 })
        .limit(5)
        .toArray();
      for (const candidate of candidates) {
        const campaign = await this.mongo.campaigns.findOne({ _id: candidate.campaign_id }, { projection: { product_id: 1 } });
        const product = await this.products.byId(campaign?.product_id ?? null);
        if (product && product._id.equals(inbound.product_id)) {
          recipient = candidate;
          break;
        }
      }
    }
    if (!recipient) return false;
    const when = inbound.timestamp;
    const before = await this.mongo.campaignRecipients.findOneAndUpdate(
      { _id: recipient._id, status: { $in: ['sent', 'delivered', 'read'] } },
      [
        {
          $set: {
            status: 'replied',
            replied_at: when,
            reply: inbound.content.slice(0, 1000),
            reply_message_id: inbound.message_id,
            delivered_at: { $ifNull: ['$delivered_at', when] },
            read_at: { $ifNull: ['$read_at', when] },
            update_at: new Date(),
          },
        },
      ],
    );
    if (!before) return false;
    const inc: Record<string, number> = { total_replied: 1 };
    if (before.status === 'sent') {
      inc.total_received = 1;
      inc.total_read = 1;
    } else if (before.status === 'delivered') {
      inc.total_read = 1;
    }
    await this.mongo.campaigns.updateOne({ _id: before.campaign_id }, { $inc: inc });
    this.notify(before.campaign_id).catch(() => undefined);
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

  private ensureHeaderMedia(template: CampaignTemplateDoc, campaign: Pick<CampaignDoc, 'header_media_url' | 'header_image'>): void {
    if (template.header_type === 'IMAGE' && !campaign.header_media_url?.trim() && !campaign.header_image && !template.header_image) {
      throw new BadRequest(`La plantilla ${template.name} tiene encabezado de imagen: sube la imagen en la campaña o en la plantilla`);
    }
  }

}
