import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import type { Filter, ObjectId } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { CampaignTemplateDoc, CampaignVariableDoc, TemplateButton } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { MetaClient } from '../integrations/meta.client';
import { ProductsService } from '../products/products.service';
import { UserClient } from '../integrations/user.client';
import { CreateTemplateDto, UpdateTemplateDto } from './campaign.dto';
import { SENDABLE_HEADER_TYPES } from '../database/schemas';
import { MediaStorage } from './media.storage';
import { samplePdf } from './sample-document';
import { countParameters, renderPositional, renderPreview, TemplatePreview, templateSlots } from './template-payload';
import { FLOW_SCREEN } from '../forms/flow-json';

/** Estados de Meta en los que la plantilla sigue en revisión (la revisa TemplateStatusWorker). */
export const IN_REVIEW_STATUSES = ['PENDING', 'IN_APPEAL'];

/** Estados en que Meta deja editar el contenido de una plantilla que ya tiene (las rechazadas van por `submit`). */
const EDITABLE_IN_META = ['APPROVED', 'PAUSED'];
const KNOWN_COMPONENTS = ['HEADER', 'BODY', 'FOOTER', 'BUTTONS'];
const KNOWN_BUTTONS = ['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'FLOW'];

/** Lo que revisa Meta de una plantilla, para saber si cambió (las variables no cuentan). */
function contentOf(template: CampaignTemplateDoc): string {
  return JSON.stringify([
    template.category,
    template.header_type ?? 'NONE',
    template.header_type === 'TEXT' ? template.header_text || null : null,
    template.body_text,
    template.footer_text || null,
    (template.buttons ?? []).map((button) => [String(button.type).toUpperCase(), button.text, button.url || null, button.phone_number || null, button.flow_id || null]),
  ]);
}

/** Encabezados que se pueden enviar en campañas (texto o imagen). */
export function sendableHeader(headerType: string | null | undefined): boolean {
  return (SENDABLE_HEADER_TYPES as readonly string[]).includes(String(headerType ?? 'NONE').toUpperCase());
}

/** Ruta (vía proxy) de la imagen guardada de una plantilla. */
export const templateImagePath = (id: string) => `/campaigns/templates/${id}/header-image`;

const COLUMNS = {
  ...AUDIT_COLUMNS,
  meta_template_id: { type: 'string' as const },
  name: { type: 'string' as const },
  language: { type: 'string' as const },
  category: { type: 'string' as const },
  status: { type: 'string' as const },
  header_type: { type: 'string' as const },
  body_text: { type: 'string' as const },
};
const PAGE = { sortable: ['id', 'name', 'language', 'category', 'status', 'create_at', 'update_at'], default_sort: 'create_at', default_order: 'desc' as const };
const ALIVE: Filter<CampaignTemplateDoc> = { delete_at: null };
/** Valor de ejemplo del {{1}} de un botón URL al enviarlo a revisión (un token de 43 caracteres como los de ms-verification). */
const URL_EXAMPLE = 'mowAuWODnzHPuRR3AeH-qxxE74ALLPNyeMd2qz0K4BM';

/** Plantillas de WhatsApp: se crean aquí y se envían a revisión, o se traen de Meta (sincronizar). */
@Injectable()
export class TemplatesService {
  private readonly log = new Logger(TemplatesService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
    private readonly meta: MetaClient,
    private readonly products: ProductsService,
    private readonly storage: MediaStorage,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig,
  ) {}

  /**
   * WABA de las plantillas (crear, sincronizar, revisar estado): META_TEMPLATES_WABA_ID; si no está, la del producto
   * principal y, sin ella, META_WABA_ID (MetaClient). Los envíos no la usan: Meta resuelve la plantilla por el número.
   */
  private async wabaId(): Promise<string | null> {
    const configured = this.config?.meta.templates_waba_id?.trim();
    if (configured) return configured;
    return (await this.products.defaultProduct())?.waba_id ?? null;
  }

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<CampaignTemplateDoc>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<CampaignTemplateDoc>;
    const page = await paginate(this.mongo.campaignTemplates, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  /** Solo las aprobadas con encabezado de texto, imagen o sin encabezado: son las que se pueden enviar. */
  async select(): Promise<{ items: { value: string; label: string; language: string; parameters: number; header_type: string; has_image: boolean; has_form: boolean; auto_send: string | null }[] }> {
    const rows = await this.mongo.campaignTemplates
      .find({ ...ALIVE, status: 'APPROVED', header_type: { $in: [...SENDABLE_HEADER_TYPES] } })
      .sort({ name: 1 })
      .toArray();
    return {
      items: rows.map((row) => ({
        value: row._id.toHexString(),
        label: row.name,
        language: row.language,
        parameters: countParameters(row.body_text),
        header_type: row.header_type,
        has_image: Boolean(row.header_image),
        has_form: (row.buttons ?? []).some((button) => String(button.type).toUpperCase() === 'FLOW'),
        auto_send: row.auto_send ?? null,
      })),
    };
  }

  /** Guarda la imagen del encabezado (ejemplo para Meta y la que usan las campañas por defecto). */
  async saveHeaderImage(id: string, file: Express.Multer.File | undefined, actorId: number) {
    const current = await this.get(id);
    if (current.header_type !== 'IMAGE') throw new BadRequest('La plantilla no tiene encabezado de imagen (header_type IMAGE)');
    const stored = await this.storage.saveImage(`templates/${current._id.toHexString()}`, file);
    await this.mongo.campaignTemplates.updateOne({ _id: current._id }, { $set: { header_image: stored, update_at: new Date(), update_by: actorId } });
    await this.storage.remove(current.header_image);
    return this.get(id);
  }

  async removeHeaderImage(id: string, actorId: number) {
    const current = await this.get(id);
    if (!current.header_image) throw new NotFound('La plantilla no tiene imagen guardada');
    await this.mongo.campaignTemplates.updateOne({ _id: current._id }, { $set: { header_image: null, update_at: new Date(), update_by: actorId } });
    await this.storage.remove(current.header_image);
    return this.get(id);
  }

  async headerImage(id: string) {
    const current = await this.get(id);
    return this.storage.stream(current.header_image);
  }

  /** Cómo se verá la plantilla, con los valores de ejemplo (o por defecto) de sus variables. */
  async preview(id: string): Promise<TemplatePreview> {
    const template = await this.get(id);
    const image = { url: template.header_image ? templateImagePath(template._id.toHexString()) : null, source: template.header_image ? ('template' as const) : null };
    const example = (variable: CampaignVariableDoc) => variable.default_value || `[${variable.name}]`;
    // Variables en el orden de sus huecos (cualquier variable en cualquier {{n}}).
    const slots = templateSlots(template);
    if (slots.length > 0 && slots.length === template.variables.length) {
      const params = { header: [] as string[], body: [] as string[], buttons: {} as Record<number, string> };
      slots.forEach((slot, index) => {
        const text = example(template.variables[index]);
        if (slot.component === 'header') params.header.push(text);
        else if (slot.component === 'body') params.body.push(text);
        else params.buttons[slot.position] = text;
      });
      return renderPreview(template, params, image);
    }
    const sample = (component: string, count: number) =>
      Array.from({ length: count }, (_, index) => {
        const variable = template.variables.find((item) => item.component === component && item.position === index + 1);
        return variable?.default_value || (variable ? `[${variable.name}]` : `{{${index + 1}}}`);
      });
    const buttons: Record<number, string> = {};
    for (const variable of template.variables.filter((item) => item.component === 'button')) {
      buttons[variable.position] = variable.default_value || `[${variable.name}]`;
    }
    return renderPreview(
      template,
      { header: sample('header', countParameters(template.header_text)), body: sample('body', countParameters(template.body_text)), buttons },
      image,
    );
  }

  async get(id: string | ObjectId): Promise<CampaignTemplateDoc & { variables: CampaignVariableDoc[] }> {
    const template = await this.mongo.campaignTemplates.findOne({ _id: toObjectId(id), delete_at: null });
    if (!template) throw new NotFound('La plantilla no existe');
    const variables = await this.variablesOf(template);
    return { ...(await this.users.attach([template]))[0], variables };
  }

  async variablesOf(template: CampaignTemplateDoc): Promise<CampaignVariableDoc[]> {
    const ids = template.variable_ids ?? [];
    if (ids.length === 0) return [];
    const rows = await this.mongo.campaignVariables.find({ _id: { $in: ids }, delete_at: null }).toArray();
    const byId = new Map(rows.map((row) => [row._id.toHexString(), row]));
    return ids.map((id) => byId.get(id.toHexString())).filter((row): row is CampaignVariableDoc => Boolean(row));
  }

  async create(body: CreateTemplateDto, actorId: number) {
    const language = body.language?.trim() || 'es';
    if (await this.mongo.campaignTemplates.findOne({ name: body.name, language })) {
      throw new Conflict(`Ya existe la plantilla ${body.name} (${language})`);
    }
    const doc = {
      meta_template_id: null,
      name: body.name,
      language,
      category: body.category,
      status: 'LOCAL',
      rejection_reason: null,
      header_type: body.header_type ?? 'NONE',
      header_text: body.header_text?.trim() || null,
      body_text: body.body_text,
      footer_text: body.footer_text?.trim() || null,
      buttons: await this.withFlows(body.buttons),
      variable_ids: await this.variableIds(body.variable_ids),
      create_at: new Date(),
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    };
    const { insertedId } = await this.mongo.campaignTemplates.insertOne(doc as unknown as CampaignTemplateDoc);
    return this.get(insertedId);
  }

  /**
   * Aprobada o pausada: si cambia el contenido se edita primero en Meta y solo se guarda si Meta lo acepta (lo que se
   * envía siempre es lo de Meta). En revisión o deshabilitada solo se cambian sus variables.
   */
  async update(id: string, body: UpdateTemplateDto, actorId: number) {
    const current = await this.get(id);
    const changes: Partial<CampaignTemplateDoc> = {};
    const editable = EDITABLE_IN_META.includes(current.status);
    const locked = !editable && current.status !== 'LOCAL' && current.status !== 'REJECTED';
    const textual = ['category', 'header_type', 'header_text', 'body_text', 'footer_text', 'buttons'] as const;
    if (locked && textual.some((field) => body[field] !== undefined)) {
      throw new Conflict(`La plantilla está ${current.status} en Meta: solo se pueden cambiar sus variables`);
    }
    if (body.category !== undefined) changes.category = body.category;
    if (body.header_type !== undefined) {
      changes.header_type = body.header_type;
      if (body.header_type !== 'IMAGE' && current.header_image) changes.header_image = null;
    }
    if (body.header_text !== undefined) changes.header_text = body.header_text?.trim() || null;
    if (body.body_text !== undefined) changes.body_text = body.body_text;
    if (body.footer_text !== undefined) changes.footer_text = body.footer_text?.trim() || null;
    if (body.buttons !== undefined) changes.buttons = await this.withFlows(body.buttons);
    if (body.variable_ids !== undefined) changes.variable_ids = await this.variableIds(body.variable_ids);
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    if (editable && contentOf({ ...current, ...changes }) !== contentOf(current)) {
      Object.assign(changes, await this.editInMeta(current, changes));
    }
    await this.mongo.campaignTemplates.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    if (changes.header_image === null) await this.storage.remove(current.header_image);
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const current = await this.get(id);
    const used = await this.mongo.campaigns.countDocuments({ template_id: current._id, delete_at: null, status: { $in: ['scheduled', 'running', 'paused'] } });
    if (used > 0) throw new Conflict('Hay campañas en curso con esta plantilla');
    await this.mongo.campaignTemplates.updateOne({ _id: current._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Plantilla ${current.name} eliminada` };
  }

  /** Edita en Meta una plantilla aprobada o pausada. Devuelve el estado en que quedó. */
  private async editInMeta(current: CampaignTemplateDoc, changes: Partial<CampaignTemplateDoc>): Promise<Partial<CampaignTemplateDoc>> {
    const next = { ...current, ...changes };
    if (!current.meta_template_id) throw new Conflict('No se sabe cuál es en Meta: pulsa "Traer de Meta" en Plantillas y vuelve a intentar');
    if (next.category !== current.category) throw new Conflict('Meta no deja cambiar la categoría de una plantilla aprobada');
    if (next.header_type === 'IMAGE' && current.header_type !== 'IMAGE') {
      throw new BadRequest('A una plantilla aprobada no se le puede poner imagen desde aquí: crea otra plantilla');
    }
    const running = await this.mongo.campaigns.countDocuments({ template_id: current._id, delete_at: null, status: 'running' });
    if (running > 0) throw new Conflict('Hay una campaña enviándose con esta plantilla: espera a que termine o páusala');
    // Meta borra lo que no se mande: no se tocan plantillas con partes que aquí no se guardan.
    const types = await this.meta.templateComponentTypes(current.meta_template_id);
    if (types.some((type) => !KNOWN_COMPONENTS.includes(type)) || (next.buttons ?? []).some((button) => !KNOWN_BUTTONS.includes(String(button.type).toUpperCase()))) {
      throw new Conflict('La plantilla tiene partes que App no maneja y se perderían al editarla: edítala en WhatsApp Manager');
    }
    const variables = await this.variablesOf(next);
    await this.meta.editTemplate(current.meta_template_id, { components: await this.components({ ...next, variables }) });
    // La revisión puede ser inmediata o quedar pendiente; si Meta no dice, se toma como en revisión.
    const remote = await this.meta.template(current.meta_template_id).catch(() => null);
    const status = String(remote?.status ?? 'PENDING').toUpperCase();
    return { status, rejection_reason: remote?.rejected_reason && remote.rejected_reason !== 'NONE' ? String(remote.rejected_reason) : null };
  }

  /** Envía la plantilla a revisión de Meta. Con encabezado de imagen sube antes la imagen guardada como ejemplo. */
  async submit(id: string, actorId: number) {
    const template = await this.get(id);
    if (!['LOCAL', 'REJECTED'].includes(template.status)) {
      throw new Conflict(`La plantilla ya está en Meta (${template.status})`);
    }
    const components = await this.components(template);
    // Rechazada que ya existe en Meta: se corrige esa misma (crear otra con el mismo nombre daría error).
    const existing = template.status === 'REJECTED' ? template.meta_template_id : null;
    let result: any;
    if (existing) {
      await this.meta.editTemplate(existing, { category: template.category, components });
      result = { ...(await this.meta.template(existing).catch(() => null)), id: existing };
      // Recién editada puede seguir figurando el rechazo anterior: queda en revisión hasta que Meta responda.
      if (String(result.status ?? '').toUpperCase() === 'REJECTED') result.status = 'PENDING';
    } else {
      result = await this.meta.createTemplate({ name: template.name, language: template.language, category: template.category, components }, await this.wabaId());
    }
    await this.mongo.campaignTemplates.updateOne(
      { _id: template._id },
      {
        $set: {
          meta_template_id: result?.id ? String(result.id) : null,
          status: String(result?.status ?? 'PENDING').toUpperCase(),
          category: String(result?.category ?? template.category).toUpperCase(),
          rejection_reason: null,
          update_at: new Date(),
          update_by: actorId,
        },
      },
    );
    return this.get(id);
  }

  /** Componentes de la plantilla como los pide Meta, con sus ejemplos. */
  private async components(template: CampaignTemplateDoc & { variables: CampaignVariableDoc[] }): Promise<unknown[]> {
    // DOCUMENT no sirve en campañas, pero sí en envíos directos (contrato de la venta): va con un PDF de ejemplo.
    if (!sendableHeader(template.header_type) && template.header_type !== 'DOCUMENT') {
      throw new BadRequest('Solo se envían a revisión plantillas sin encabezado, con texto, con imagen o con documento');
    }
    if (template.header_type === 'IMAGE' && !template.header_image) {
      throw new BadRequest('Sube la imagen del encabezado antes de enviar la plantilla a Meta');
    }
    const example = (component: string, count: number) =>
      Array.from({ length: count }, (_, index) => {
        const variable = template.variables.find((item) => item.component === component && item.position === index + 1);
        return variable?.default_value || variable?.name || `valor${index + 1}`;
      });
    const components: unknown[] = [];
    if (template.header_type === 'IMAGE' && template.header_image) {
      const handle = await this.meta.uploadTemplateExample({
        buffer: await this.storage.read(template.header_image),
        mimetype: template.header_image.mime_type,
        name: template.header_image.name || template.header_image.file.split('/').pop()!,
      });
      components.push({ type: 'HEADER', format: 'IMAGE', example: { header_handle: [handle] } });
    }
    if (template.header_type === 'DOCUMENT') {
      const handle = await this.meta.uploadTemplateExample({ buffer: samplePdf(), mimetype: 'application/pdf', name: 'contrato.pdf' });
      components.push({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: [handle] } });
    }
    if (template.header_type === 'TEXT' && template.header_text) {
      const count = countParameters(template.header_text);
      components.push({ type: 'HEADER', format: 'TEXT', text: template.header_text, ...(count ? { example: { header_text: example('header', count) } } : {}) });
    }
    const bodyCount = countParameters(template.body_text);
    components.push({ type: 'BODY', text: template.body_text, ...(bodyCount ? { example: { body_text: [example('body', bodyCount)] } } : {}) });
    if (template.footer_text) components.push({ type: 'FOOTER', text: template.footer_text });
    if (template.buttons?.length) {
      components.push({
        type: 'BUTTONS',
        buttons: template.buttons.map((button) => ({
          type: button.type,
          text: button.text,
          ...(button.url ? { url: button.url } : {}),
          // Meta exige un ejemplo de la URL completa cuando el botón lleva {{1}}; sin él rechaza la plantilla.
          ...(button.type === 'URL' && countParameters(button.url) > 0 ? { example: [renderPositional(button.url, [URL_EXAMPLE])] } : {}),
          ...(button.phone_number ? { phone_number: button.phone_number } : {}),
          // Botón de formulario: abre la pantalla del Flow (el token va en cada envío).
          ...(String(button.type).toUpperCase() === 'FLOW' ? { flow_id: button.flow_id, navigate_screen: FLOW_SCREEN, flow_action: 'navigate' } : {}),
        })),
      });
    }
    return components;
  }

  /**
   * Revisa en Meta las plantillas que siguen en revisión (PENDING o IN_APPEAL) y guarda su estado nuevo
   * (APPROVED, REJECTED con su motivo…). Por id de Meta; si no lo tiene, la busca por nombre e idioma.
   * Lo llama TemplateStatusWorker cada TEMPLATE_STATUS_INTERVAL_MS. Solo toca el estado, no los textos.
   */
  async refreshInReview(only?: ObjectId): Promise<{ checked: number; changed: { name: string; language: string; from: string; to: string }[]; failed: number }> {
    const pending = await this.mongo.campaignTemplates
      .find({ status: { $in: IN_REVIEW_STATUSES }, delete_at: null, ...(only ? { _id: only } : {}) })
      .toArray();
    const changed: { name: string; language: string; from: string; to: string }[] = [];
    let failed = 0;
    const waba = pending.length ? await this.wabaId() : null;
    for (const template of pending) {
      try {
        let remote: any = null;
        if (template.meta_template_id) {
          remote = await this.meta.template(template.meta_template_id);
        } else {
          // El filtro `name` de Meta no es exacto (con "verificacion_identidad" también trae "..._v2").
          remote = (await this.meta.templatesByName(template.name, waba))
            .find((item) => item.name === template.name && item.language === template.language) ?? null;
        }
        if (!remote?.status) {
          this.log.warn(`Plantilla ${template.name} (${template.language}): Meta no la tiene`);
          continue;
        }
        const status = String(remote.status).toUpperCase();
        const rejection = remote.rejected_reason && remote.rejected_reason !== 'NONE' ? String(remote.rejected_reason) : null;
        const rename = await this.metaIdentity(template, remote);
        if (status === template.status && (template.meta_template_id || !remote.id) && !rename) continue;
        await this.mongo.campaignTemplates.updateOne(
          { _id: template._id },
          {
            $set: {
              ...rename,
              status,
              rejection_reason: rejection,
              ...(remote.id ? { meta_template_id: String(remote.id) } : {}),
              ...(remote.category ? { category: String(remote.category).toUpperCase() } : {}),
              update_at: new Date(),
            },
          },
        );
        if (status !== template.status) changed.push({ name: template.name, language: template.language, from: template.status, to: status });
      } catch (error) {
        failed++;
        this.log.warn(`No se consultó en Meta la plantilla ${template.name} (${template.language}): ${error?.message ?? error}`);
      }
    }
    return { checked: pending.length, changed, failed };
  }

  /**
   * Meta envía por nombre e idioma, no por id: si la plantilla guardada con ese id de Meta tiene otro nombre o idioma
   * (p. ej. "verificacion_identidad" con el id de "verificacion_identidad_v2"), los de Meta. Null si ya coinciden o si
   * otra plantilla ya usa ese nombre e idioma (entonces solo queda el aviso en el log).
   */
  private async metaIdentity(template: CampaignTemplateDoc, remote: any): Promise<{ name: string; language: string } | null> {
    const name = remote?.name ? String(remote.name) : null;
    const language = remote?.language ? String(remote.language) : template.language;
    if (!name || (name === template.name && language === template.language)) return null;
    const taken = await this.mongo.campaignTemplates.findOne({ name, language, _id: { $ne: template._id } });
    if (taken) {
      this.log.warn(`Plantilla ${template.name} (${template.language}) tiene el id de Meta de ${name} (${language}), que ya existe aparte: revísalas`);
      return null;
    }
    this.log.log(`Plantilla ${template.name} (${template.language}) se llama ${name} (${language}) en Meta: se corrige el nombre`);
    return { name, language };
  }

  /** Trae de Meta todas las plantillas de la cuenta y actualiza estado, textos y botones. */
  async sync(actorId: number): Promise<{ created: number; updated: number; total: number }> {
    const remote = await this.meta.listTemplates(await this.wabaId());
    let created = 0;
    let updated = 0;
    const now = new Date();
    for (const item of remote) {
      const components: any[] = item?.components ?? [];
      const header = components.find((component) => component.type === 'HEADER');
      const body = components.find((component) => component.type === 'BODY');
      const footer = components.find((component) => component.type === 'FOOTER');
      const buttons = components.find((component) => component.type === 'BUTTONS')?.buttons ?? [];
      const fields = {
        meta_template_id: item.id ? String(item.id) : null,
        category: String(item.category ?? 'MARKETING').toUpperCase(),
        status: String(item.status ?? 'PENDING').toUpperCase(),
        rejection_reason: item.rejected_reason && item.rejected_reason !== 'NONE' ? String(item.rejected_reason) : null,
        header_type: header ? String(header.format ?? 'TEXT').toUpperCase() : 'NONE',
        header_text: header?.text ?? null,
        body_text: body?.text ?? '',
        footer_text: footer?.text ?? null,
        buttons: await Promise.all(buttons.map(async (button: any) => ({
          type: button.type,
          text: button.text,
          url: button.url ?? null,
          phone_number: button.phone_number ?? null,
          ...(button.flow_id ? { flow_id: String(button.flow_id), form_id: await this.formOfFlow(String(button.flow_id)) } : {}),
        }))),
      };
      if (!fields.body_text) continue;
      // Por id de Meta primero: si quedó guardada con otro nombre, se le pone el de Meta (si nadie más lo usa).
      const byId = item.id ? await this.mongo.campaignTemplates.findOne({ meta_template_id: String(item.id) }) : null;
      const rename = byId ? await this.metaIdentity(byId, item) : null;
      const sameName = byId && byId.name === item.name && byId.language === item.language;
      if (byId && rename) {
        await this.mongo.campaignTemplates.updateOne({ _id: byId._id }, { $set: { ...rename, ...fields, delete_at: null, update_at: now, update_by: actorId } });
        updated++;
        continue;
      }
      if (byId && !sameName) {
        // Otra plantilla ya tiene el nombre de Meta: esa se actualiza y esta pierde el id (no es la de Meta).
        await this.mongo.campaignTemplates.updateOne({ _id: byId._id }, { $set: { meta_template_id: null, update_at: now, update_by: actorId } });
      }
      const result = await this.mongo.campaignTemplates.updateOne(
        { name: item.name, language: item.language },
        {
          $set: { ...fields, delete_at: null, update_at: now, update_by: actorId },
          $setOnInsert: { name: item.name, language: item.language, variable_ids: [], create_at: now, create_by: actorId },
        },
        { upsert: true },
      );
      if (result.upsertedCount) created++;
      else if (result.modifiedCount) updated++;
    }
    return { created, updated, total: remote.length };
  }

  /** Botones FLOW: el formulario tiene que existir y estar creado en Meta; se guarda su id de Meta. */
  private async withFlows(buttons: CreateTemplateDto['buttons'] | undefined): Promise<TemplateButton[]> {
    const list = (buttons ?? []) as TemplateButton[];
    if (list.filter((button) => String(button.type).toUpperCase() === 'FLOW').length > 1) {
      throw new BadRequest('La plantilla admite un solo botón de formulario');
    }
    return Promise.all(list.map(async (button) => {
      if (String(button.type).toUpperCase() !== 'FLOW') {
        const { form_id: _form, flow_id: _flow, ...rest } = button;
        return rest;
      }
      const form = await this.mongo.whatsappForms.findOne({ _id: toObjectId(button.form_id, 'form_id'), delete_at: null });
      if (!form) throw new NotFound('El formulario del botón no existe');
      if (!form.meta_flow_id) throw new BadRequest(`Envía primero el formulario "${form.name}" a Meta`);
      return { type: 'FLOW', text: button.text, form_id: form._id.toHexString(), flow_id: form.meta_flow_id };
    }));
  }

  /** Formulario guardado aquí con ese id de Meta (para las plantillas que se traen de Meta). */
  private async formOfFlow(flowId: string): Promise<string | null> {
    const form = await this.mongo.whatsappForms.findOne({ meta_flow_id: flowId, delete_at: null }, { projection: { _id: 1 } });
    return form?._id.toHexString() ?? null;
  }

  private async variableIds(ids: string[] | undefined): Promise<ObjectId[]> {
    const objectIds = (ids ?? []).map((id) => toObjectId(id, 'variable_ids'));
    if (objectIds.length === 0) return [];
    const found = await this.mongo.campaignVariables.countDocuments({ _id: { $in: objectIds }, delete_at: null });
    if (found !== new Set(objectIds.map(String)).size) throw new NotFound('Alguna de las variables no existe');
    return objectIds;
  }
}
