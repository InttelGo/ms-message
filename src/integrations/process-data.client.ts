import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import type { CampaignVariableDoc } from '../database/documents';
import { callService } from './http-json';
import { instantDay } from './payment.client';
import { UserClient } from './user.client';

/** Por consulta (los `/latest` aceptan hasta 1000). */
const BATCH = 1000;

export const PROCESS_ORIGINS = ['installation', 'ticket', 'work'] as const;
export type ProcessOrigin = (typeof PROCESS_ORIGINS)[number];

export interface LastProcess {
  id: number;
  /** Solo instalaciones: se buscan por la cédula del cliente (no guardan el servicio). */
  identification?: string | null;
  full_name?: string | null;
  service_id?: number | null;
  status?: string | null;
  type?: string | null;
  address?: string | null;
  address_complement?: string | null;
  operator_by?: number | null;
  assistant_by?: number | null;
  installation_at?: string | null;
  files_at?: string | null;
  reserved_at?: string | null;
  end_at?: string | null;
  create_at?: string | null;
}

interface Recipient {
  service_id: number | null;
  data: Record<string, unknown> | null;
}

/** Instante → "8:30 a. m." en hora de Colombia; vacío a medianoche (se agendó solo el día). */
export function instantTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const hour = read('hour');
  const minute = read('minute');
  if (hour === 0 && minute === 0) return null;
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'a. m.' : 'p. m.'}`;
}

/** Datos del proceso como los leen las variables (origin_field). Sin observaciones: son notas internas. */
export function processSnapshot(origin: ProcessOrigin, row: LastProcess, userName: (id?: number | null) => string | null): Record<string, unknown> {
  const scheduled = origin === 'installation' ? row.installation_at : row.reserved_at;
  return {
    id: row.id,
    status: row.status ?? null,
    date: instantDay(scheduled),
    time: instantTime(scheduled),
    technician: userName(row.operator_by),
    assistant: userName(row.assistant_by),
    created: instantDay(row.create_at),
    ...(origin === 'installation'
      ? { full_name: row.full_name?.trim() || null, files_date: instantDay(row.files_at), address: row.address ?? null, address_complement: row.address_complement ?? null }
      : { type: row.type ?? null, end_date: instantDay(row.end_at) }),
  };
}

/**
 * Última instalación (ms-installation, por la cédula del cliente), último ticket (ms-ticket) y última tarea (ms-work)
 * de cada servicio, para las variables de plantilla con esos orígenes. Si un servicio no responde, esas variables
 * quedan con su valor por defecto.
 */
@Injectable()
export class ProcessDataClient {
  private readonly log = new Logger(ProcessDataClient.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly users: UserClient,
  ) {}

  /** Agrega `installation`, `ticket` y `work` a los datos de cada destinatario, solo los que usen las variables. */
  async attach(recipients: Recipient[], variables: Pick<CampaignVariableDoc, 'origin_type' | 'origin_field'>[]): Promise<void> {
    const wanted = PROCESS_ORIGINS.filter((origin) => variables.some((variable) => variable.origin_type === origin));
    if (wanted.length === 0) return;
    const found = await Promise.all(wanted.map((origin) => this.last(origin, recipients)));
    const wantsUsers = variables.some(
      (variable) => (wanted as string[]).includes(variable.origin_type) && ['technician', 'assistant'].includes(variable.origin_field ?? ''),
    );
    const rows = found.flatMap((map) => [...map.values()]);
    const users = wantsUsers ? await this.users.findByIds(rows.flatMap((row) => [row.operator_by, row.assistant_by])) : null;
    const userName = (id?: number | null) => (id ? (users?.get(id)?.full_name ?? null) : null);
    wanted.forEach((origin, index) => {
      for (const recipient of recipients) {
        const key = keyOf(origin, recipient);
        const row = key ? found[index].get(key) : undefined;
        if (row && recipient.data) recipient.data[origin] = processSnapshot(origin, row, userName);
      }
    });
  }

  private async last(origin: ProcessOrigin, recipients: Recipient[]): Promise<Map<string, LastProcess>> {
    const found = new Map<string, LastProcess>();
    const keys = [...new Set(recipients.map((recipient) => keyOf(origin, recipient)).filter((key): key is string => Boolean(key)))];
    const { installation_url, ticket_url, work_url } = this.config.services;
    const base = { installation: installation_url, ticket: ticket_url, work: work_url }[origin];
    try {
      for (let from = 0; from < keys.length; from += BATCH) {
        const batch = keys.slice(from, from + BATCH);
        const rows = await callService<LastProcess[]>(`ms-${origin}`, `${base}/api/v1/${origin}/latest`, {
          method: 'POST',
          body: origin === 'installation' ? { identifications: batch } : { service_ids: batch.map(Number) },
          timeout_ms: this.config.services.timeout_ms,
        });
        for (const row of rows ?? []) {
          const key = String((origin === 'installation' ? row.identification : row.service_id) ?? '').trim();
          if (key) found.set(key, row);
        }
      }
    } catch (error) {
      this.log.warn(`No se pudo consultar ms-${origin} para las variables de plantilla: ${error.message}`);
    }
    return found;
  }
}

/** Con qué se busca el proceso del destinatario: la cédula del cliente (instalación) o el servicio. */
function keyOf(origin: ProcessOrigin, recipient: Recipient): string | null {
  if (origin === 'installation') {
    return String((recipient.data as any)?.service?.client?.identification ?? '').trim() || null;
  }
  return recipient.service_id && recipient.service_id > 0 ? String(recipient.service_id) : null;
}
