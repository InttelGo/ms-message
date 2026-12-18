import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import type { CampaignVariableDoc } from '../database/documents';
import { callService } from './http-json';

/** Servicios por consulta (ms-build y ms-pse aceptan hasta 5000). */
const BATCH = 1000;
const ZONE = 'America/Bogota';

interface LastBuild {
  service_id: number;
  build_id: number;
  build_at: string | null;
  create_at: string | null;
  value: number | string | null;
  total_value: number | string | null;
  status: string | null;
  method: string | null;
  electronic_number: number | null;
}

interface LastTransaction {
  service_id: number;
  transaction_id: number;
  reference: string | null;
  cus: string | null;
  status: string | null;
  value: number | string | null;
  service_value: number | string | null;
  bank_name: string | null;
  create_at: string | null;
  response_at: string | null;
  build_id: number | null;
  payer_name?: string | null;
  payer_identification?: string | null;
}

/** "$50.000"; vacío si no hay valor. */
export function money(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(number))}`;
}

/** "2026-12-10" → "10/12/2026" (sin zona horaria). */
export function day(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null;
}

/** "2026-12-10" → "diciembre de 2026". */
export function month(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})/.exec(String(value ?? ''));
  if (!match) return null;
  const name = new Intl.DateTimeFormat('es-CO', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
  return `${name} de ${match[1]}`;
}

/** Instante → "10/12/2026" en hora de Colombia. */
export function instantDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('es-CO', { timeZone: ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

/** Datos de la factura como los leen las variables (origin_field). */
export function buildSnapshot(row: LastBuild): Record<string, unknown> {
  return {
    id: row.build_id,
    electronic_number: row.electronic_number,
    date: day(row.build_at),
    month: month(row.build_at),
    created: instantDay(row.create_at),
    value: money(row.value),
    total: money(row.total_value),
    status: row.status,
    method: row.method,
  };
}

/** Datos de la transacción como los leen las variables (origin_field). Sin datos del pagador. */
export function transactionSnapshot(row: LastTransaction): Record<string, unknown> {
  return {
    id: row.transaction_id,
    reference: row.reference,
    cus: row.cus,
    status: row.status,
    value: money(row.value),
    service_value: money(row.service_value),
    bank: row.bank_name,
    date: instantDay(row.create_at),
    response_date: instantDay(row.response_at),
    build_id: row.build_id,
    payer_name: row.payer_name ?? null,
    payer_identification: row.payer_identification ?? null,
  };
}

/**
 * Última factura (ms-build) y última transacción (ms-pse) de cada servicio, para las variables de plantilla con
 * origen `build` o `transaction`. Si un servicio no responde, esas variables quedan con su valor por defecto.
 */
@Injectable()
export class PaymentClient {
  private readonly log = new Logger(PaymentClient.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /**
   * Agrega `build` y `transaction` a los datos de cada destinatario, solo si alguna variable los usa. Cambia `data`
   * en el sitio.
   */
  async attach(recipients: { service_id: number | null; data: Record<string, unknown> | null }[], variables: Pick<CampaignVariableDoc, 'origin_type'>[]): Promise<void> {
    const wantsBuild = variables.some((variable) => variable.origin_type === 'build');
    const wantsTransaction = variables.some((variable) => variable.origin_type === 'transaction');
    if (!wantsBuild && !wantsTransaction) return;
    const ids = [...new Set(recipients.map((recipient) => recipient.service_id).filter((id): id is number => Number.isInteger(id) && (id as number) > 0))];
    if (ids.length === 0) return;
    const [builds, transactions] = await Promise.all([
      wantsBuild ? this.last<LastBuild>('ms-build', this.config.services.build_url, '/api/v1/build/last-by-services', ids) : new Map<number, LastBuild>(),
      wantsTransaction
        ? this.last<LastTransaction>('ms-pse', this.config.services.pse_url, '/api/v1/pse/transactions/last-by-services', ids)
        : new Map<number, LastTransaction>(),
    ]);
    for (const recipient of recipients) {
      if (!recipient.service_id || !recipient.data) continue;
      const build = builds.get(recipient.service_id);
      const transaction = transactions.get(recipient.service_id);
      if (build) recipient.data.build = buildSnapshot(build);
      if (transaction) recipient.data.transaction = transactionSnapshot(transaction);
    }
  }

  private async last<T extends { service_id: number }>(name: string, baseUrl: string, path: string, ids: number[]): Promise<Map<number, T>> {
    const found = new Map<number, T>();
    if (!baseUrl) return found;
    try {
      for (let from = 0; from < ids.length; from += BATCH) {
        const rows = await callService<T[]>(name, `${baseUrl}${path}`, {
          method: 'POST',
          body: { service_ids: ids.slice(from, from + BATCH) },
          timeout_ms: this.config.services.timeout_ms,
        });
        for (const row of rows ?? []) found.set(Number(row.service_id), row);
      }
    } catch (error) {
      this.log.warn(`No se pudo consultar ${name} para las variables de plantilla: ${error.message}`);
    }
    return found;
  }
}
