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

  /** Cliente registrado (sin borrar) con esa cédula, o null. Lanza si ms-client no responde. */
  async findByIdentification(identification: string): Promise<ClientSummary | null> {
    const [client] = await this.search([{ column: 'identification', operator: 'equals', value: identification }], 1);
    return client ?? null;
  }

  /** Clientes registrados (sin borrar) con esos ids. Lanza si ms-client no responde. */
  async findByIds(ids: number[]): Promise<Map<number, ClientSummary>> {
    const found = new Map<number, ClientSummary>();
    for (let from = 0; from < ids.length; from += PAGE) {
      const clients = await this.search([{ column: 'id', operator: 'in', value: ids.slice(from, from + PAGE) }], PAGE);
      for (const client of clients) found.set(client.id, client);
    }
    return found;
  }

  private async search(filters: Record<string, unknown>[], limit: number): Promise<ClientSummary[]> {
    const data = await callService('ms-client', `${this.config.services.client_url}/api/v1/client/search`, {
      method: 'POST',
      query: { skip: 0, limit, sort_by: 'id', sort_order: 'asc' },
      body: { filters: [...filters, { column: 'deleteAt', operator: 'equals', value: null, logic: 'AND' }] },
      timeout_ms: this.config.services.timeout_ms,
    });
    return (data?.clients ?? []).map((node: any) => {
      const name = [node.name1, node.name2, node.lastname1, node.lastname2].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
      return { id: Number(node.id), identification: node.identification ?? null, full_name: name || null };
    });
  }
}
