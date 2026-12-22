import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { callService } from './http-json';
import { digits } from './phone';

export interface InstallationSummary {
  id: number;
  identification: string | null;
  full_name: string | null;
  status: string | null;
}

/** Estados desde que el técnico termina en campo (nombres de ms-installation). */
const FINISHED_STATUSES = ['PENDIENTE APROBACION', 'FINALIZADA'];

/** Instalaciones de ms-installation: para asociar la respuesta de un formulario de WhatsApp. */
@Injectable()
export class InstallationClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** La instalación con ese id, o null si no existe. Lanza si ms-installation no responde. */
  async findById(id: number): Promise<InstallationSummary | null> {
    try {
      const data = await callService<any>('ms-installation', `${this.base()}/${id}`, { timeout_ms: this.config.services.timeout_ms });
      return data ? toSummary(data) : null;
    } catch (error) {
      if (error?.getStatus?.() === 404) return null;
      throw error;
    }
  }

  /** La instalación completa como la da ms-installation. Lanza si no existe o no responde. */
  detail(id: number): Promise<any> {
    return callService<any>('ms-installation', `${this.base()}/${id}`, { timeout_ms: this.config.services.timeout_ms });
  }

  /**
   * Última instalación con esa cédula (la que ms-installation guarda en `identification`), o null si el cliente
   * todavía no tiene instalación.
   */
  async latestByIdentification(identification: string): Promise<InstallationSummary | null> {
    const rows = await callService<any[]>('ms-installation', `${this.base()}/latest`, {
      method: 'POST',
      body: { identifications: [identification] },
      timeout_ms: this.config.services.timeout_ms,
    });
    const row = (rows ?? []).find((item) => item?.id != null);
    return row ? { id: Number(row.id), identification: row.identification ?? identification, full_name: null, status: null } : null;
  }

  /** Última instalación que el técnico ya finalizó con esa cédula, o null. */
  lastFinishedByIdentification(identification: string): Promise<InstallationSummary | null> {
    return this.lastFinished([{ column: 'identification', operator: 'equals', value: identification }]);
  }

  /** Última instalación finalizada por el técnico con ese teléfono y con movimiento desde `since`, o null. */
  async lastFinishedByPhone(waId: string, since: Date): Promise<InstallationSummary | null> {
    const full = digits(waId);
    const code = this.config.chat.country_code;
    const local = code && full.startsWith(code) && full.length > code.length + 6 ? full.slice(code.length) : full;
    if (local.length < 7) return null;
    return this.lastFinished([
      { column: 'phones', operator: 'contains', value: local },
      { column: 'update_at', operator: 'greaterThanOrEqual', value: since.toISOString(), logic: 'AND' },
    ]);
  }

  private async lastFinished(filters: Record<string, unknown>[]): Promise<InstallationSummary | null> {
    const data = await callService<any>('ms-installation', `${this.base()}/search`, {
      method: 'POST',
      query: { skip: 0, limit: 1, sort_by: 'id', sort_order: 'desc' },
      body: { validAddress: false, filters: [...filters, { column: 'status.description', operator: 'in', value: FINISHED_STATUSES, logic: 'AND' }] },
      timeout_ms: this.config.services.timeout_ms,
    });
    const row = data?.installations?.[0];
    return row?.id != null ? toSummary(row) : null;
  }

  /** Observación en la instalación, a nombre de `actorId`. */
  async addObservation(id: number, text: string, actorId: number): Promise<void> {
    const body = new FormData();
    body.set('description', text);
    await callService('ms-installation', `${this.base()}/${id}/observations`, {
      method: 'POST',
      body,
      headers: { 'X-User-Id': String(actorId) },
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  private base(): string {
    return `${this.config.services.installation_url}/api/v1/installation`;
  }
}

function toSummary(data: any): InstallationSummary {
  const name = [data.first_name ?? data.name, data.last_name].filter(Boolean).join(' ').trim();
  return {
    id: Number(data.id),
    identification: data.identification != null ? String(data.identification) : null,
    full_name: data.full_name ?? (name || null),
    status: data.status?.description ?? data.status_description ?? null,
  };
}
