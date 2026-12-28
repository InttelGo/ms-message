import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Filter, ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { ApiException, BadRequest, Conflict, NotFound } from '../common/exceptions';
import { maybeObjectId, toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, dayRange, SearchFilter } from '../common/search';
import type { FormField, FormTargetType, ProductDoc, WhatsappFormDoc, WhatsappFormResponseDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { ConversationsService } from '../conversations/conversations.service';
import { ClientClient } from '../integrations/client.client';
import { InstallationClient } from '../integrations/installation.client';
import { MetaClient } from '../integrations/meta.client';
import { ProcessClient } from '../integrations/process.client';
import { ServiceClient } from '../integrations/service.client';
import { UserClient } from '../integrations/user.client';
import { ProductsService } from '../products/products.service';
import { AnswerRating, answerRating, averageOverFive, formAverage, formMetrics, MetricsResponse } from './form-metrics';
import { CreateFormDto, FormMetricsQuery, LinkResponseDto, SendFormDto, UpdateFormDto } from './forms.dto';
import { benefitLabel, buildFlowJson, cleanDocument, DOCUMENT_KEY, FLOW_SCREEN, normalizeOptions, readableAnswers, validateForm } from './flow-json';
import { formIdOfToken, newFlowToken } from './flow-token';

const FORM_COLUMNS = {
  ...AUDIT_COLUMNS,
  name: { type: 'string' as const },
  status: { type: 'string' as const },
  target_type: { type: 'string' as const },
  meta_flow_id: { type: 'string' as const },
};
const FORM_PAGE = { sortable: ['id', 'name', 'status', 'target_type', 'create_at', 'update_at'], default_sort: 'create_at', default_order: 'desc' as const };

const RESPONSE_COLUMNS = {
  ...AUDIT_COLUMNS,
  form_id: { type: 'object_id' as const },
  phone: { type: 'string' as const },
  status: { type: 'string' as const },
  target_type: { type: 'string' as const },
  target_id: { type: 'number' as const },
  document: { type: 'string' as const },
  sent_at: { type: 'date' as const },
  answered_at: { type: 'date' as const },
};
const RESPONSE_PAGE = { sortable: ['id', 'status', 'create_at', 'answered_at', 'sent_at'], default_sort: 'create_at', default_order: 'desc' as const };

/** Estados de Meta en los que el formulario todavía se edita (el JSON solo se cambia en borrador). */
const EDITABLE = ['LOCAL', 'DRAFT'];

/** Días hacia atrás en que una respuesta sin envío se asocia al proceso que el técnico finalizó. */
const FINISHED_DAYS = 30;

export const TARGET_LABELS: Record<FormTargetType, string> = {
  none: 'Sin asociar',
  installation: 'Instalación',
  ticket: 'Ticket',
  work: 'Tarea',
  service: 'Servicio',
  client: 'Cliente',
};

interface Resolution {
  status: WhatsappFormResponseDoc['status'];
  target_id: number | null;
  target_label: string | null;
  match: WhatsappFormResponseDoc['match'];
  note: string | null;
}

export interface FlowReply {
  product: ProductDoc;
  wa_id: string;
  message_id: string;
  response_json: string | null;
}

/**
 * Formularios de WhatsApp (WhatsApp Flows): se arman aquí, se crean y publican en Meta, se envían a un cliente y su
 * respuesta llega por el webhook. La respuesta se asocia a una instalación, ticket, tarea, servicio o cliente: el del
 * envío o, si no se dijo, el último que el técnico finalizó para esa cédula o ese teléfono (instalación, ticket y tarea)
 * y el que se encuentra por la cédula (cliente) o por el teléfono (servicio).
 */
@Injectable()
export class FormsService {
  private readonly log = new Logger(FormsService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly meta: MetaClient,
    private readonly users: UserClient,
    private readonly products: ProductsService,
    private readonly conversations: ConversationsService,
    private readonly installations: InstallationClient,
    private readonly clients: ClientClient,
    private readonly services: ServiceClient,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig,
    @Optional() private readonly processes?: ProcessClient,
  ) {}

  /** WABA de los formularios: la misma de las plantillas. */
  private async wabaId(): Promise<string | null> {
    const configured = this.config?.meta.templates_waba_id?.trim();
    if (configured) return configured;
    return (await this.products.defaultProduct())?.waba_id ?? null;
  }

  // ─── Formularios ──────────────────────────────────────────────────────────

  /** Cada formulario con cuántos se han enviado, cuántos clientes han respondido y su promedio general. */
  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<WhatsappFormDoc & { sent_count: number; answered_count: number; average: number | null; average_max: number | null }>> {
    const filter = { $and: [{ delete_at: null }, buildFilter(filters, FORM_COLUMNS)] } as Filter<WhatsappFormDoc>;
    const page = await paginate(this.mongo.whatsappForms, filter, query, FORM_PAGE);
    const [counts, averages] = await Promise.all([this.countsOf(page.items.map((form) => form._id)), this.averagesOf(page.items)]);
    const items = page.items.map((form) => {
      const id = form._id.toHexString();
      return { ...form, ...(counts.get(id) ?? { sent_count: 0, answered_count: 0 }), ...averages.get(id)! };
    });
    return { ...page, items: await this.users.attach(items) };
  }

  /** Enviados (los de campañas no quedan registrados) y respondidos, también los que respondieron sin envío registrado. */
  private async countsOf(ids: ObjectId[]): Promise<Map<string, { sent_count: number; answered_count: number }>> {
    if (!ids.length) return new Map();
    // En Mongo null < cualquier fecha, y un campo que falta también es menor.
    const has = (field: string) => ({ $sum: { $cond: [{ $gt: [`$${field}`, null] }, 1, 0] } });
    const rows = await this.mongo.whatsappFormResponses
      .aggregate<{ _id: ObjectId; sent_count: number; answered_count: number }>([
        { $match: { form_id: { $in: ids }, delete_at: null } },
        { $group: { _id: '$form_id', sent_count: has('sent_at'), answered_count: has('answered_at') } },
      ])
      .toArray();
    return new Map(rows.map(({ _id, ...counts }) => [_id.toHexString(), counts]));
  }

  /** Promedio general de cada formulario; solo se leen las respuestas de los que tienen preguntas de calificación. */
  private async averagesOf(forms: WhatsappFormDoc[]): Promise<Map<string, { average: number | null; average_max: number | null }>> {
    const rated = forms.filter((form) => formAverage(form, []).scale).map((form) => form._id);
    const answers = new Map<string, Pick<WhatsappFormResponseDoc, 'answers'>[]>(forms.map((form) => [form._id.toHexString(), []]));
    if (rated.length) {
      const rows = this.mongo.whatsappFormResponses
        .find({ form_id: { $in: rated }, delete_at: null, answered_at: { $ne: null } })
        .project<Pick<WhatsappFormResponseDoc, 'form_id' | 'answers'>>({ form_id: 1, answers: 1 });
      for await (const row of rows) answers.get(row.form_id!.toHexString())?.push(row);
    }
    return new Map(
      forms.map((form) => {
        const { average, scale } = formAverage(form, answers.get(form._id.toHexString())!);
        return [form._id.toHexString(), { average, average_max: scale?.max ?? null }];
      }),
    );
  }

  /** Para escoger en plantillas y envíos: los que ya están en Meta (publicados o en borrador para probar). */
  async select(): Promise<{ items: { value: string; label: string; status: string; target_type: FormTargetType; require_document: boolean; meta_flow_id: string | null; description: string | null; send_text: string | null; send_button: string | null }[] }> {
    const rows = await this.mongo.whatsappForms
      .find({ delete_at: null, meta_flow_id: { $ne: null }, status: { $in: ['DRAFT', 'PUBLISHED'] } })
      .sort({ name: 1 })
      .toArray();
    return {
      items: rows.map((row) => ({
        value: row._id.toHexString(),
        label: row.name,
        status: row.status,
        target_type: row.target_type,
        require_document: row.require_document,
        meta_flow_id: row.meta_flow_id,
        description: row.description,
        send_text: row.send_text ?? null,
        send_button: row.send_button ?? null,
      })),
    };
  }

  async get(id: string | ObjectId) {
    const form = await this.mongo.whatsappForms.findOne({ _id: toObjectId(id), delete_at: null });
    if (!form) throw new NotFound('El formulario no existe');
    const [withUsers] = await this.users.attach([form]);
    return { ...withUsers, flow_json: buildFlowJson(form), errors: validateForm(form) };
  }

  async create(body: CreateFormDto, actorId: number) {
    await this.uniqueName(body.name);
    const doc = {
      name: body.name.trim(),
      description: body.description?.trim() || null,
      categories: [...new Set(body.categories)],
      target_type: body.target_type,
      require_document: Boolean(body.require_document),
      title: body.title.trim(),
      intro_text: body.intro_text?.trim() || null,
      submit_label: body.submit_label.trim(),
      benefit_type: body.benefit_type ?? 'none',
      benefit_text: body.benefit_text?.trim() || null,
      closing_text: body.closing_text?.trim() || null,
      send_text: body.send_text?.trim() || null,
      send_button: body.send_button?.trim() || null,
      fields: body.fields.map(cleanField),
      meta_flow_id: null,
      status: 'LOCAL',
      validation_errors: [],
      preview_url: null,
      published_at: null,
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    };
    const errors = validateForm(doc);
    if (errors.length) throw new BadRequest(errors.join('. '));
    const { insertedId } = await this.mongo.whatsappForms.insertOne(doc as unknown as WhatsappFormDoc);
    return this.get(insertedId);
  }

  /**
   * Publicado en Meta solo se cambian nombre, descripción, mensajes y a qué se asocia (el formulario ya no se edita: se crea
   * otro). En borrador se guarda aquí y se vuelve a subir con "Enviar a Meta".
   */
  async update(id: string, body: UpdateFormDto, actorId: number) {
    const current = await this.raw(id);
    const locked = !EDITABLE.includes(current.status);
    const content = ['categories', 'require_document', 'title', 'intro_text', 'submit_label', 'benefit_type', 'benefit_text', 'fields'] as const;
    if (locked && content.some((field) => body[field] !== undefined)) {
      throw new Conflict(`El formulario está ${current.status} en Meta: solo se cambian nombre, descripción, mensajes y asociación`);
    }
    const changes: Partial<WhatsappFormDoc> = {};
    if (body.name !== undefined && body.name.trim() !== current.name) {
      await this.uniqueName(body.name, current._id);
      changes.name = body.name.trim();
    }
    if (body.description !== undefined) changes.description = body.description?.trim() || null;
    if (body.target_type !== undefined) changes.target_type = body.target_type;
    if (body.categories !== undefined) changes.categories = [...new Set(body.categories)];
    if (body.require_document !== undefined) changes.require_document = Boolean(body.require_document);
    if (body.title !== undefined) changes.title = body.title.trim();
    if (body.intro_text !== undefined) changes.intro_text = body.intro_text?.trim() || null;
    if (body.submit_label !== undefined) changes.submit_label = body.submit_label.trim();
    if (body.benefit_type !== undefined) changes.benefit_type = body.benefit_type;
    if (body.benefit_text !== undefined) changes.benefit_text = body.benefit_text?.trim() || null;
    if (body.closing_text !== undefined) changes.closing_text = body.closing_text?.trim() || null;
    if (body.send_text !== undefined) changes.send_text = body.send_text?.trim() || null;
    if (body.send_button !== undefined) changes.send_button = body.send_button?.trim() || null;
    if (body.fields !== undefined) {
      changes.fields = body.fields.map(cleanField);
    }
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    const errors = validateForm({ ...current, ...changes });
    if (errors.length) throw new BadRequest(errors.join('. '));
    await this.mongo.whatsappForms.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  /** Lo borra aquí; en Meta borra el borrador o deja de usar el publicado. */
  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.raw(id);
    const used = await this.mongo.campaignTemplates.countDocuments({ delete_at: null, 'buttons.form_id': current._id.toHexString() });
    if (used > 0) throw new Conflict('Hay plantillas con un botón que abre este formulario');
    if (current.meta_flow_id) {
      if (current.status === 'DRAFT') await this.meta.deleteFlow(current.meta_flow_id);
      else if (current.status === 'PUBLISHED') await this.meta.deprecateFlow(current.meta_flow_id);
    }
    await this.mongo.whatsappForms.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Formulario ${current.name} eliminado` };
  }

  /** Crea el Flow en Meta (la primera vez) y le sube el JSON. Queda en borrador con los errores que encuentre Meta. */
  async submit(id: string, actorId: number) {
    const form = await this.raw(id);
    if (!EDITABLE.includes(form.status)) throw new Conflict(`El formulario ya está ${form.status} en Meta`);
    const errors = validateForm(form);
    if (errors.length) throw new BadRequest(errors.join('. '));
    let flowId = form.meta_flow_id;
    if (!flowId) {
      flowId = await this.meta.createFlow(form.name, form.categories, await this.wabaId());
      // Guardado ya: si falla la subida del JSON no se crea otro Flow al reintentar.
      await this.mongo.whatsappForms.updateOne({ _id: form._id }, { $set: { meta_flow_id: flowId, status: 'DRAFT', update_at: new Date(), update_by: actorId } });
    } else {
      await this.meta.updateFlowMetadata(flowId, form.name, form.categories);
    }
    const validation = await this.meta.uploadFlowJson(flowId, buildFlowJson(form));
    await this.mongo.whatsappForms.updateOne(
      { _id: form._id },
      { $set: { status: 'DRAFT', validation_errors: validation.map(metaError), update_at: new Date(), update_by: actorId } },
    );
    await this.refresh(id).catch((error) => this.log.warn(`Estado del formulario ${form.name}: ${error.message}`));
    return this.get(id);
  }

  /** Publica en Meta: desde ahí se puede enviar a cualquier cliente y ya no se edita. */
  async publish(id: string, actorId: number) {
    const form = await this.raw(id);
    if (!form.meta_flow_id || form.status !== 'DRAFT') throw new Conflict('Primero envía el formulario a Meta (queda en borrador)');
    // Pudo publicarse desde WhatsApp Manager: solo se trae el estado.
    const remote = await this.meta.flow(form.meta_flow_id).catch(() => null);
    if (String(remote?.status ?? '').toUpperCase() === 'PUBLISHED') {
      await this.mongo.whatsappForms.updateOne({ _id: form._id }, { $set: { published_at: new Date(), update_by: actorId } });
      return this.refresh(id);
    }
    if (form.validation_errors?.length) throw new BadRequest(`Meta encontró errores: ${form.validation_errors.join('. ')}`);
    await this.meta.publishFlow(form.meta_flow_id);
    await this.mongo.whatsappForms.updateOne(
      { _id: form._id },
      { $set: { status: 'PUBLISHED', published_at: new Date(), update_at: new Date(), update_by: actorId } },
    );
    await this.refresh(id).catch((error) => this.log.warn(`Estado del formulario ${form.name}: ${error.message}`));
    return this.get(id);
  }

  /** Deja de usarse en Meta: los mensajes ya enviados ya no abren el formulario. */
  async deprecate(id: string, actorId: number) {
    const form = await this.raw(id);
    if (!form.meta_flow_id || form.status !== 'PUBLISHED') throw new Conflict('Solo se da de baja un formulario publicado');
    await this.meta.deprecateFlow(form.meta_flow_id);
    await this.mongo.whatsappForms.updateOne({ _id: form._id }, { $set: { status: 'DEPRECATED', update_at: new Date(), update_by: actorId } });
    return this.get(id);
  }

  /**
   * Estado de todos los formularios que ya están en Meta. Uno que falle (p. ej. borrado allá) no detiene a los demás; si
   * fallan todos se devuelve el error de Meta.
   */
  async sync(): Promise<{ checked: number; changed: number; failed: { name: string; error: string }[] }> {
    const rows = await this.mongo.whatsappForms.find({ delete_at: null, meta_flow_id: { $ne: null } }).toArray();
    const failed: { name: string; error: string }[] = [];
    let changed = 0;
    for (const row of rows) {
      try {
        const fresh = await this.refresh(row._id.toHexString());
        if (fresh.status !== row.status) changed++;
      } catch (error) {
        failed.push({ name: row.name, error: String(error?.message ?? error) });
      }
    }
    if (rows.length > 0 && failed.length === rows.length) throw new ApiException(502, 'BAD_GATEWAY', `No se pudo consultar Meta: ${failed[0].error}`);
    return { checked: rows.length - failed.length, changed, failed };
  }

  /** Trae de Meta el estado, los errores de validación y el link de vista previa. */
  async refresh(id: string) {
    const form = await this.raw(id);
    if (!form.meta_flow_id) throw new Conflict('El formulario todavía no está en Meta');
    const remote = await this.meta.flow(form.meta_flow_id);
    await this.mongo.whatsappForms.updateOne(
      { _id: form._id },
      {
        $set: {
          status: String(remote?.status ?? form.status).toUpperCase(),
          validation_errors: (remote?.validation_errors ?? []).map(metaError),
          // Publicado desde WhatsApp Manager: Meta no dice cuándo, queda la fecha en que se supo.
          ...(String(remote?.status ?? '').toUpperCase() === 'PUBLISHED' && !form.published_at ? { published_at: new Date() } : {}),
          preview_url: remote?.preview?.preview_url ?? form.preview_url ?? null,
          update_at: new Date(),
        },
      },
    );
    return this.get(id);
  }

  // ─── Envíos ───────────────────────────────────────────────────────────────

  /**
   * Envía el formulario a un número como mensaje interactivo. WhatsApp solo lo deja dentro de las 24 h desde el
   * último mensaje del cliente; fuera de ellas se usa una plantilla con botón de formulario.
   */
  async send(id: string, body: SendFormDto, actorId: number) {
    const form = await this.raw(id);
    if (!form.meta_flow_id || !['DRAFT', 'PUBLISHED'].includes(form.status)) {
      throw new Conflict('El formulario tiene que estar en Meta (publicado, o en borrador para probar)');
    }
    const targetType = body.target_type ?? form.target_type;
    const target = body.target_id ? await this.describeTarget(targetType, body.target_id) : null;
    const product = body.product_id ? await this.products.byId(toObjectId(body.product_id, 'product_id')) : await this.products.defaultProduct();
    if (body.product_id && !product) throw new NotFound('El producto no existe');
    const from = product?.phone_number_id ?? (this.config?.meta.number_id || null);
    const phone = body.phone.replace(/\D/g, '');
    const token = newFlowToken(form._id.toHexString());
    const message = body.body_text?.trim() || form.send_text || form.description || `Por favor llena el formulario "${form.name}".`;
    // El beneficio va siempre, aunque el asesor escriba otro mensaje.
    const benefit = benefitLabel(form);
    const offer = benefit ? `\n\n🎁 *Al responder recibes ${benefit}*` : '';
    const text = `${message.slice(0, 1024 - offer.length)}${offer}`;
    const cta = (body.button_text?.trim() || form.send_button || 'Llenar formulario').slice(0, 20);
    let wamid: string;
    const flowPayload: Record<string, unknown> = {
      type: 'interactive',
      interactive: {
        type: 'flow',
        body: { text },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_token: token,
            flow_id: form.meta_flow_id,
            flow_cta: cta,
            flow_action: 'navigate',
            flow_action_payload: { screen: FLOW_SCREEN },
            // En borrador se envía en modo prueba (mode: draft).
            ...(form.status === 'DRAFT' ? { mode: 'draft' } : {}),
          },
        },
      },
    };
    try {
      wamid = await this.meta.send({ to: phone, ...flowPayload }, from);
    } catch (error) {
      const message = String(error?.message ?? error);
      if (/131047|24 hours|re-engagement/i.test(message)) {
        throw new ApiException(409, 'OUTSIDE_WINDOW', 'Pasaron más de 24 h desde el último mensaje del cliente: envía una plantilla con botón de formulario');
      }
      throw error;
    }
    const now = new Date();
    await this.mongo.whatsappFormResponses.insertOne({
      form_id: form._id,
      flow_token: token,
      phone,
      product_id: product?._id ?? null,
      target_type: targetType,
      target_id: target?.id ?? null,
      target_label: target?.label ?? null,
      document: null,
      status: 'SENT',
      match: target ? 'sent' : null,
      note: null,
      answers: null,
      message_id: wamid,
      response_message_id: null,
      sent_at: now,
      answered_at: null,
      create_at: now,
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as WhatsappFormResponseDoc);
    if (product) {
      await this.conversations
        .recordTemplate(phone, product, {
          message_id: wamid,
          content: `${text}${target ? `\n\n[${TARGET_LABELS[targetType]} ${target.id}]` : ''}`,
          type: 'text',
          is_read: true,
          status: 'sent',
          timestamp: now.getTime(),
          sender: { id: String(actorId), name: `Formulario: ${form.name}`, is_client: false },
          payload: flowPayload,
        })
        .catch((error) => this.log.warn(`Chat del formulario (${phone}): ${error.message}`));
    }
    return { message_id: wamid, flow_token: token };
  }

  /**
   * Deja registrado un formulario que salió en el botón de una plantilla, con su proceso: así la respuesta queda en ese
   * mismo proceso y no hay que buscarlo por cédula.
   */
  async registerSent(sent: { form_id: string; flow_token: string; phone: string; product_id: ObjectId | null; target_id: number; target_label: string | null; message_id: string }, targetType: FormTargetType, actorId: number, anyForm = false): Promise<void> {
    const form = await this.raw(sent.form_id);
    if (!anyForm && form.target_type !== targetType) return;
    const now = new Date();
    await this.mongo.whatsappFormResponses.insertOne({
      ...sent,
      form_id: form._id,
      target_type: targetType,
      document: null,
      status: 'SENT',
      match: 'sent',
      note: null,
      answers: null,
      response_message_id: null,
      sent_at: now,
      answered_at: null,
      create_at: now,
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    } as unknown as WhatsappFormResponseDoc);
  }

  // ─── Respuestas ───────────────────────────────────────────────────────────

  async responses(query: PageQuery, filters?: SearchFilter[]) {
    const filter = { $and: [{ delete_at: null }, buildFilter(filters, RESPONSE_COLUMNS)] } as Filter<WhatsappFormResponseDoc>;
    const page = await paginate(this.mongo.whatsappFormResponses, filter, query, RESPONSE_PAGE);
    return { ...page, items: await this.users.attach(await this.withForms(page.items)) };
  }

  /**
   * Reporte de un formulario. El rango aplica a la fecha de la respuesta; en `sent`, a la del envío: cuántos se enviaron
   * esos días y cuántos de esos ya respondieron (los que salen en una campaña no quedan registrados como enviados).
   */
  async metrics(id: string, query: FormMetricsQuery) {
    const form = await this.raw(id);
    const range: Record<string, Date> = {};
    if (query.from) range.$gte = dayRange(query.from).start;
    if (query.to) range.$lt = dayRange(query.to).end;
    if (range.$gte && range.$lt && range.$gte >= range.$lt) throw new BadRequest('La fecha inicial es posterior a la final');
    const inRange = Object.keys(range).length ? range : { $ne: null };
    const base = { form_id: form._id, delete_at: null };
    const [responses, sent, replied] = await Promise.all([
      this.mongo.whatsappFormResponses
        .find({ ...base, answered_at: inRange } as Filter<WhatsappFormResponseDoc>)
        .project<MetricsResponse>({ answers: 1, answered_at: 1, target_type: 1, target_id: 1, target_label: 1 })
        .toArray(),
      this.mongo.whatsappFormResponses.countDocuments({ ...base, sent_at: inRange } as Filter<WhatsappFormResponseDoc>),
      this.mongo.whatsappFormResponses.countDocuments({
        $and: [{ ...base, sent_at: inRange }, { answered_at: { $ne: null } }],
      } as Filter<WhatsappFormResponseDoc>),
    ]);
    return { form: { id: form._id.toHexString(), name: form.name }, sent: { total: sent, answered: replied }, ...formMetrics(form, responses) };
  }

  /**
   * Respuestas de una instalación, ticket, tarea, servicio o cliente. En instalaciones también las que llegaron con
   * su cédula sin poder asociarse (el cliente respondió antes de que existiera la instalación).
   */
  async ofTarget(targetType: FormTargetType, targetId: number) {
    const or: Filter<WhatsappFormResponseDoc>[] = [{ target_type: targetType, target_id: targetId }];
    if (targetType === 'installation') {
      const installation = await this.installations.findById(targetId).catch(() => null);
      const document = cleanDocument(installation?.identification);
      if (document) or.push({ document, status: { $in: ['UNLINKED', 'MISMATCH'] } });
    }
    const rows = await this.mongo.whatsappFormResponses
      .find({ delete_at: null, status: { $ne: 'SENT' }, $or: or })
      .sort({ answered_at: -1, create_at: -1 })
      .limit(100)
      .toArray();
    return { items: await this.withForms(rows) };
  }

  /**
   * Cómo calificó el cliente cada instalación, ticket o tarea. Solo respuestas asociadas (LINKED) con preguntas de
   * calificación; si respondió el mismo formulario más de una vez vale la última. Las que no tienen no salen.
   */
  async ratings(targetType: FormTargetType, targetIds: number[]) {
    const rows = await this.mongo.whatsappFormResponses
      .find({ target_type: targetType, target_id: { $in: targetIds }, status: 'LINKED', delete_at: null, answered_at: { $ne: null } })
      .project<Pick<WhatsappFormResponseDoc, '_id' | 'form_id' | 'target_id' | 'answers' | 'answered_at'>>({ form_id: 1, target_id: 1, answers: 1, answered_at: 1 })
      .sort({ answered_at: -1 })
      .toArray();
    const formIds = [...new Map(rows.filter((row) => row.form_id).map((row) => [row.form_id!.toHexString(), row.form_id!])).values()];
    // También los formularios eliminados: la calificación ya la dio el cliente.
    const forms = formIds.length ? await this.mongo.whatsappForms.find({ _id: { $in: formIds } }).toArray() : [];
    const byId = new Map(forms.map((form) => [form._id.toHexString(), form]));
    const seen = new Set<string>();
    const found = new Map<number, AnswerRating & { answered_at: Date | null }>();
    for (const row of rows) {
      const form = byId.get(row.form_id?.toHexString() ?? '');
      const key = `${row.target_id}:${row.form_id?.toHexString()}`;
      if (!form || seen.has(key)) continue;
      const rating = answerRating(form, row.answers);
      if (!rating.scores.length) continue;
      seen.add(key);
      const previous = found.get(row.target_id!);
      found.set(row.target_id!, {
        scores: [...(previous?.scores ?? []), ...rating.scores],
        comment: [previous?.comment, rating.comment].filter(Boolean).join('\n') || null,
        answered_at: previous?.answered_at ?? row.answered_at,
      });
    }
    return {
      items: [...found].map(([target_id, rating]) => ({ target_id, average: averageOverFive(rating.scores), ...rating })),
    };
  }

  /**
   * Respuesta que llega por el webhook (`nfm_reply`). Devuelve el texto que queda en el chat.
   * Asocia por el envío; si no, por la cédula o el teléfono según el formulario.
   */
  async receive(reply: FlowReply): Promise<string> {
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(reply.response_json ?? '{}') ?? {};
    } catch {
      data = {};
    }
    const token = String(data.flow_token ?? '').trim() || `sin_token_${reply.message_id}`;
    const { flow_token: _token, ...answers } = data;
    const sent = await this.mongo.whatsappFormResponses.findOne({ flow_token: token });
    const formId = sent?.form_id ?? maybeObjectId(formIdOfToken(token));
    const form = formId ? await this.mongo.whatsappForms.findOne({ _id: formId }) : null;
    const document = cleanDocument(answers[DOCUMENT_KEY]);
    const targetType = sent?.target_type ?? form?.target_type ?? 'none';
    const resolution = await this.resolve(targetType, sent?.target_id ?? null, document, reply.wa_id, Boolean(form?.require_document)).catch((error) => {
      this.log.warn(`Asociar respuesta del formulario (${reply.wa_id}): ${error.message}`);
      return { status: 'UNLINKED', target_id: sent?.target_id ?? null, target_label: sent?.target_label ?? null, match: null, note: 'No se pudo consultar a qué asociarla; reintenta' } as Resolution;
    });
    const now = new Date();
    await this.mongo.whatsappFormResponses.updateOne(
      { flow_token: token },
      {
        $set: {
          form_id: formId ?? null,
          phone: reply.wa_id,
          product_id: sent?.product_id ?? reply.product._id,
          target_type: targetType,
          target_id: resolution.target_id,
          target_label: resolution.target_label ?? sent?.target_label ?? null,
          document,
          status: resolution.status,
          match: resolution.match,
          note: resolution.note,
          answers,
          response_message_id: reply.message_id,
          answered_at: now,
          update_at: now,
        },
        $setOnInsert: { message_id: null, sent_at: null, create_at: now, create_by: null, update_by: null, delete_at: null },
      },
      { upsert: true },
    );
    const rows = readableAnswers(form, answers).map((row) => `${row.label}: ${row.value}`);
    const linked = resolution.target_id ? ` · ${TARGET_LABELS[targetType]} ${resolution.target_id}` : '';
    return [`Formulario respondido${form ? `: ${form.name}` : ''}${linked}`, ...rows, resolution.note ? `(${resolution.note})` : null].filter(Boolean).join('\n');
  }

  /**
   * Después de guardar la respuesta: deja la observación del beneficio en el proceso y le manda al cliente el mensaje
   * final. Va en ese orden para decirle que quedó registrado solo si de verdad quedó.
   */
  async complete(product: ProductDoc, waId: string, messageId: string): Promise<void> {
    const response = await this.mongo.whatsappFormResponses.findOne({ response_message_id: messageId });
    const form = response?.form_id ? await this.mongo.whatsappForms.findOne({ _id: response.form_id }) : null;
    if (!response || !form) return;
    const noted = await this.noteBenefit(response, form, response.create_by);
    const text = closingMessage(form, noted ? `${TARGET_LABELS[response.target_type].toLowerCase()} #${response.target_id}` : null);
    if (!text) return;
    const wamid = await this.meta.sendText(waId, text, product.phone_number_id);
    await this.conversations.recordTemplate(waId, product, {
      message_id: wamid,
      content: text,
      type: 'text',
      is_read: true,
      status: 'sent',
      timestamp: Date.now(),
      sender: { id: 'bot', name: `Formulario: ${form.name}`, is_client: false },
      payload: { type: 'text', text: { body: text } },
    });
  }

  /**
   * Observación "Aplica promoción | descuento por haber respondido la encuesta" en la instalación, ticket o tarea.
   * Una sola por formulario y proceso, aunque el cliente responda varias veces. Devuelve si quedó registrada.
   */
  private async noteBenefit(response: WhatsappFormResponseDoc, form: WhatsappFormDoc, actorId: number | null): Promise<boolean> {
    const benefit = form.benefit_type ?? 'none';
    const { target_type: type, target_id: targetId } = response;
    if (benefit === 'none' || response.status !== 'LINKED' || !targetId) return false;
    if (type !== 'installation' && type !== 'ticket' && type !== 'work') return false;
    if (response.benefit_noted_at) return true;
    const previous = await this.mongo.whatsappFormResponses.findOne({
      form_id: form._id, target_type: type, target_id: targetId, delete_at: null, benefit_noted_at: { $type: 'date' },
    });
    if (previous) return true;
    // Se aparta antes de llamar: dos respuestas seguidas del mismo envío no dejan dos observaciones.
    const claimed = await this.mongo.whatsappFormResponses.updateOne(
      { _id: response._id, benefit_noted_at: null },
      { $set: { benefit_noted_at: new Date(), benefit_error: null } },
    );
    if (claimed.modifiedCount === 0) return true;
    try {
      // Respuesta de una plantilla (sin quien la envió): a nombre de quien preparó el formulario.
      const actor = actorId ?? form.update_by ?? form.create_by;
      if (!actor) throw new Error('el formulario no tiene un usuario para firmar la observación');
      const label = { promotion: 'promoción', discount: 'descuento', both: 'promoción | descuento' }[benefit];
      const detail = form.benefit_text?.trim();
      const text = `Aplica ${label} por haber respondido la encuesta "${form.name}" por WhatsApp (${response.phone}).${detail ? ` Beneficio: ${detail}` : ''}`;
      if (type === 'installation') await this.installations.addObservation(targetId, text, actor);
      else if (this.processes) await this.processes.addObservation(type, targetId, text, actor);
      else throw new Error('sin conexión con ms-ticket y ms-work');
      return true;
    } catch (error) {
      const reason = String(error?.message ?? error);
      this.log.warn(`Beneficio del formulario ${form.name} en ${type} ${targetId}: ${reason}`);
      await this.mongo.whatsappFormResponses.updateOne(
        { _id: response._id },
        { $set: { benefit_noted_at: null, benefit_error: `No se creó la observación del beneficio: ${reason}` } },
      );
      return false;
    }
  }

  /** Asocia a mano una respuesta; sin target_id la vuelve a buscar por cédula o teléfono. */
  async link(id: string, body: LinkResponseDto, actorId: number) {
    const response = await this.mongo.whatsappFormResponses.findOne({ _id: toObjectId(id), delete_at: null });
    if (!response) throw new NotFound('La respuesta no existe');
    if (response.status === 'SENT') throw new Conflict('El cliente todavía no ha respondido');
    const form = response.form_id ? await this.mongo.whatsappForms.findOne({ _id: response.form_id }) : null;
    let resolution: Resolution;
    if (body.target_id) {
      const target = await this.describeTarget(body.target_type, body.target_id);
      resolution = { status: 'LINKED', target_id: target.id, target_label: target.label, match: 'manual', note: null };
      if (body.target_type === 'installation' && response.document && target.document && target.document !== response.document) {
        resolution.note = `La cédula del formulario (${response.document}) no es la de la instalación (${target.document})`;
      }
    } else {
      resolution = await this.resolve(body.target_type, null, response.document, response.phone, Boolean(form?.require_document));
    }
    const moved = response.target_type !== body.target_type || response.target_id !== resolution.target_id;
    await this.mongo.whatsappFormResponses.updateOne(
      { _id: response._id },
      {
        $set: {
          target_type: body.target_type,
          ...resolution,
          // Pasó a otro proceso: el beneficio se registra en el nuevo.
          ...(moved ? { benefit_noted_at: null, benefit_error: null } : {}),
          update_at: new Date(),
          update_by: actorId,
        },
      },
    );
    let updated = await this.mongo.whatsappFormResponses.findOne({ _id: response._id });
    if (form && updated) {
      await this.noteBenefit(updated, form, actorId);
      updated = await this.mongo.whatsappFormResponses.findOne({ _id: response._id });
    }
    return (await this.withForms([updated!]))[0];
  }

  // ─── Asociación ───────────────────────────────────────────────────────────

  /**
   * A qué queda asociada la respuesta:
   * - enviada a algo concreto: a eso; en instalaciones con cédula se valida que sea la del titular (MISMATCH si no).
   * - instalación: la última que el técnico finalizó con esa cédula; si no hay, la última de esa cédula aunque no esté
   *   finalizada. Sin cédula, la última finalizada con el teléfono que responde. Si la cédula no tiene instalación pero
   *   el teléfono sí, queda MISMATCH para que un asesor confirme; si no hay ninguna (cliente aún no creado) queda
   *   UNLINKED con la cédula, y aparece en la instalación cuando se cree.
   * - cliente: el cliente de esa cédula. Servicio: el único servicio del cliente o del teléfono.
   * - ticket o tarea: el último que el técnico finalizó en los servicios de esa cédula o teléfono.
   */
  private async resolve(targetType: FormTargetType, targetId: number | null, document: string | null, phone: string, requireDocument: boolean): Promise<Resolution> {
    if (targetType === 'none') return { status: 'ANSWERED', target_id: null, target_label: null, match: null, note: null };
    if (targetId) {
      const target = await this.describeTarget(targetType, targetId).catch(() => null);
      if (targetType === 'installation' && requireDocument && document && target?.document && target.document !== document) {
        return {
          status: 'MISMATCH',
          target_id: targetId,
          target_label: target.label,
          match: 'sent',
          note: `La cédula ${document} no es la de la instalación (${target.document})`,
        };
      }
      return { status: 'LINKED', target_id: targetId, target_label: target?.label ?? null, match: 'sent', note: null };
    }
    const unlinked = (note: string): Resolution => ({ status: 'UNLINKED', target_id: null, target_label: null, match: null, note });
    switch (targetType) {
      case 'installation': {
        const finished = document ? await this.installations.lastFinishedByIdentification(document) : null;
        if (finished) return { status: 'LINKED', target_id: finished.id, target_label: finished.full_name, match: 'document', note: null };
        const latest = document ? await this.installations.latestByIdentification(document) : null;
        if (latest) {
          const full = await this.installations.findById(latest.id).catch(() => null);
          return { status: 'LINKED', target_id: latest.id, target_label: full?.full_name ?? null, match: 'document', note: 'El técnico todavía no ha finalizado esta instalación' };
        }
        const byPhone = await this.installations.lastFinishedByPhone(phone, finishedSince());
        if (byPhone && document) {
          return {
            status: 'MISMATCH',
            target_id: byPhone.id,
            target_label: byPhone.full_name,
            match: 'phone',
            note: `La cédula ${document} no tiene instalación; por el teléfono se encontró la ${byPhone.id} (cédula ${byPhone.identification ?? 'sin dato'}). Confírmala a mano`,
          };
        }
        if (byPhone) return { status: 'LINKED', target_id: byPhone.id, target_label: byPhone.full_name, match: 'phone', note: null };
        return unlinked(document ? `La cédula ${document} todavía no tiene instalación` : 'Ese teléfono no tiene una instalación finalizada en los últimos 30 días');
      }
      case 'client': {
        if (!document) return unlinked('Sin cédula para buscar el cliente');
        const client = await this.clients.findByIdentification(document);
        if (!client) return unlinked(`La cédula ${document} no es de un cliente registrado`);
        return { status: 'LINKED', target_id: client.id, target_label: client.full_name, match: 'document', note: null };
      }
      case 'service': {
        const { services, match } = await this.servicesOf(document, phone);
        if (services.length === 1) {
          const service = services[0];
          return { status: 'LINKED', target_id: service.id, target_label: service.client?.full_name ?? service.address ?? null, match, note: null };
        }
        return unlinked(services.length ? `Hay ${services.length} servicios posibles: asócialo a mano` : 'No se encontró el servicio');
      }
      default: {
        const name = targetType === 'ticket' ? 'ticket' : 'tarea';
        const { services, match } = await this.servicesOf(document, phone);
        if (services.length === 0) return unlinked(`No se encontró un servicio con esa cédula o teléfono: asocia a mano ${name === 'ticket' ? 'el ticket' : 'la tarea'}`);
        const finished = await this.processes?.lastFinished(targetType, services.map((service) => service.id), finishedSince());
        if (!finished) return unlinked(`El técnico no ha finalizado ${name === 'ticket' ? 'ningún ticket' : 'ninguna tarea'} de este cliente en los últimos ${FINISHED_DAYS} días`);
        const service = services.find((item) => item.id === finished.service_id);
        return { status: 'LINKED', target_id: finished.id, target_label: service?.client?.full_name ?? service?.address ?? null, match, note: null };
      }
    }
  }

  /** Servicios del cliente de esa cédula o, si no hay, los de ese teléfono. */
  private async servicesOf(document: string | null, phone: string): Promise<{ services: Awaited<ReturnType<ServiceClient['findByPhone']>>; match: Resolution['match'] }> {
    const client = document ? await this.clients.findByIdentification(document) : null;
    const services = client ? await this.services.collectIn('client_id', [client.id]) : [];
    if (services.length > 0) return { services, match: 'document' };
    return { services: await this.services.findByPhone(phone), match: 'phone' };
  }

  /** Comprueba que exista y trae su nombre (y la cédula en instalaciones). */
  private async describeTarget(targetType: FormTargetType, targetId: number): Promise<{ id: number; label: string | null; document: string | null }> {
    if (targetType === 'none') throw new BadRequest('El formulario no se asocia a nada: no envíes target_id');
    if (targetType === 'installation') {
      const installation = await this.installations.findById(targetId);
      if (!installation) throw new NotFound(`La instalación ${targetId} no existe`);
      return { id: targetId, label: installation.full_name, document: cleanDocument(installation.identification) };
    }
    if (targetType === 'service') {
      const service = await this.services.findById(targetId);
      if (!service) throw new NotFound(`El servicio ${targetId} no existe`);
      return { id: targetId, label: service.client?.full_name ?? service.address ?? null, document: cleanDocument(service.client?.identification) };
    }
    if (targetType === 'client') {
      const client = (await this.clients.findByIds([targetId])).get(targetId);
      if (!client) throw new NotFound(`El cliente ${targetId} no existe`);
      return { id: targetId, label: client.full_name, document: cleanDocument(client.identification) };
    }
    return { id: targetId, label: null, document: null };
  }

  private async withForms(rows: WhatsappFormResponseDoc[]) {
    const ids = [...new Set(rows.map((row) => row.form_id?.toHexString()).filter(Boolean))] as string[];
    const forms = ids.length ? await this.mongo.whatsappForms.find({ _id: { $in: ids.map((id) => toObjectId(id)) } }).toArray() : [];
    const byId = new Map(forms.map((form) => [form._id.toHexString(), form]));
    return rows.map((row) => {
      const form = row.form_id ? byId.get(row.form_id.toHexString()) ?? null : null;
      return {
        ...row,
        form_name: form?.name ?? null,
        target_type_label: TARGET_LABELS[row.target_type] ?? row.target_type,
        rows: row.answers ? readableAnswers(form, row.answers) : [],
      };
    });
  }

  private async raw(id: string | ObjectId): Promise<WhatsappFormDoc> {
    const form = await this.mongo.whatsappForms.findOne({ _id: toObjectId(id), delete_at: null });
    if (!form) throw new NotFound('El formulario no existe');
    return form;
  }

  private async uniqueName(name: string, except?: ObjectId): Promise<void> {
    const taken = await this.mongo.whatsappForms.findOne({ name: name.trim(), delete_at: null, ...(except ? { _id: { $ne: except } } : {}) });
    if (taken) throw new Conflict(`Ya existe el formulario ${name.trim()}`);
  }
}

const finishedSince = (): Date => new Date(Date.now() - FINISHED_DAYS * 24 * 60 * 60 * 1000);

function cleanField(field: CreateFormDto['fields'][number]): FormField {
  return normalizeOptions({ ...field, question: field.question?.trim() || null, helper_text: field.helper_text?.trim() || null } as FormField);
}

/**
 * Mensaje final: agradecimiento, el beneficio y el texto del formulario. `registered`: dónde quedó registrado el
 * beneficio; null si todavía no (p. ej. la cédula no tiene instalación). Null si el formulario no tiene nada que decir.
 */
export function closingMessage(form: Pick<WhatsappFormDoc, 'benefit_type' | 'benefit_text' | 'closing_text'>, registered: string | null): string | null {
  const benefit = benefitLabel(form);
  const closing = form.closing_text?.trim();
  if (!benefit && !closing) return null;
  return [
    '✅ *¡Gracias por responder nuestra encuesta!*',
    benefit
      ? `🎁 *Por haberla respondido te aplica ${benefit}*\n${registered ? `Ya quedó registrado en tu ${registered}.` : 'Un asesor validará tus datos para aplicarlo.'}`
      : null,
    closing,
  ].filter(Boolean).join('\n\n');
}

/** Error de validación de Meta en una línea. */
function metaError(error: any): string {
  if (typeof error === 'string') return error;
  const where = error?.line_start ? ` (línea ${error.line_start})` : '';
  return `${error?.error_type ?? error?.error ?? 'ERROR'}: ${error?.message ?? 'sin detalle'}${where}`;
}
