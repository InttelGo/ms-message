#!/usr/bin/env node
/**
 * Normaliza las conversaciones exportadas de backend_pipelines (colección `conversation`,
 * campos en español/camelCase) al documento de ms-message (inglés/snake_case, ver
 * src/database/documents.ts → ConversationDoc).
 *
 * Entrada: export de Mongo en Extended JSON. Sirve el de mongoexport (una línea por documento
 * o --jsonArray) y el de Compass (arreglo).
 *
 *   mongoexport --uri "$MONGO_OLD" --collection conversation --out conversation.json
 *   mongoexport --uri "$MONGO_OLD" --collection areas        --out areas.json   # opcional
 *
 * Uso:
 *   node scripts/normalize-conversations.mjs <entrada.json> [salida.json] [--areas areas.json] [--jsonl] [--pretty]
 *
 * Salida: Extended JSON canónico (conserva ObjectId, Date y Long), listo para:
 *   mongoimport --uri "$MONGO_NEW" --collection conversation --jsonArray --file salida.json
 *   (con --jsonl se omite --jsonArray)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { EJSON, ObjectId } from 'bson';

/* ------------------------------------------------------------------ áreas */

/** Mismos ids fijos que siembra ms-message (src/database/seed.service.ts). */
const AREAS = {
  general: { id: '665f00000000000000000001', name: 'General' },
  ventas: { id: '665f00000000000000000002', name: 'Ventas' },
  soporte: { id: '665f00000000000000000003', name: 'Soporte' },
  facturacion: { id: '665f00000000000000000004', name: 'Facturación' },
  traslado: { id: '665f00000000000000000005', name: 'Traslados' },
  instalacion: { id: '665f00000000000000000006', name: 'Instalaciones' },
  'cambio-plan': { id: '665f00000000000000000007', name: 'Cambios de plan' },
  'lk-pago': { id: '665f00000000000000000008', name: 'Link de Pago' },
  'lk-pago-lk': { id: '665f00000000000000000009', name: 'Link de pago LK' },
  pqr: { id: '665f00000000000000000010', name: 'PQR' },
  'cesion-contrato': { id: '665f00000000000000000011', name: 'Cesiones de contrato' },
  compromiso: { id: '665f00000000000000000012', name: 'Compromisos' },
  'cambio-fecha': { id: '665f00000000000000000013', name: 'Cambios de fecha' },
  reconexion: { id: '665f00000000000000000014', name: 'Reconexiones' },
  retencion: { id: '665f00000000000000000015', name: 'Retencion' },
  mora: { id: '665f00000000000000000016', name: 'Moras' },
  nuplin: { id: '665f00000000000000000017', name: 'Nuplin' },
  retiros: { id: '665f00000000000000000018', name: 'Retiros' },
  publicidad: { id: '665f00000000000000000019', name: 'Publicidades' },
  premio: { id: '665f00000000000000000020', name: 'Premios' },
  'no-cobertura': { id: '665f00000000000000000021', name: 'No cobertura' },
};
const NEW_AREA_KEY_BY_ID = new Map(Object.entries(AREAS).map(([key, a]) => [a.id, key]));
const DEFAULT_AREA_KEY = 'general';

const MESSAGE_TYPES = new Set(['text', 'image', 'document', 'video', 'audio', 'sticker', 'location', 'redirection', 'template']);
const TYPE_ALIASES = { redireccionamiento: 'redirection', redireccion: 'redirection', interactive: 'text', button: 'text' };
const MESSAGE_STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);

/* --------------------------------------------------------------- helpers */

const stats = {
  input: 0,
  output: 0,
  merged_by_phone: 0,
  skipped_no_phone: 0,
  messages: 0,
  messages_without_id: 0,
  messages_duplicated: 0,
  messages_without_timestamp: 0,
  area_fallback: 0,
  dropped_fields: {},
};
const warnings = [];
const warn = (msg) => warnings.push(msg);
const dropped = (field) => (stats.dropped_fields[field] = (stats.dropped_fields[field] ?? 0) + 1);

const digits = (v) => String(v ?? '').replace(/\D/g, '');
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof ObjectId);
const str = (v) => (v === undefined || v === null ? null : String(v));
const trimOrNull = (v) => {
  const s = str(v)?.trim();
  return s ? s : null;
};

/** Long/Int32/Double de bson → number. */
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v?.toNumber === 'function') return v.toNumber();
  if (typeof v?.valueOf === 'function' && typeof v.valueOf() === 'number') return v.valueOf();
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Cualquier forma de fecha (Date, epoch en s o ms, texto) → epoch en milisegundos. */
const toMillis = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  const n = num(v);
  if (n !== null) return n < 1e12 ? Math.round(n * 1000) : Math.round(n); // backend_pipelines guardaba segundos
  const parsed = Date.parse(String(v));
  return Number.isNaN(parsed) ? null : parsed;
};
const toDate = (v) => {
  const ms = toMillis(v);
  return ms === null ? null : new Date(ms);
};

const toObjectId = (v) => {
  if (v instanceof ObjectId) return v;
  const s = typeof v === 'string' ? v : v?.$oid ?? (typeof v?.toHexString === 'function' ? v.toHexString() : null);
  return s && ObjectId.isValid(s) && /^[0-9a-f]{24}$/i.test(s) ? new ObjectId(s) : null;
};

const snake = (k) =>
  k
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
/** Claves de objetos libres (botState, actions) a snake_case. */
const snakeKeys = (v) => {
  if (Array.isArray(v)) return v.map(snakeKeys);
  if (!isPlainObject(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, val]) => [snake(k), snakeKeys(val)]));
};

/* ------------------------------------------------------------- áreas legacy */

/** id viejo (hex) → key, a partir del export de la colección `areas` de backend_pipelines. */
const legacyAreaKeys = new Map();

function loadLegacyAreas(path) {
  for (const area of readDocuments(path)) {
    const id = toObjectId(area._id ?? area.id)?.toHexString();
    const key = trimOrNull(area.key)?.toLowerCase();
    if (id && key) legacyAreaKeys.set(id, key);
  }
}

/** Resuelve el área legacy (ObjectId, texto, número u objeto {id,_id,key,name}) a un área de ms-message. */
function resolveArea(raw, context) {
  let key = null;
  if (isPlainObject(raw) && !raw.$oid) {
    key = trimOrNull(raw.key)?.toLowerCase() ?? null;
    if (!key || !AREAS[key]) key = keyFromId(raw.id ?? raw._id ?? raw.areaId);
  } else {
    key = keyFromId(raw);
  }
  if (!key && typeof raw === 'string' && AREAS[raw.toLowerCase()]) key = raw.toLowerCase();
  if (!key || !AREAS[key]) {
    stats.area_fallback++;
    warn(`${context}: área ${JSON.stringify(EJSON.serialize(raw ?? null))} sin equivalencia → ${DEFAULT_AREA_KEY}`);
    key = DEFAULT_AREA_KEY;
  }
  return { id: new ObjectId(AREAS[key].id), name: AREAS[key].name, key };
}

function keyFromId(raw) {
  const hex = toObjectId(raw)?.toHexString();
  if (!hex) return null;
  return NEW_AREA_KEY_BY_ID.get(hex) ?? legacyAreaKeys.get(hex) ?? null;
}

/* ---------------------------------------------------------------- mensajes */

const KNOWN_MESSAGE_FIELDS = new Set([
  '_id', 'messageId', 'message_id', 'id', 'content', 'type', 'tipo', 'isRead', 'is_read', 'status', 'estado',
  'timestand', 'timestamp', 'sender', 'redireccion', 'redirection', 'documentUrl', 'document_url', 'fileName',
  'file_name', 'mimeType', 'mime_type', 'location', 'botKey', 'bot_key', 'actionId', 'action_id', 'actions',
  'campaignId', 'campaign_id', 'replyTo', 'reply_to', 'context', 'error', 'updateAt', 'update_at',
  'normalizedTimestamp', 'caption',
]);

function normalizeMessage(m, ctx) {
  for (const k of Object.keys(m)) if (!KNOWN_MESSAGE_FIELDS.has(k)) dropped(`messages.${k}`);

  const rawType = String(m.type ?? m.tipo ?? 'text').toLowerCase();
  let type = TYPE_ALIASES[rawType] ?? rawType;
  if (!MESSAGE_TYPES.has(type)) {
    warn(`${ctx.label}: tipo de mensaje "${rawType}" → text`);
    type = 'text';
  }

  let timestamp = toMillis(m.timestand ?? m.timestamp ?? m.normalizedTimestamp);
  if (timestamp === null) {
    stats.messages_without_timestamp++;
    timestamp = ctx.fallbackTs;
  }

  let messageId = trimOrNull(m.messageId ?? m.message_id ?? m.id);
  if (!messageId) {
    stats.messages_without_id++;
    messageId = `legacy-${ctx.conversationId}-${ctx.index}`;
  }

  const sender = normalizeSender(m.sender, m, ctx.phone);

  const out = {
    message_id: messageId,
    content: m.content === undefined || m.content === null ? null : String(m.content),
    type,
    is_read: type === 'redirection' ? null : typeof (m.isRead ?? m.is_read) === 'boolean' ? (m.isRead ?? m.is_read) : null,
    status: MESSAGE_STATUSES.has(String(m.status ?? m.estado ?? '').toLowerCase()) ? String(m.status ?? m.estado).toLowerCase() : null,
    timestamp,
    sender,
  };

  if (type === 'redirection') {
    const r = m.redireccion ?? m.redirection ?? {};
    out.redirection = { area: r.area ? resolveArea(r.area, `${ctx.label} redirección ${messageId}`) : null };
    // En ms-message el motivo va en `content`; from/to se descartan (el agente queda en sender).
    if (!out.content) out.content = trimOrNull(r.reason) ?? '';
    if (r.from || r.to) dropped('messages.redireccion.from/to');
  }

  setIf(out, 'document_url', trimOrNull(m.documentUrl ?? m.document_url));
  setIf(out, 'file_name', trimOrNull(m.fileName ?? m.file_name));
  setIf(out, 'mime_type', trimOrNull(m.mimeType ?? m.mime_type));
  if (isPlainObject(m.location)) {
    out.location = {
      latitude: num(m.location.latitude ?? m.location.lat) ?? undefined,
      longitude: num(m.location.longitude ?? m.location.lng ?? m.location.lon) ?? undefined,
      name: trimOrNull(m.location.name),
      address: trimOrNull(m.location.address),
    };
    if (out.location.latitude === undefined) delete out.location.latitude;
    if (out.location.longitude === undefined) delete out.location.longitude;
  }
  setIf(out, 'bot_key', trimOrNull(m.botKey ?? m.bot_key));
  setIf(out, 'action_id', trimOrNull(m.actionId ?? m.action_id));
  if (Array.isArray(m.actions) && m.actions.length) {
    out.actions = snakeKeys(m.actions).map((a) => ({
      type: str(a.type) ?? 'button',
      id: str(a.id ?? a.action_id) ?? '',
      title: str(a.title ?? a.text) ?? '',
      ...(a.target_message_key !== undefined ? { target_message_key: str(a.target_message_key) } : {}),
    }));
  }
  setIf(out, 'campaign_id', toObjectId(m.campaignId ?? m.campaign_id));
  setIf(out, 'reply_to', trimOrNull(m.replyTo ?? m.reply_to ?? m.context?.id));
  setIf(out, 'error', trimOrNull(typeof m.error === 'object' && m.error ? m.error.message ?? JSON.stringify(m.error) : m.error));
  setIf(out, 'update_at', toDate(m.updateAt ?? m.update_at));
  return out;
}

function normalizeSender(s, m, phone) {
  if (!isPlainObject(s)) {
    if (m.botKey ?? m.bot_key) return { id: 'bot', name: 'Asistente Inttelgo', is_client: false };
    return null;
  }
  const isClient = (s.isClient ?? s.is_client) === true;
  let id = s.id ?? s.userId ?? s.user_id ?? null;
  id = num(id) !== null && typeof id !== 'string' ? num(id) : id;
  if (isClient) {
    id = digits(id) || phone; // el cliente se identifica por su wa_id
  } else if (typeof id === 'string' && /^\d+$/.test(id)) {
    id = Number(id); // ms-message guarda el id del agente (ms-user) como número
  } else if (id === null || id === undefined || id === '') {
    id = m.botKey ?? m.bot_key ? 'bot' : 'unknown';
  }
  return { id, name: trimOrNull(s.name) ?? (isClient ? phone : null), is_client: isClient };
}

function setIf(obj, key, value) {
  if (value !== null && value !== undefined) obj[key] = value;
}

/* ------------------------------------------------------------ conversación */

const KNOWN_CONVERSATION_FIELDS = new Set([
  '_id', 'idCliente', 'phone', 'nombreCliente', 'name', 'mensajes', 'messages', 'area', 'area_id', 'createAt',
  'fechaCreacion', 'create_at', 'botState', 'bot_state', 'pinned', 'ultimoMensaje', 'updateAt', 'update_at',
]);

function normalizeConversation(doc) {
  const _id = toObjectId(doc._id) ?? new ObjectId();
  const label = `conversación ${_id.toHexString()}`;
  const phone = digits(doc.idCliente ?? doc.phone);
  if (!phone) {
    stats.skipped_no_phone++;
    warn(`${label}: sin idCliente, se omite`);
    return null;
  }
  for (const k of Object.keys(doc)) if (!KNOWN_CONVERSATION_FIELDS.has(k)) dropped(k);
  if (doc.usuario) dropped('usuario');

  const createMs = toMillis(doc.createAt ?? doc.fechaCreacion ?? doc.create_at) ?? _id.getTimestamp().getTime();

  const rawMessages = (Array.isArray(doc.mensajes ?? doc.messages) ? doc.mensajes ?? doc.messages : [])
    // create() de backend_pipelines llegó a guardar `mensajes: [[msg]]` o `[null]`
    .flat(Infinity)
    .filter(isPlainObject);

  const messages = rawMessages.map((m, index) =>
    normalizeMessage(m, { label, conversationId: _id.toHexString(), index, phone, fallbackTs: createMs }),
  );

  return {
    _id,
    phone,
    service_id: null, // ms-message lo busca en ms-service al abrir la conversación (lookupService)
    service_ids: [],
    name: trimOrNull(doc.nombreCliente ?? doc.name) ?? phone,
    area_id: resolveArea(doc.area ?? doc.area_id, label).id,
    pinned: doc.pinned === true,
    bot_state: isPlainObject(doc.botState ?? doc.bot_state) ? snakeKeys(doc.botState ?? doc.bot_state) : null,
    unread_count: 0,
    last_message: null,
    last_message_at: null,
    messages,
    create_at: new Date(createMs),
    update_at: toDate(doc.updateAt ?? doc.update_at),
  };
}

/** Ordena, quita duplicados por message_id y recalcula los campos derivados. */
function finalize(conv) {
  const seen = new Set();
  conv.messages = conv.messages
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((m) => {
      if (seen.has(m.message_id)) {
        stats.messages_duplicated++;
        return false;
      }
      seen.add(m.message_id);
      return true;
    });
  stats.messages += conv.messages.length;

  conv.unread_count = conv.messages.filter((m) => m.is_read === false && m.sender?.is_client === true && m.type !== 'redirection').length;
  const last = conv.messages.at(-1) ?? null;
  conv.last_message = last;
  conv.last_message_at = last ? new Date(last.timestamp) : null;
  const firstTs = conv.messages[0]?.timestamp;
  if (firstTs !== undefined && firstTs < conv.create_at.getTime()) conv.create_at = new Date(firstTs);
  conv.update_at = conv.last_message_at ?? conv.update_at;
  return conv;
}

/* --------------------------------------------------------------- entrada */

function readDocuments(path) {
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '').trim();
  if (!text) return [];
  if (text.startsWith('[')) return EJSON.parse(text, { relaxed: false });
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, i) => {
      try {
        return EJSON.parse(line, { relaxed: false });
      } catch (err) {
        throw new Error(`${path}:${i + 1}: JSON inválido (${err.message})`);
      }
    });
}

function parseArgs(argv) {
  const args = { input: null, output: null, areas: null, jsonl: false, pretty: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--areas') args.areas = argv[++i];
    else if (a === '--jsonl') args.jsonl = true;
    else if (a === '--pretty') args.pretty = true;
    else if (a === '-h' || a === '--help') args.help = true;
    else rest.push(a);
  }
  [args.input, args.output] = rest;
  return args;
}

/* ------------------------------------------------------------------ main */

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input) {
    console.error('Uso: node scripts/normalize-conversations.mjs <entrada.json> [salida.json] [--areas areas.json] [--jsonl] [--pretty]');
    process.exit(args.help ? 0 : 1);
  }
  const output = args.output ?? args.input.replace(/(\.jsonl?)?$/i, '.normalized.json');

  if (args.areas) loadLegacyAreas(args.areas);

  const docs = readDocuments(args.input);
  stats.input = docs.length;

  // ms-message tiene índice único por phone: se fusionan las conversaciones con el mismo número.
  const byPhone = new Map();
  for (const doc of docs) {
    const conv = normalizeConversation(doc);
    if (!conv) continue;
    const existing = byPhone.get(conv.phone);
    if (!existing) {
      byPhone.set(conv.phone, conv);
      continue;
    }
    stats.merged_by_phone++;
    warn(`phone ${conv.phone}: se fusiona ${conv._id.toHexString()} dentro de ${existing._id.toHexString()}`);
    // Se conserva el _id de la más antigua; área, nombre y estado del bot salen de la más reciente.
    const [keep, other] = existing.create_at <= conv.create_at ? [existing, conv] : [conv, existing];
    const lastTs = (c) => Math.max(c.create_at.getTime(), ...c.messages.map((m) => m.timestamp));
    const [recent, older] = lastTs(conv) >= lastTs(existing) ? [conv, existing] : [existing, conv];
    const realName = (c) => (c.name !== c.phone ? c.name : null);
    keep.messages = [...keep.messages, ...other.messages];
    keep.area_id = recent.area_id;
    keep.name = realName(recent) ?? realName(older) ?? keep.phone;
    keep.bot_state = recent.bot_state ?? older.bot_state;
    keep.pinned = keep.pinned || other.pinned;
    byPhone.set(conv.phone, keep);
  }

  const result = [...byPhone.values()].map(finalize);
  stats.output = result.length;

  const serialize = (v, indent) => EJSON.stringify(v, undefined, indent, { relaxed: false });
  const body = args.jsonl
    ? result.map((d) => serialize(d)).join('\n') + '\n'
    : serialize(result, args.pretty ? 2 : undefined);
  writeFileSync(output, body);

  if (warnings.length) {
    const warnFile = output.replace(/\.jsonl?$/i, '') + '.warnings.log';
    writeFileSync(warnFile, warnings.join('\n') + '\n');
    console.error(`Advertencias (${warnings.length}): ${warnFile}`);
  }
  console.error(JSON.stringify(stats, null, 2));
  console.error(`Salida: ${output}`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
