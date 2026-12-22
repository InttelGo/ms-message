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

const PHONE_FIELDS = 'id,display_phone_number,verified_name,quality_rating,status,name_status,code_verification_status,platform_type';

export interface MetaPhoneNumber {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  status?: string;
  name_status?: string;
  code_verification_status?: string;
  platform_type?: string;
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

  /** Hay token de acceso. El número que envía lo pone cada producto (o META_NUMBER_ID si no se indica). */
  get configured(): boolean {
    return Boolean(this.config.meta.token);
  }

  /**
   * Envía un mensaje (payload de la Cloud API sin `messaging_product`) desde el número `from`
   * (phone_number_id del producto). Devuelve el wamid.
   */
  async send(payload: Record<string, unknown>, from?: string | null): Promise<string> {
    const data = await this.request(`/${this.numberId(from)}/messages`, {
      method: 'POST',
      json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
    });
    const id = data?.messages?.[0]?.id;
    if (!id) throw new BadGateway('WhatsApp no devolvió el id del mensaje');
    return id;
  }

  sendText(to: string, body: string, from?: string | null): Promise<string> {
    return this.send({ to, type: 'text', text: { body, preview_url: true } }, from);
  }

  /** Mensaje con botones de respuesta; sin botones válidos sale como texto. */
  sendButtons(to: string, body: string, actions: ReplyButton[], from?: string | null): Promise<string> {
    const buttons = buildReplyButtons(actions);
    if (buttons.length === 0) return this.sendText(to, body, from);
    const text = String(body || '').replace(/\*/g, '').trim() || 'Selecciona una opción:';
    return this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: text.slice(0, MAX_INTERACTIVE_BODY) },
        action: { buttons: buttons.map((button) => ({ type: 'reply', reply: button })) },
      },
    }, from);
  }

  /** Mensaje con un botón que abre un link (cta_url). WhatsApp permite un solo botón de este tipo. */
  sendCtaUrl(to: string, body: string, title: string, url: string, from?: string | null): Promise<string> {
    const text = String(body || '').trim() || title;
    return this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'cta_url',
        body: { text: text.slice(0, MAX_INTERACTIVE_BODY) },
        action: { name: 'cta_url', parameters: { display_text: title.slice(0, MAX_BUTTON_TITLE), url } },
      },
    }, from);
  }

  /** Marca como leído en WhatsApp un mensaje del cliente (doble check azul). */
  async markRead(messageId: string, from?: string | null): Promise<void> {
    await this.request(`/${this.numberId(from)}/messages`, {
      method: 'POST',
      json: { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
    });
  }

  async uploadMedia(file: { buffer: Buffer; mimetype: string; originalname: string }, from?: string | null): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', file.mimetype);
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
    const data = await this.request(`/${this.numberId(from)}/media`, { method: 'POST', form });
    if (!data?.id) throw new BadGateway('WhatsApp no devolvió el id del archivo');
    return String(data.id);
  }

  /**
   * Sube un archivo con la API de subida reanudable de la app (META_APP_ID) y devuelve el handle que pide
   * Meta como ejemplo (`header_handle`) al crear una plantilla con encabezado de imagen.
   */
  async uploadTemplateExample(file: { buffer: Buffer; mimetype: string; name: string }): Promise<string> {
    const appId = this.config.meta.app_id?.trim();
    if (!this.configured || !appId) {
      throw new ApiException(503, 'META_NOT_CONFIGURED', 'Falta META_APP_ID para subir la imagen de ejemplo de la plantilla');
    }
    const params = new URLSearchParams({ file_name: file.name, file_length: String(file.buffer.length), file_type: file.mimetype });
    const session = await this.request(`/${encodeURIComponent(appId)}/uploads?${params}`, { method: 'POST' });
    if (!session?.id) throw new BadGateway('Meta no abrió la subida del archivo');
    let response: Response;
    try {
      response = await fetch(`${this.config.meta.graph_url}/${session.id}`, {
        method: 'POST',
        headers: { Authorization: `OAuth ${this.config.meta.token}`, file_offset: '0' },
        body: new Uint8Array(file.buffer),
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new BadGateway('WhatsApp (Meta) no responde');
    }
    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data?.h) {
      throw new BadGateway(data?.error?.message || 'Meta no devolvió el handle de la imagen');
    }
    return String(data.h);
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
  async listTemplates(wabaId?: string | null): Promise<any[]> {
    const templates: any[] = [];
    let path: string | null = `/${this.wabaId(wabaId)}/message_templates?limit=100`;
    for (let page = 0; path && page < 20; page++) {
      const data = await this.request(path, { method: 'GET' });
      templates.push(...(data?.data ?? []));
      const next: string | undefined = data?.paging?.next;
      path = next ? next.replace(this.config.meta.graph_url, '') : null;
    }
    return templates;
  }

  /** Estado de una plantilla por su id en Meta: `{ id, name, language, status, category, rejected_reason }`. */
  template(templateId: string): Promise<any> {
    return this.request(`/${encodeURIComponent(templateId)}?fields=id,name,language,status,category,rejected_reason`, { method: 'GET' });
  }

  /** Plantillas de la cuenta cuyo nombre contiene ese texto (Meta no filtra exacto: compara el nombre al usarlas). */
  async templatesByName(name: string, wabaId?: string | null): Promise<any[]> {
    const params = new URLSearchParams({ name, fields: 'id,name,language,status,category,rejected_reason', limit: '100' });
    const data = await this.request(`/${this.wabaId(wabaId)}/message_templates?${params}`, { method: 'GET' });
    return data?.data ?? [];
  }

  /** Envía la plantilla a revisión de Meta. Devuelve `{ id, status, category }`. */
  createTemplate(body: Record<string, unknown>, wabaId?: string | null): Promise<any> {
    return this.request(`/${this.wabaId(wabaId)}/message_templates`, { method: 'POST', json: body });
  }

  /**
   * Edita una plantilla que ya está en Meta (APPROVED, REJECTED o PAUSED). Reemplaza todos los componentes. Aprobada:
   * una edición por día y diez en 30 días, y sin cambiar la categoría.
   */
  async editTemplate(templateId: string, body: Record<string, unknown>): Promise<void> {
    await this.request(`/${encodeURIComponent(templateId)}`, { method: 'POST', json: body });
  }

  /** Tipos de componentes que tiene la plantilla en Meta (BODY, BUTTONS, CAROUSEL…). */
  async templateComponentTypes(templateId: string): Promise<string[]> {
    const data = await this.request(`/${encodeURIComponent(templateId)}?fields=components`, { method: 'GET' });
    return (data?.components ?? []).map((component: any) => String(component?.type ?? '').toUpperCase());
  }

  // ─── WhatsApp Flows (formularios) ─────────────────────────────────────────

  /** Crea el Flow (borrador, sin JSON) en la cuenta. Devuelve su id. */
  async createFlow(name: string, categories: string[], wabaId?: string | null): Promise<string> {
    const data = await this.request(`/${this.wabaId(wabaId)}/flows`, { method: 'POST', json: { name, categories } });
    if (!data?.id) throw new BadGateway('Meta no devolvió el id del formulario');
    return String(data.id);
  }

  /** Cambia nombre y categorías del Flow. */
  async updateFlowMetadata(flowId: string, name: string, categories: string[]): Promise<void> {
    await this.request(`/${encodeURIComponent(flowId)}`, { method: 'POST', json: { name, categories } });
  }

  /**
   * Sube el Flow JSON (solo en borrador). Meta lo valida y devuelve los errores, que no impiden guardarlo pero sí
   * publicarlo: `[{ error, error_type, message, line_start, … }]`.
   */
  async uploadFlowJson(flowId: string, flowJson: unknown): Promise<any[]> {
    const form = new FormData();
    form.append('name', 'flow.json');
    form.append('asset_type', 'FLOW_JSON');
    form.append('file', new Blob([JSON.stringify(flowJson)], { type: 'application/json' }), 'flow.json');
    const data = await this.request(`/${encodeURIComponent(flowId)}/assets`, { method: 'POST', form });
    return data?.validation_errors ?? [];
  }

  /** Publica el Flow: ya no se puede editar y se puede enviar a cualquier cliente. */
  async publishFlow(flowId: string): Promise<void> {
    await this.request(`/${encodeURIComponent(flowId)}/publish`, { method: 'POST' });
  }

  /** Deja de usarse: los mensajes ya enviados dejan de abrir el formulario. */
  async deprecateFlow(flowId: string): Promise<void> {
    await this.request(`/${encodeURIComponent(flowId)}/deprecate`, { method: 'POST' });
  }

  /** Borra un Flow en borrador (Meta no deja borrar los publicados). */
  async deleteFlow(flowId: string): Promise<void> {
    await this.request(`/${encodeURIComponent(flowId)}`, { method: 'DELETE' });
  }

  /** Estado del Flow en Meta (DRAFT, PUBLISHED, DEPRECATED, BLOCKED, THROTTLED), sus errores y el link de vista previa. */
  flow(flowId: string): Promise<any> {
    const fields = 'id,name,status,categories,validation_errors,preview.invalidate(false)';
    return this.request(`/${encodeURIComponent(flowId)}?fields=${encodeURIComponent(fields)}`, { method: 'GET' });
  }

  // ─── Números de la cuenta (productos) ─────────────────────────────────────

  /** Datos del número en Meta: teléfono visible, nombre verificado, calidad y estado. */
  phoneNumber(phoneNumberId: string): Promise<MetaPhoneNumber> {
    return this.request(`/${encodeURIComponent(this.requireId(phoneNumberId))}?fields=${PHONE_FIELDS}`, { method: 'GET' });
  }

  /** Números de la cuenta de WhatsApp Business. */
  async phoneNumbers(wabaId?: string | null): Promise<MetaPhoneNumber[]> {
    const data = await this.request(`/${this.wabaId(wabaId)}/phone_numbers?fields=${PHONE_FIELDS}&limit=100`, { method: 'GET' });
    return data?.data ?? [];
  }

  /** Registra el número en la Cloud API con el PIN de verificación en dos pasos (6 dígitos). */
  async register(phoneNumberId: string, pin: string): Promise<void> {
    await this.request(`/${encodeURIComponent(this.requireId(phoneNumberId))}/register`, {
      method: 'POST',
      json: { messaging_product: 'whatsapp', pin },
    });
  }

  async deregister(phoneNumberId: string): Promise<void> {
    await this.request(`/${encodeURIComponent(this.requireId(phoneNumberId))}/deregister`, { method: 'POST', json: {} });
  }

  /** Pide a Meta el código de verificación del número por SMS o llamada. */
  async requestCode(phoneNumberId: string, method: 'SMS' | 'VOICE', language: string): Promise<void> {
    await this.request(`/${encodeURIComponent(this.requireId(phoneNumberId))}/request_code`, {
      method: 'POST',
      json: { code_method: method, language },
    });
  }

  async verifyCode(phoneNumberId: string, code: string): Promise<void> {
    await this.request(`/${encodeURIComponent(this.requireId(phoneNumberId))}/verify_code`, { method: 'POST', json: { code } });
  }

  /** Suscribe la app a los webhooks de la WABA: sin esto Meta no manda los mensajes del número. */
  async subscribeApp(wabaId?: string | null): Promise<void> {
    await this.request(`/${this.wabaId(wabaId)}/subscribed_apps`, { method: 'POST', json: {} });
  }

  async subscribedApps(wabaId?: string | null): Promise<any[]> {
    const data = await this.request(`/${this.wabaId(wabaId)}/subscribed_apps`, { method: 'GET' });
    return data?.data ?? [];
  }

  private numberId(from?: string | null): string {
    const id = from?.trim() || this.config.meta.number_id;
    if (!this.configured || !id) {
      throw new ApiException(503, 'META_NOT_CONFIGURED', 'La integración con WhatsApp no está configurada (META_TOKEN y el número del producto)');
    }
    return encodeURIComponent(id);
  }

  private wabaId(wabaId?: string | null): string {
    const id = wabaId?.trim() || this.config.meta.waba_id;
    if (!this.config.meta.token || !id) {
      throw new ApiException(503, 'META_NOT_CONFIGURED', 'Falta la cuenta de WhatsApp Business (META_WABA_ID o la del producto)');
    }
    return encodeURIComponent(id);
  }

  private requireId(id: string): string {
    if (!this.configured) throw new ApiException(503, 'META_NOT_CONFIGURED', 'Falta META_TOKEN');
    if (!id?.trim()) throw new ApiException(400, 'BAD_REQUEST', 'phone_number_id es obligatorio');
    return id.trim();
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
