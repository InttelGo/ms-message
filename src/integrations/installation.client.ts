import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { callService } from './http-json';

export interface InstallationSummary {
  id: number;
  identification: string | null;
  full_name: string | null;
  status: string | null;
}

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
