import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Carga `.env` si existe. Las variables ya definidas en el entorno ganan. */
export function loadDotEnv(file = resolve(process.cwd(), '.env')): void {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const text = (name: string, fallback = ''): string => {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
};

const int = (name: string, fallback: number): number => {
  const parsed = Number.parseInt(text(name), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const bool = (name: string, fallback: boolean): boolean => {
  const value = text(name).toLowerCase();
  if (!value) return fallback;
  return ['1', 'true', 'yes', 'si'].includes(value);
};

const url = (name: string, fallback: string): string => text(name, fallback).replace(/\/+$/, '');

export interface AppConfig {
  app_env: string;
  port: number;
  timezone: string;
  seed: boolean;
  /** Enlace del botón de la plantilla verificacion_identidad_v2 que se siembra ({{1}} = token). */
  seed_verification_url: string;
  cors_origins: string[];
  /** Llave interna (X-Gateway-Secret), la misma en proxies y microservicios. */
  gateway: { secret: string; required: boolean };
  mongo: { url: string; database: string };
  services: {
    service_url: string;
    client_url: string;
    user_url: string;
    ticket_url: string;
    work_url: string;
    /** ms-installation: instalación a la que se asocia la respuesta de un formulario (por id o por cédula). */
    installation_url: string;
    /** ms-build y ms-pse: última factura y transacción de cada servicio (variables de plantilla). Vacío las desactiva. */
    build_url: string;
    pse_url: string;
    timeout_ms: number;
  };
  meta: {
    graph_url: string;
    token: string;
    number_id: string;
    support_number_id: string;
    waba_id: string;
    /**
     * WABA donde se crean, sincronizan y revisan las plantillas (vacío = la del producto principal o META_WABA_ID).
     * Al enviar, Meta busca la plantilla en la cuenta donde tiene registrado el número, que puede no ser la de
     * META_WABA_ID (los números de Inttelgo aparecen en dos cuentas).
     */
    templates_waba_id: string;
    verify_token: string;
    app_secret: string;
    /** App de Meta: con ella se sube la imagen de ejemplo de las plantillas con encabezado de imagen. */
    app_id: string;
    send_read_receipts: boolean;
  };
  chat: {
    default_area_key: string;
    country_code: string;
    schedule_file: string;
    combopay_directory: string;
    combopay_base_url: string;
    bot_enabled: boolean;
    /** Minutos desde el último mensaje de un asesor en que el bot no contesta texto libre (el asesor está atendiendo). */
    advisor_silence_minutes: number;
    ticket_origin_id: number | null;
  };
  campaigns: {
    tick_ms: number;
    batch_size: number;
    worker_enabled: boolean;
    /** Carpeta donde se guardan las imágenes de encabezado de plantillas y campañas. */
    media_directory: string;
    /** Horas después del envío en que un mensaje del cliente cuenta como respuesta a la campaña. */
    reply_window_hours: number;
  };
  templates: {
    /** Revisa en Meta las plantillas en revisión (TemplateStatusWorker). */
    status_worker_enabled: boolean;
    /** Cada cuánto (ms); por defecto 6 horas. */
    status_interval_ms: number;
  };
  notifications: { url: string; conversation_groups: string[] };
}

export function readConfig(): AppConfig {
  const ticketOrigin = int('TICKET_ORIGIN_ID', 0);
  return {
    app_env: text('APP_ENV', 'development'),
    port: int('PORT', 8041),
    timezone: text('TIMEZONE', 'America/Bogota'),
    seed: bool('APP_SEED', true),
    seed_verification_url: text('SEED_VERIFICATION_URL', 'http://localhost:8040/v1/verificacion/public/{{1}}'),
    cors_origins: text('CORS_ORIGINS', 'http://localhost:5173')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    gateway: { secret: text('GATEWAY_SECRET'), required: text('APP_ENV', 'development') !== 'test' },
    mongo: {
      url: text('MONGO_URL', 'mongodb://localhost:27017'),
      database: text('MONGO_DATABASE', 'ms-message'),
    },
    services: {
      service_url: url('MS_SERVICE_URL', 'http://localhost:8007'),
      client_url: url('MS_CLIENT_URL', 'http://localhost:8002'),
      user_url: url('MS_USER_URL', 'http://localhost:8005'),
      ticket_url: url('MS_TICKET_URL', 'http://localhost:8031'),
      work_url: url('MS_WORK_URL', 'http://localhost:8032'),
      installation_url: url('MS_INSTALLATION_URL', 'http://localhost:8004'),
      build_url: url('MS_BUILD_URL', 'http://localhost:8011'),
      pse_url: url('MS_PSE_URL', 'http://localhost:8012'),
      timeout_ms: int('SERVICES_TIMEOUT_MS', 10000),
    },
    meta: {
      graph_url: url('META_GRAPH_URL', 'https://graph.facebook.com/v21.0'),
      token: text('META_TOKEN'),
      number_id: text('META_NUMBER_ID'),
      support_number_id: text('META_SUPPORT_NUMBER_ID'),
      waba_id: text('META_WABA_ID'),
      templates_waba_id: text('META_TEMPLATES_WABA_ID'),
      verify_token: text('META_VERIFY_TOKEN'),
      app_secret: text('META_APP_SECRET'),
      app_id: text('META_APP_ID'),
      send_read_receipts: bool('META_SEND_READ_RECEIPTS', true),
    },
    chat: {
      default_area_key: text('DEFAULT_AREA_KEY', 'general'),
      country_code: text('PHONE_COUNTRY_CODE', '57'),
      schedule_file: text('CHAT_SCHEDULE_FILE', 'config/chat-schedule.json'),
      combopay_directory: text('COMBOPAY_DIRECTORY', 'data/combopay'),
      combopay_base_url: url('COMBOPAY_BASE_URL', ''),
      bot_enabled: bool('BOT_ENABLED', true),
      advisor_silence_minutes: Math.max(int('BOT_ADVISOR_SILENCE_MINUTES', 120), 0),
      ticket_origin_id: ticketOrigin > 0 ? ticketOrigin : null,
    },
    campaigns: {
      tick_ms: int('CAMPAIGN_TICK_MS', 60000),
      batch_size: int('CAMPAIGN_BATCH_SIZE', 50),
      worker_enabled: bool('CAMPAIGN_WORKER_ENABLED', true),
      media_directory: text('CAMPAIGN_MEDIA_DIRECTORY', 'data/campaigns'),
      reply_window_hours: int('CAMPAIGN_REPLY_WINDOW_HOURS', 72),
    },
    templates: {
      status_worker_enabled: bool('TEMPLATE_STATUS_WORKER_ENABLED', true),
      status_interval_ms: Math.max(int('TEMPLATE_STATUS_INTERVAL_MS', 6 * 60 * 60 * 1000), 60_000),
    },
    notifications: {
      url: url('MS_NOTIFICATIONS_URL', ''),
      conversation_groups: text('NOTIFY_CONVERSATION_GROUPS', 'soporte,ventas')
        .split(',')
        .map((group) => group.trim())
        .filter(Boolean),
    },
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
