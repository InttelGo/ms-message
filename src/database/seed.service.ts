import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { AUTO_MESSAGE_DEFAULTS } from '../bot/auto-message-keys';
import { MongoService } from './mongo.service';
import { QUICK_RESPONSES } from './quick-responses.seed';
import { FLOWS } from './flows.seed';
import { CAMPAIGN_VARIABLES } from './campaign-variables.seed';
import { FORMS } from './forms.seed';
import { campaignTemplates } from './campaign-templates.seed';
import { prepareGraphForSave } from '../flows/flow-graph';

/**
 * Áreas de la base actual, con sus ids fijos: las conversaciones y los flujos las referencian por id y el App usa
 * la general (665f…0001) como área por defecto en sus rutas.
 */
const AREAS = [
  { id: '665f00000000000000000001', key: 'general', name: 'General' },
  { id: '665f00000000000000000002', key: 'ventas', name: 'Ventas' },
  { id: '665f00000000000000000003', key: 'soporte', name: 'Soporte' },
  { id: '665f00000000000000000004', key: 'facturacion', name: 'Facturación' },
  { id: '665f00000000000000000005', key: 'traslado', name: 'Traslados' },
  { id: '665f00000000000000000006', key: 'instalacion', name: 'Instalaciones' },
  { id: '665f00000000000000000007', key: 'cambio-plan', name: 'Cambios de plan' },
  { id: '665f00000000000000000008', key: 'lk-pago', name: 'Link de Pago' },
  { id: '665f00000000000000000009', key: 'lk-pago-lk', name: 'Link de pago LK' },
  { id: '665f00000000000000000010', key: 'pqr', name: 'PQR' },
  { id: '665f00000000000000000011', key: 'cesion-contrato', name: 'Cesiones de contrato' },
  { id: '665f00000000000000000012', key: 'compromiso', name: 'Compromisos' },
  { id: '665f00000000000000000013', key: 'cambio-fecha', name: 'Cambios de fecha' },
  { id: '665f00000000000000000014', key: 'reconexion', name: 'Reconexiones' },
  { id: '665f00000000000000000015', key: 'retencion', name: 'Retencion' },
  { id: '665f00000000000000000016', key: 'mora', name: 'Moras' },
  { id: '665f00000000000000000017', key: 'nuplin', name: 'Nuplin' },
  { id: '665f00000000000000000018', key: 'retiros', name: 'Retiros' },
  { id: '665f00000000000000000019', key: 'publicidad', name: 'Publicidades' },
  { id: '665f00000000000000000020', key: 'premio', name: 'Premios' },
  { id: '665f00000000000000000021', key: 'no-cobertura', name: 'No cobertura' },
];

/**
 * Con APP_SEED=true crea las áreas, los mensajes automáticos que el bot necesita y las respuestas rápidas de los
 * asesores y las plantillas de WhatsApp, si no existen. Lo que ya existe no se toca (un asesor pudo editar su respuesta).
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly log = new Logger(SeedService.name);

  constructor(
    private readonly mongo: MongoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.seed) return;
    const now = new Date();
    let created = 0;
    for (const area of AREAS) {
      // Por id: si ese id ya existe (aunque tenga otra llave) no se toca, solo se avisa.
      const existing = await this.mongo.areas.findOne({ _id: new ObjectId(area.id) });
      if (existing) {
        if (existing.key !== area.key) {
          this.log.warn(`Siembra: el área ${area.id} es "${existing.key}" y se esperaba "${area.key}"; no se modifica`);
        }
        continue;
      }
      if (await this.mongo.areas.findOne({ key: area.key })) {
        this.log.warn(`Siembra: ya existe un área "${area.key}" con otro id; no se crea ${area.id}`);
        continue;
      }
      await this.mongo.areas.insertOne({
        _id: new ObjectId(area.id),
        key: area.key,
        name: area.name,
        create_at: now,
        create_by: null,
        update_at: null,
        update_by: null,
        delete_at: null,
      });
      created += 1;
    }
    for (const message of AUTO_MESSAGE_DEFAULTS) {
      const result = await this.mongo.autoMessages.updateOne(
        { key: message.key },
        {
          $setOnInsert: {
            key: message.key,
            title: message.title,
            icon: message.icon,
            content: message.content,
            actions: message.actions,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    // Variables de campaña con los datos del servicio y de su cliente (no se tocan las que ya existen por nombre).
    for (const variable of CAMPAIGN_VARIABLES) {
      const result = await this.mongo.campaignVariables.updateOne(
        { name: variable.name, delete_at: null },
        {
          $setOnInsert: {
            component: 'body',
            position: 0,
            origin_type: variable.origin_type ?? 'service',
            origin_field: variable.origin_field,
            default_value: variable.default_value,
            description: variable.description,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    // Plantillas de WhatsApp (por nombre e idioma; las que ya existen no se tocan). Van después de las variables.
    for (const template of campaignTemplates(this.config.seed_verification_url)) {
      const variable_ids: ObjectId[] = [];
      for (const name of template.variables) {
        const variable = await this.mongo.campaignVariables.findOne({ name, delete_at: null });
        if (variable) variable_ids.push(variable._id);
        else this.log.warn(`Siembra: la plantilla ${template.name} usa la variable "${name}", que no existe`);
      }
      const result = await this.mongo.campaignTemplates.updateOne(
        { name: template.name, language: template.language },
        {
          $setOnInsert: {
            name: template.name,
            language: template.language,
            meta_template_id: null,
            category: template.category,
            status: template.status,
            rejection_reason: null,
            header_type: template.header_type,
            header_text: template.header_text,
            body_text: template.body_text,
            footer_text: template.footer_text,
            buttons: template.buttons,
            variable_ids,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    for (const flow of FLOWS) {
      const result = await this.mongo.flows.updateOne(
        { key: flow.key },
        {
          $setOnInsert: {
            key: flow.key,
            name: flow.name,
            description: flow.description ?? null,
            active: flow.active ?? true,
            entry_message_key: flow.entry_message_key,
            regex_key: flow.regex_key,
            graph: prepareGraphForSave(flow.graph).graph,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    // Formularios de WhatsApp (por nombre, también los eliminados: el que se borró no vuelve a aparecer).
    for (const form of FORMS) {
      const { name, ...content } = form;
      const result = await this.mongo.whatsappForms.updateOne(
        { name },
        {
          $setOnInsert: {
            ...content,
            meta_flow_id: null,
            status: 'LOCAL',
            validation_errors: [],
            preview_url: null,
            published_at: null,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    const quick = await this.mongo.quickResponses.bulkWrite(
      QUICK_RESPONSES.map((item) => ({
        updateOne: {
          filter: { user_id: item.user_id, key: item.key, delete_at: null },
          update: {
            $setOnInsert: {
              user_id: item.user_id,
              key: item.key,
              content: item.content,
              active: item.active,
              create_at: now,
              create_by: null,
              update_at: null,
              update_by: null,
              delete_at: null,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    created += quick.upsertedCount;
    if (created > 0) {
      this.log.log(`Siembra: ${created} registro(s) creados`);
    }
  }
}
