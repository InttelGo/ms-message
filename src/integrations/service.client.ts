import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BadGateway, BadRequest } from '../common/exceptions';
import { callService } from './http-json';
import { phoneVariants } from './phone';

const PAGE = 1000;
/** Tope de servicios de un filtro: solo evita traer una base desbordada. */
const MAX_SERVICES = 50_000;
const PARALLEL_PAGES = 3;

export interface ServiceSummary {
  id: number;
  code: string | null;
  account_number: number | null;
  address: string | null;
  complement: string | null;
  mac: string | null;
  installation_at: string | null;
  status_id: number | null;
  status: { id: number; description: string | null } | null;
  type_id: number | null;
  type: { id: number; description: string | null } | null;
  plan: { id: number; megas: number | null; type: string | null } | null;
  client_id: number | null;
  client: { id: number | null; identification: string | null; full_name: string | null } | null;
  board: { id: number; port: number | null; ip: string | null; neighborhood: { id: number; description: string | null; prefijo: string | null } | null } | null;
  phones: { id: number | null; number: string }[];
}

/** Servicios (y su cliente y teléfonos) de ms-service. */
@Injectable()
export class ServiceClient {
  private readonly log = new Logger(ServiceClient.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Servicios que tienen ese teléfono (wa_id con o sin indicativo). Lanza si ms-service no responde. */
  async findByPhone(waId: string): Promise<ServiceSummary[]> {
    const variants = phoneVariants(waId, this.config.chat.country_code);
    if (variants.length === 0) return [];
    const data = await this.search([{ column: 'number', operator: 'in', value: variants }], 0, 50, 'desc');
    return (data?.services ?? []).map(toService);
  }

  /** Servicios por id. Si ms-service no responde devuelve vacío (no tumba la consulta). */
  async findByIds(ids: number[]): Promise<Map<number, ServiceSummary>> {
    const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
    const found = new Map<number, ServiceSummary>();
    if (unique.length === 0) return found;
    try {
      for (let from = 0; from < unique.length; from += PAGE) {
        const chunk = unique.slice(from, from + PAGE);
        const data = await this.search([{ column: 'id', operator: 'in', value: chunk }], 0, PAGE, 'asc');
        for (const node of data?.services ?? []) {
          if (node?.id != null) found.set(Number(node.id), toService(node));
        }
      }
    } catch (error) {
      this.log.warn(`No se pudo cargar la información del servicio: ${error.message}`);
    }
    return found;
  }

  async findById(id: number | null | undefined): Promise<ServiceSummary | null> {
    if (!id) return null;
    return (await this.findByIds([id])).get(id) ?? null;
  }

  /** Todos los servicios sin eliminar que cumplen los filtros (audiencias de campañas). Lanza si ms-service no responde. */
  async collect(filters: unknown[]): Promise<ServiceSummary[]> {
    const first = await this.search(filters, 0, PAGE, 'asc');
    const rows: any[] = [...(first?.services ?? [])];
    if (!first?.hasMore && !first?.has_more) return rows.map(toService);
    const total = Number(first.total);
    if (!Number.isFinite(total)) throw new BadGateway('ms-service no dijo cuántos servicios cumplen el filtro');
    if (total > MAX_SERVICES) {
      throw new BadRequest(`La audiencia tiene ${total} servicios y el máximo es ${MAX_SERVICES}; usa filtros más específicos`);
    }
    // Las demás páginas, de a pocas a la vez para no cargar a ms-service.
    const skips: number[] = [];
    for (let skip = PAGE; skip < total; skip += PAGE) skips.push(skip);
    for (let from = 0; from < skips.length; from += PARALLEL_PAGES) {
      const pages = await Promise.all(skips.slice(from, from + PARALLEL_PAGES).map((skip) => this.search(filters, skip, PAGE, 'asc')));
      pages.forEach((page) => rows.push(...(page?.services ?? [])));
    }
    return rows.map(toService);
  }

  /** Todos los servicios cuya columna (`id` o `client_id`) está en la lista, por tandas. Lanza si ms-service no responde. */
  async collectIn(column: 'id' | 'client_id', ids: number[]): Promise<ServiceSummary[]> {
    const services: ServiceSummary[] = [];
    for (let from = 0; from < ids.length; from += PAGE) {
      services.push(...(await this.collect([{ column, operator: 'in', value: ids.slice(from, from + PAGE) }])));
    }
    return services;
  }

  /** Primeros `limit` servicios que cumplen los filtros (muestras, p. ej. la vista previa de una campaña). */
  async sample(filters: unknown[], limit: number): Promise<ServiceSummary[]> {
    const data = await this.search(filters, 0, Math.max(1, Math.min(limit, PAGE)), 'asc');
    return (data?.services ?? []).map(toService);
  }

  private search(filters: unknown[], skip: number, limit: number, order: 'asc' | 'desc'): Promise<any> {
    return callService('ms-service', `${this.config.services.service_url}/api/v1/service/search`, {
      method: 'POST',
      query: { skip, limit, sort_by: 'id', sort_order: order, with_deleted: false },
      body: { filters },
      timeout_ms: this.config.services.timeout_ms,
    });
  }
}

const text = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result ? result : null;
};

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Código de cuenta como lo muestra el App: puerto + prefijo del barrio + número en 4 dígitos (1C0050). */
export function accountCode(port: number | null, prefix: string | null, accountNumber: number | null): string | null {
  if (port === null || !prefix || accountNumber === null) return null;
  return `${port}${prefix.toUpperCase()}${String(accountNumber).padStart(4, '0')}`;
}

export function toService(node: any): ServiceSummary {
  const board = node?.board?.id != null ? node.board : null;
  const hood = board?.neighborhood?.id != null ? board.neighborhood : null;
  const accountNumber = num(node?.account_number);
  const statusId = num(node?.status_id ?? node?.status?.id);
  const typeId = num(node?.type_id ?? node?.type?.id);
  const planId = num(node?.plan_id ?? node?.plan?.id);
  const clientId = num(node?.client_id ?? node?.client?.id);
  return {
    id: Number(node.id),
    code: accountCode(num(board?.port), text(hood?.prefijo), accountNumber),
    account_number: accountNumber,
    address: text(node?.address),
    complement: text(node?.complement),
    mac: text(node?.mac),
    installation_at: text(node?.installation_at)?.slice(0, 10) ?? null,
    status_id: statusId,
    status: statusId === null ? null : { id: statusId, description: text(node?.status?.description) },
    type_id: typeId,
    type: typeId === null ? null : { id: typeId, description: text(node?.type?.description) },
    plan: planId === null ? null : { id: planId, megas: num(node?.plan?.megas), type: text(node?.plan?.type) },
    client_id: clientId,
    client:
      node?.client && typeof node.client === 'object'
        ? { id: clientId, identification: text(node.client.identification), full_name: text(node.client.full_name) }
        : null,
    board: board
      ? {
          id: Number(board.id),
          port: num(board.port),
          ip: text(board.ip),
          neighborhood: hood ? { id: Number(hood.id), description: text(hood.description), prefijo: text(hood.prefijo) } : null,
        }
      : null,
    phones: (Array.isArray(node?.phones) ? node.phones : [])
      .filter((phone: any) => text(phone?.number ?? phone) && !phone?.delete_at)
      .map((phone: any) => ({ id: num(phone?.id), number: String(phone?.number ?? phone).trim() })),
  };
}
