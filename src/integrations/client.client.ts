import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { callService } from './http-json';

const PAGE = 1000;

export interface ClientSummary {
  id: number;
  identification: string | null;
  full_name: string | null;
}

/** Clientes de ms-client. */
@Injectable()
export class ClientClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Clientes registrados (sin borrar) con esos ids. Lanza si ms-client no responde. */
  async findByIds(ids: number[]): Promise<Map<number, ClientSummary>> {
    const found = new Map<number, ClientSummary>();
    for (let from = 0; from < ids.length; from += PAGE) {
      const data = await callService('ms-client', `${this.config.services.client_url}/api/v1/client/search`, {
        method: 'POST',
        query: { skip: 0, limit: PAGE, sort_by: 'id', sort_order: 'asc' },
        body: {
          filters: [
            { column: 'id', operator: 'in', value: ids.slice(from, from + PAGE) },
            { column: 'deleteAt', operator: 'equals', value: null, logic: 'AND' },
          ],
        },
        timeout_ms: this.config.services.timeout_ms,
      });
      for (const node of data?.clients ?? []) {
        const name = [node.name1, node.name2, node.lastname1, node.lastname2].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
        found.set(Number(node.id), { id: Number(node.id), identification: node.identification ?? null, full_name: name || null });
      }
    }
    return found;
  }
}
