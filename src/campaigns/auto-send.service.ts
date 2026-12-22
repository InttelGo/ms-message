import { Injectable, Logger } from '@nestjs/common';
import type { Filter } from 'mongodb';
import { BadRequest } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import type { CampaignTemplateDoc, TemplateAutoSendDoc, TemplateEvent } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { newFlowToken } from '../forms/flow-token';
import { FormsService } from '../forms/forms.service';
import { InstallationClient } from '../integrations/installation.client';
import { firstMobile } from '../integrations/phone';
import { processSnapshot } from '../integrations/process-data.client';
import { UserClient } from '../integrations/user.client';
import { CampaignsService } from './campaigns.service';
import { IN_REVIEW_STATUSES, TemplatesService } from './templates.service';

const EVENT: TemplateEvent = 'installation_finished';
const isFlow = (button: { type: string }) => String(button.type).toUpperCase() === 'FLOW';

/** Plantillas de un proceso: las que salen solas (hoy, cuando el técnico finaliza la instalación) y las enviadas a mano desde él. */
@Injectable()
export class AutoSendService {
  private readonly log = new Logger(AutoSendService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly templates: TemplatesService,
    private readonly campaigns: CampaignsService,
    private readonly forms: FormsService,
    private readonly installations: InstallationClient,
    private readonly users: UserClient,
  ) {}

  /** Marca (o quita) la plantilla para ese momento. Solo hay una por momento: la que estaba deja de enviarse. */
  async configure(id: string, event: TemplateEvent | null, actorId: number) {
    const template = await this.templates.get(id);
    if (event) await this.ensureSendable(template);
    const audit = { update_at: new Date(), update_by: actorId };
    if (event) {
      await this.mongo.campaignTemplates.updateMany({ auto_send: event, _id: { $ne: template._id } }, { $set: { auto_send: null, ...audit } });
    }
    await this.mongo.campaignTemplates.updateOne({ _id: template._id }, { $set: { auto_send: event, ...audit } });
    return this.templates.get(id);
  }

  /** Últimos envíos automáticos de la plantilla, con el error de los que fallaron. */
  async history(id: string) {
    const items = await this.mongo.templateAutoSends.find({ template_id: toObjectId(id) }).sort({ create_at: -1 }).limit(10).toArray();
    return { items };
  }

  /**
   * El técnico finalizó la instalación. Sale una sola vez por instalación aunque la finalice de nuevo; si el envío
   * falló, se intenta otra vez cuando la vuelva a finalizar.
   */
  async installationFinished(installationId: number, actorId: number): Promise<{ sent: boolean; reason?: string; message_id?: string }> {
    const template = await this.mongo.campaignTemplates.findOne({ auto_send: EVENT, delete_at: null });
    if (!template) return { sent: false, reason: 'Ninguna plantilla se envía al finalizar la instalación' };
    if (!(await this.claim(template, installationId, actorId))) return { sent: false, reason: 'Ya se le envió por esta instalación' };
    try {
      // Recién editada: Meta pudo aprobarla ya, sin esperar la revisión periódica.
      if (IN_REVIEW_STATUSES.includes(template.status)) await this.templates.refreshInReview(template._id);
      const row = await this.installations.detail(installationId);
      const name = String(row?.full_name ?? '').trim() || null;
      const phone = firstMobile(row?.phones);
      await this.save(installationId, { name, phone });
      if (!phone) throw new BadRequest('La instalación no tiene un celular registrado');
      const sent = await this.deliver(template, installationId, row, phone, actorId);
      await this.save(installationId, { status: 'SENT', message_id: sent.message_id });
      return { sent: true, message_id: sent.message_id };
    } catch (error) {
      const reason = String(error?.message ?? error).slice(0, 500);
      this.log.warn(`Plantilla ${template.name} por la instalación ${installationId}: ${reason}`);
      await this.save(installationId, { status: 'FAILED', error: reason });
      return { sent: false, reason };
    }
  }

  /**
   * Enviada a mano desde la instalación. No cuenta como el envío automático. El formulario queda en esa instalación
   * aunque sea de otro tipo: es la que eligió quien lo envía.
   */
  async sendToInstallation(id: string, installationId: number, phone: string, actorId: number): Promise<{ message_id: string; to: string }> {
    const template = await this.templates.get(id);
    await this.ensureSendable(template);
    const sent = await this.deliver(template, installationId, await this.installations.detail(installationId), phone, actorId, true);
    return { message_id: sent.message_id, to: sent.to };
  }

  /** Llena la plantilla con los datos de la instalación, la envía y deja sus formularios asociados a ella. */
  private async deliver(template: CampaignTemplateDoc, installationId: number, row: any, phone: string, actorId: number, anyForm = false) {
    const name = String(row?.full_name ?? '').trim() || null;
    const users = await this.users.findByIds([row.operator_by, row.assistant_by]);
    const installation = processSnapshot(
      'installation',
      { ...row, status: row.status?.description ?? null },
      (id) => (id ? (users.get(id)?.full_name ?? null) : null),
    );
    // El servicio puede no existir todavía: lo que se sabe de él sale de la instalación.
    const service = {
      client: { full_name: name, identification: row.identification ?? null },
      address: row.address ?? null,
      complement: row.address_complement ?? null,
      mac: row.mac ?? null,
      type: row.type?.description ?? null,
      plan: row.plan ? { megas: row.plan.megas, type: row.plan.type } : null,
    };
    const flows = (template.buttons ?? []).flatMap((button, index) =>
      isFlow(button) && button.form_id ? [{ index, form_id: button.form_id, token: newFlowToken(button.form_id) }] : [],
    );
    const sent = await this.campaigns.sendDirect({ template: template._id.toHexString(), phone }, actorId, {
      data: { name, phone, installation, service },
      flow_tokens: Object.fromEntries(flows.map((flow) => [flow.index, flow.token])),
    });
    for (const flow of flows) {
      await this.forms
        .registerSent(
          { form_id: flow.form_id, flow_token: flow.token, phone: sent.to, product_id: sent.product_id, target_id: installationId, target_label: name, message_id: sent.message_id },
          'installation',
          actorId,
          anyForm,
        )
        .catch((error) => this.log.warn(`Formulario de la instalación ${installationId}: ${error.message}`));
    }
    return sent;
  }

  /** Aparta el envío antes de hacerlo (índice único por momento y proceso). Falso si ya salió o está saliendo. */
  private async claim(template: CampaignTemplateDoc, targetId: number, actorId: number): Promise<boolean> {
    const now = new Date();
    try {
      await this.mongo.templateAutoSends.updateOne(
        { event: EVENT, target_id: targetId, status: 'FAILED' } as Filter<TemplateAutoSendDoc>,
        {
          $set: { template_id: template._id, status: 'SENDING', error: null, message_id: null, update_at: now, update_by: actorId },
          $setOnInsert: { phone: null, name: null, create_at: now, create_by: actorId, delete_at: null },
        },
        { upsert: true },
      );
      return true;
    } catch (error) {
      if (error?.code === 11000) return false;
      throw error;
    }
  }

  private async save(targetId: number, changes: Partial<TemplateAutoSendDoc>): Promise<void> {
    await this.mongo.templateAutoSends.updateOne({ event: EVENT, target_id: targetId }, { $set: { ...changes, update_at: new Date() } });
  }

  private async ensureSendable(template: Awaited<ReturnType<TemplatesService['get']>>): Promise<void> {
    if (template.status !== 'APPROVED') throw new BadRequest('Meta todavía no ha aprobado la plantilla');
    const header = String(template.header_type ?? 'NONE').toUpperCase();
    if (!['NONE', 'TEXT', 'IMAGE'].includes(header)) throw new BadRequest('Las plantillas con documento o video no se pueden enviar desde la instalación');
    if (header === 'IMAGE' && !template.header_image) throw new BadRequest('Sube primero la imagen del encabezado');
    const external = template.variables.filter((variable) => variable.origin_type === 'request');
    if (external.length) throw new BadRequest(`Usa variables que envía otro sistema: ${external.map((variable) => variable.name).join(', ')}`);
    for (const button of (template.buttons ?? []).filter(isFlow)) {
      const form = button.form_id ? await this.mongo.whatsappForms.findOne({ _id: toObjectId(button.form_id), delete_at: null }) : null;
      if (form && form.status !== 'PUBLISHED') {
        throw new BadRequest(`El formulario "${form.name}" no está publicado: publícalo o pulsa "Actualizar desde Meta" en Formularios`);
      }
    }
  }
}
