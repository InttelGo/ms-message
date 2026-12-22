import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { callService } from './http-json';

export type ProcessKind = 'ticket' | 'work';

export interface ProcessPage {
  skip?: number;
  limit?: number;
  sort_by?: string;
  sort_order?: string;
}

/**
 * Procesos del cliente en ms-ticket (tickets) y ms-work (tareas). Las rutas son las mismas en los dos:
 * `/api/v1/{ticket|work}/service/{serviceId}` para listar, buscar y crear.
 */
@Injectable()
export class ProcessClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  list(kind: ProcessKind, serviceId: number, page: ProcessPage): Promise<unknown> {
    return callService(this.label(kind), `${this.base(kind)}/service/${serviceId}`, {
      query: { ...page },
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  search(kind: ProcessKind, serviceId: number, page: ProcessPage, filters: unknown[]): Promise<unknown> {
    return callService(this.label(kind), `${this.base(kind)}/service/${serviceId}/search`, {
      method: 'POST',
      query: { ...page },
      body: { filters },
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  create(kind: ProcessKind, serviceId: number, body: Record<string, unknown>, actorId: number): Promise<unknown> {
    return callService(this.label(kind), `${this.base(kind)}/service/${serviceId}`, {
      method: 'POST',
      body,
      headers: { 'X-User-Id': String(actorId) },
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  /** Observación en el ticket o la tarea, a nombre de `actorId`. */
  async addObservation(kind: ProcessKind, id: number, text: string, actorId: number): Promise<void> {
    const body = new FormData();
    body.set('content', text);
    await callService(this.label(kind), `${this.base(kind)}/${id}/observations`, {
      method: 'POST',
      body,
      headers: { 'X-User-Id': String(actorId) },
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  /** Catálogos de apoyo para los formularios (tipos, estados, orígenes). */
  select(kind: ProcessKind, catalog: 'types' | 'statuses' | 'origins'): Promise<unknown> {
    return callService(this.label(kind), `${this.base(kind)}/${catalog}/select`, {
      timeout_ms: this.config.services.timeout_ms,
    });
  }

  private base(kind: ProcessKind): string {
    return kind === 'ticket'
      ? `${this.config.services.ticket_url}/api/v1/ticket`
      : `${this.config.services.work_url}/api/v1/work`;
  }

  private label(kind: ProcessKind): string {
    return kind === 'ticket' ? 'ms-ticket' : 'ms-work';
  }
}
