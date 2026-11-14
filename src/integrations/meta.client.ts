import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { ApiException, BadGateway } from '../common/exceptions';

const MAX_BUTTONS = 3;
const MAX_BUTTON_TITLE = 20;
const MAX_INTERACTIVE_BODY = 1024;
const VALID_BUTTON_ID = /^[a-zA-Z0-9_-]{1,256}$/;

export interface ReplyButton {
  id: string;
  title: string;
}

export interface MediaDownload {
  body: ReadableStream<Uint8Array>;
  content_type: string;
  content_length: string | null;
  file_name: string;
}

/** WhatsApp Cloud API (Graph de Meta): mensajes, multimedia y plantillas. */
@Injectable()
export class MetaClient {
  private readonly log = new Logger(MetaClient.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get configured(): boolean {
    return Boolean(this.config.meta.token && this.config.meta.number_id);
  }

  /** Envía un mensaje (payload de la Cloud API sin `messaging_product`). Devuelve el wamid. */
  async send(payload: Record<string, unknown>): Promise<string> {
    const data = await this.request(`/${this.numberId()}/messages`, {
      method: 'POST',
      json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
    });
    const id = data?.messages?.[0]?.id;
    if (!id) throw new BadGateway('WhatsApp no devolvió el id del mensaje');
    return id;
  }

  sendText(to: string, body: string): Promise<string> {
    return this.send({ to, type: 'text', text: { body, preview_url: true } });
  }

  /** Mensaje con botones de respuesta; sin botones válidos sale como texto. */
  sendButtons(to: string, body: string, actions: ReplyButton[]): Promise<string> {
    const buttons = buildReplyButtons(actions);
    if (buttons.length === 0) return this.sendText(to, body);
    const text = String(body || '').replace(/\*/g, '').trim() || 'Selecciona una opción:';
    return this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: text.slice(0, MAX_INTERACTIVE_BODY) },
        action: { buttons: buttons.map((button) => ({ type: 'reply', reply: button })) },
      },
    });
  }

  /** Marca como leído en WhatsApp un mensaje del cliente (doble check azul). */
  async markRead(messageId: string): Promise<void> {
    await this.request(`/${this.numberId()}/messages`, {
      method: 'POST',
      json: { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
    });
  }

  async uploadMedia(file: { buffer: Buffer; mimetype: string; originalname: string }): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', file.mimetype);
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
    const data = await this.request(`/${this.numberId()}/media`, { method: 'POST', form });
    if (!data?.id) throw new BadGateway('WhatsApp no devolvió el id del archivo');
    return String(data.id);
  }

  /** Descarga un archivo de Meta. Meta borra los archivos con el tiempo: entonces responde 410. */
  async downloadMedia(mediaId: string): Promise<MediaDownload> {
    let info: any;
    try {
      info = await this.request(`/${encodeURIComponent(mediaId)}`, { method: 'GET' });
    } catch (error) {
      if (error instanceof ApiException && error.getStatus() === 400 && /does not exist|nonexisting|unsupported get/i.test(error.message)) {
        throw new ApiException(
          410,
          'MEDIA_EXPIRED',
          'El archivo ya no está disponible. Meta elimina los archivos multimedia después de un tiempo; pide que lo reenvíen.',
        );
      }
      throw error;
    }
    if (!info?.url) throw new BadGateway('WhatsApp no devolvió una URL para el archivo');
    let response: Response;
    try {
      response = await fetch(info.url, {
        headers: { Authorization: `Bearer ${this.config.meta.token}` },
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new BadGateway('No se pudo descargar el archivo desde WhatsApp');
    }
    if (!response.ok || !response.body) {
      throw new BadGateway('No se pudo descargar el archivo desde WhatsApp');
    }
    const disposition = response.headers.get('content-disposition') ?? '';
    const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
    return {
      body: response.body,
      content_type: response.headers.get('content-type') ?? info.mime_type ?? 'application/octet-stream',
      content_length: response.headers.get('content-length'),
      file_name: match?.[1]?.replace(/['"]/g, '') || mediaId,
    };
  }

  /** Plantillas de la cuenta de WhatsApp Business (todas las páginas). */
  async listTemplates(): Promise<any[]> {
    const templates: any[] = [];
    let path: string | null = `/${this.wabaId()}/message_templates?limit=100`;
    for (let page = 0; path && page < 20; page++) {
      const data = await this.request(path, { method: 'GET' });
      templates.push(...(data?.data ?? []));
      const next: string | undefined = data?.paging?.next;
      path = next ? next.replace(this.config.meta.graph_url, '') : null;
    }
    return templates;
  }

  /** Envía la plantilla a revisión de Meta. Devuelve `{ id, status, category }`. */
  createTemplate(body: Record<string, unknown>): Promise<any> {
    return this.request(`/${this.wabaId()}/message_templates`, { method: 'POST', json: body });
  }

  private numberId(): string {
    if (!this.configured) {
      throw new ApiException(503, 'META_NOT_CONFIGURED', 'La integración con WhatsApp no está configurada (META_TOKEN, META_NUMBER_ID)');
    }
    return this.config.meta.number_id;
  }

  private wabaId(): string {
    if (!this.config.meta.token || !this.config.meta.waba_id) {
      throw new ApiException(503, 'META_NOT_CONFIGURED', 'Falta META_WABA_ID para administrar plantillas');
    }
    return this.config.meta.waba_id;
  }

  private async request(path: string, options: { method: string; json?: unknown; form?: FormData }): Promise<any> {
    const url = path.startsWith('http') ? path : `${this.config.meta.graph_url}${path}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method,
        headers: {
          Authorization: `Bearer ${this.config.meta.token}`,
          ...(options.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.form ?? (options.json !== undefined ? JSON.stringify(options.json) : undefined),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new BadGateway('WhatsApp (Meta) no responde');
    }
    const data = await response.json().catch(() => null);
    if (response.ok && !data?.error) return data;
    const message: string = data?.error?.error_user_msg || data?.error?.message || 'Error de WhatsApp';
    this.log.warn(`Meta ${options.method} ${path.split('?')[0]} → ${response.status}: ${message}`);
    if (response.status === 401 || data?.error?.code === 190) {
      throw new ApiException(503, 'META_AUTH_ERROR', 'Error de autenticación con WhatsApp. Revisa META_TOKEN.');
    }
    if (response.status >= 400 && response.status < 500) {
      throw new ApiException(response.status === 404 ? 404 : 400, 'META_ERROR', message, { meta_code: data?.error?.code ?? null });
    }
    throw new BadGateway(message);
  }
}

/** Botones válidos para WhatsApp: id `[a-zA-Z0-9_-]`, título ≤ 20, sin repetidos, máximo 3. */
export function buildReplyButtons(actions: { id?: string; title?: string; label?: string }[]): ReplyButton[] {
  const ids = new Set<string>();
  const titles = new Set<string>();
  const buttons: ReplyButton[] = [];
  for (const action of Array.isArray(actions) ? actions : []) {
    const id = String(action?.id ?? '').trim();
    const title = String(action?.title ?? action?.label ?? '').trim().slice(0, MAX_BUTTON_TITLE);
    if (!id || !title || !VALID_BUTTON_ID.test(id)) continue;
    if (ids.has(id) || titles.has(title.toLowerCase())) continue;
    ids.add(id);
    titles.add(title.toLowerCase());
    buttons.push({ id, title });
    if (buttons.length >= MAX_BUTTONS) break;
  }
  return buttons;
}
