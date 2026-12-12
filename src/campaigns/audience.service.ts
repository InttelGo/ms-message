import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import type { CampaignCategoryDoc } from '../database/documents';
import { toWaId } from '../integrations/phone';
import { ServiceClient, ServiceSummary } from '../integrations/service.client';

export interface AudienceMember {
  phone: string;
  service_id: number | null;
  name: string | null;
  data: Record<string, unknown>;
}

/** Datos del servicio que quedan en el destinatario para llenar las variables. */
export function snapshot(service: ServiceSummary): Record<string, unknown> {
  return {
    id: service.id,
    code: service.code,
    account_number: service.account_number,
    address: service.address,
    complement: service.complement,
    mac: service.mac,
    installation_at: service.installation_at,
    status: service.status?.description ?? null,
    type: service.type?.description ?? null,
    plan: service.plan,
    neighborhood: service.board?.neighborhood?.description ?? null,
    client: service.client,
  };
}

/**
 * Resuelve las categorías de una campaña en destinatarios únicos por teléfono. Los envíos masivos solo van a los
 * teléfonos de los servicios (por id, por cliente o por filtros de ms-service): los teléfonos sueltos de categorías viejas se ignoran.
 */
@Injectable()
export class AudienceService {
  constructor(
    private readonly services: ServiceClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async resolve(categories: CampaignCategoryDoc[]): Promise<AudienceMember[]> {
    const members = new Map<string, AudienceMember>();
    for (const category of categories) {
      if (category.service_ids?.length) {
        const found = await this.services.collectIn('id', category.service_ids);
        found.forEach((service) => this.add(members, service));
      }
      if (category.client_ids?.length) {
        (await this.services.collectIn('client_id', category.client_ids)).forEach((service) => this.add(members, service));
      }
      if (category.filters?.length) {
        (await this.services.collect(category.filters)).forEach((service) => this.add(members, service));
      }
    }
    return [...members.values()];
  }

  /** Primer destinatario de las categorías sin traer toda la audiencia (vista previa). */
  async sample(categories: CampaignCategoryDoc[]): Promise<AudienceMember | null> {
    const members = new Map<string, AudienceMember>();
    for (const category of categories) {
      if (category.service_ids?.length) {
        const found = await this.services.sample([{ column: 'id', operator: 'in', value: category.service_ids.slice(0, 50) }], 50);
        found.forEach((service) => this.add(members, service));
      }
      if (members.size === 0 && category.client_ids?.length) {
        const found = await this.services.sample([{ column: 'client_id', operator: 'in', value: category.client_ids.slice(0, 50) }], 50);
        found.forEach((service) => this.add(members, service));
      }
      if (members.size === 0 && category.filters?.length) {
        (await this.services.sample(category.filters, 20)).forEach((service) => this.add(members, service));
      }
      if (members.size > 0) break;
    }
    return members.values().next().value ?? null;
  }

  private add(members: Map<string, AudienceMember>, service: ServiceSummary): void {
    for (const phone of service.phones) {
      const waId = toWaId(phone.number, this.config.chat.country_code);
      if (!waId || members.has(waId)) continue;
      members.set(waId, {
        phone: waId,
        service_id: service.id,
        name: service.client?.full_name ?? null,
        data: { phone: waId, name: service.client?.full_name ?? null, service: snapshot(service) },
      });
    }
  }
}
