import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { callService } from './http-json';

export interface NotificationInput {
  groups: string[];
  event: string;
  /** Lo que se hizo: "ha redirigido la conversación de Juan Pérez al área Ventas". */
  action: string;
  /** Contenido de la acción (texto del mensaje). */
  content?: string | null;
  reference_type?: string;
  reference_id?: string | number | null;
  /** Quien hizo la acción: no recibe el push. */
  sender_id?: number | null;
  /** Si no viene, ms-notifications lo busca en ms-user con sender_id. */
  sender_name?: string | null;
  data?: Record<string, string>;
}

const BODY_MAX = 1000;

/**
 * Publica notificaciones push en ms-notifications (título "{quien} | {acción}", cuerpo con el contenido). No se espera la respuesta: si ms-notifications
 * falla o no está configurado, el flujo del chat sigue igual.
 */
@Injectable()
export class NotificationClient {
  private readonly log = new Logger(NotificationClient.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  notify(input: NotificationInput): void {
    const url = this.config.notifications.url;
    const groups = [...new Set(input.groups.map((group) => group.trim()).filter(Boolean))];
    if (!url || groups.length === 0) return;
    const content = input.content?.trim().replace(/\s+/g, ' ') || null;
    void callService('ms-notifications', `${url}/api/v1/notifications`, {
      method: 'POST',
      body: {
        groups,
        action: input.action,
        content: content && content.length > BODY_MAX ? `${content.slice(0, BODY_MAX - 1)}…` : content,
        source: 'ms-message',
        event: input.event,
        reference_type: input.reference_type ?? 'conversation',
        reference_id: input.reference_id == null ? null : String(input.reference_id),
        sender_id: input.sender_id ?? null,
        sender_name: input.sender_name ?? null,
        data: input.data,
      },
      timeout_ms: this.config.services.timeout_ms,
    }).catch((error) => this.log.warn(`No se pudo enviar la notificación ${input.event}: ${error.message}`));
  }
}
