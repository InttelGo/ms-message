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
function snapshot(service: ServiceSummary): Record<string, unknown> {
  return {
    id: service.id,
    code: service.code,
    account_number: service.account_number,
    address: service.address,
    complement: service.complement,
    installation_at: service.installation_at,
    status: service.status?.description ?? null,
    type: service.type?.description ?? null,
    plan: service.plan,
    neighborhood: service.board?.neighborhood?.description ?? null,
    client: service.client,
  };
}

/** Resuelve las categorías de una campaña en destinatarios únicos por teléfono. */
@Injectable()
export class AudienceService {
  constructor(
    private readonly services: ServiceClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async resolve(categories: CampaignCategoryDoc[]): Promise<AudienceMember[]> {
    const members = new Map<string, AudienceMember>();
    const countryCode = this.config.chat.country_code;
    const addService = (service: ServiceSummary) => {
      for (const phone of service.phones) {
        const waId = toWaId(phone.number, countryCode);
        if (!waId || members.has(waId)) continue;
        members.set(waId, {
          phone: waId,
          service_id: service.id,
          name: service.client?.full_name ?? null,
          data: { phone: waId, name: service.client?.full_name ?? null, service: snapshot(service) },
        });
      }
    };
    for (const category of categories) {
      if (category.service_ids?.length) {
        const found = await this.services.collect([{ column: 'id', operator: 'in', value: category.service_ids }]);
        found.forEach(addService);
      }
      if (category.filters?.length) {
        (await this.services.collect(category.filters)).forEach(addService);
      }
      for (const raw of category.phones ?? []) {
        const waId = toWaId(raw, countryCode);
        if (!waId || members.has(waId)) continue;
        members.set(waId, { phone: waId, service_id: null, name: null, data: { phone: waId, name: null, service: null } });
      }
    }
    return [...members.values()];
  }
}
