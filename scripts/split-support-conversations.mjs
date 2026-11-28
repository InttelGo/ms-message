#!/usr/bin/env node
/**
 * Separa los mensajes que llegaron al número de soporte mientras producción aún no tenía productos.
 *
 * Contexto: antes de los productos, ms-message guardaba una conversación por teléfono y no registraba a qué número
 * de la empresa escribía el cliente. Desde que se registró el número de soporte en la Cloud API (la suscripción de
 * webhooks es de toda la WABA), sus mensajes llegaron a producción mezclados con los de ventas. Al desplegar los
 * productos, todo lo anterior queda en el principal (Ventas), que es por donde de verdad llegó; solo la ventana
 * entre el registro del número y el despliegue es ambigua. Este script:
 *
 *   1. Sin --phones: lista las conversaciones del principal con mensajes del cliente en la ventana (candidatas).
 *   2. Con --phones o --file: pasa los mensajes de la ventana de esos teléfonos a su conversación del producto
 *      destino (la crea si no existe). Si la conversación de origen queda vacía, se elimina.
 *
 * No escribe nada sin --apply. Se corre después de desplegar (el producto destino debe existir).
 *
 * Uso:
 *   node scripts/split-support-conversations.mjs --uri "$MONGO_URL" --since 2026-11-28T08:00:00-05:00
 *   node scripts/split-support-conversations.mjs --uri "$MONGO_URL" --since 2026-11-28T08:00:00-05:00 \
 *        --phones 573001112233,573104445566 [--until 2026-11-28T18:00:00-05:00] [--to soporte] [--db ms-message] --apply
 *   (--file telefonos.txt: un teléfono por línea o separados por comas)
 */
import { readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';

const args = parseArgs(process.argv.slice(2));
const uri = args.uri ?? process.env.MONGO_URL;
const dbName = args.db ?? process.env.MONGO_DATABASE ?? 'ms-message';
const targetKey = args.to ?? 'soporte';
const apply = Boolean(args.apply);
const since = parseDate(args.since, '--since');
const until = args.until ? parseDate(args.until, '--until') : null;
const phones = readPhones(args);

if (!uri || !since) {
  console.error('Faltan --uri (o MONGO_URL) y --since. Ver el encabezado del script.');
  process.exit(1);
}

const inWindow = (message) => {
  const ts = Number(message?.timestamp);
  return Number.isFinite(ts) && ts >= since.getTime() && (!until || ts < until.getTime());
};
const isClient = (message) => message?.sender?.is_client === true;

const client = new MongoClient(uri);
try {
  await client.connect();
  const db = client.db(dbName);
  const products = db.collection('products');
  const conversations = db.collection('conversations');

  const source = await products.findOne({ delete_at: null, is_default: true });
  const target = await products.findOne({ delete_at: null, key: targetKey });
  if (!source) throw new Error('No hay producto principal: despliega ms-message con META_NUMBER_ID primero');
  if (!target) throw new Error(`No existe el producto "${targetKey}": despliega con META_SUPPORT_NUMBER_ID y APP_SEED=true`);
  if (source._id.equals(target._id)) throw new Error(`"${targetKey}" es el producto principal; no hay nada que separar`);

  const window = `${since.toISOString()} → ${until ? until.toISOString() : 'ahora'}`;
  console.log(`Origen: ${source.name} (${source.phone_number_id}) · Destino: ${target.name} (${target.phone_number_id})`);
  console.log(`Ventana: ${window}${apply ? '' : ' · simulación (agrega --apply para escribir)'}\n`);

  const sourceFilter = { $or: [{ product_id: source._id }, { product_id: null }, { product_id: { $exists: false } }] };

  if (phones.length === 0) {
    await listCandidates(conversations, sourceFilter);
  } else {
    await moveWindow(conversations, sourceFilter, target);
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.close();
}

async function listCandidates(conversations, sourceFilter) {
  const cursor = conversations.find(
    { ...sourceFilter, messages: { $elemMatch: { 'sender.is_client': true, timestamp: windowRange() } } },
    { projection: { phone: 1, name: 1, messages: 1 } },
  );
  const rows = [];
  for await (const conversation of cursor) {
    const fromClient = (conversation.messages ?? []).filter((message) => isClient(message) && inWindow(message));
    const last = fromClient.at(-1);
    rows.push({
      phone: conversation.phone,
      name: conversation.name,
      mensajes: fromClient.length,
      primero: formatTs(fromClient[0]?.timestamp),
      ultimo: formatTs(last?.timestamp),
      texto: String(last?.content ?? `[${last?.type}]`).replace(/\s+/g, ' ').slice(0, 60),
    });
  }
  if (rows.length === 0) {
    console.log('No hay conversaciones con mensajes del cliente en la ventana.');
    return;
  }
  console.table(rows);
  console.log(`\n${rows.length} candidata(s). Revisa cuáles escribieron al número de soporte y pásalas con --phones:`);
  console.log(rows.map((row) => row.phone).join(','));
}

async function moveWindow(conversations, sourceFilter, target) {
  let moved = 0;
  for (const phone of phones) {
    const origin = await conversations.findOne({ phone, ...sourceFilter });
    if (!origin) {
      console.log(`${phone}: no tiene conversación en el principal; se omite`);
      continue;
    }
    const messages = origin.messages ?? [];
    const toMove = messages.filter(inWindow);
    if (toMove.length === 0) {
      console.log(`${phone}: sin mensajes en la ventana; se omite`);
      continue;
    }
    const remaining = messages.filter((message) => !inWindow(message));
    const existing = await conversations.findOne({ phone, product_id: target._id });
    const known = new Set((existing?.messages ?? []).map((message) => message.message_id));
    const merged = [...(existing?.messages ?? []), ...toMove.filter((message) => !known.has(message.message_id))].sort(
      (a, b) => Number(a.timestamp) - Number(b.timestamp),
    );
    const action = remaining.length === 0 ? 'se elimina la de ventas (queda vacía)' : `quedan ${remaining.length} en ventas`;
    console.log(
      `${phone}: ${toMove.length} mensaje(s) → ${target.name}${existing ? ' (se une a la conversación existente)' : ' (conversación nueva)'}; ${action}`,
    );
    moved += toMove.length;
    if (!apply) continue;

    const now = new Date();
    // Primero el destino: si algo falla después, volver a correr no duplica (se deduplica por message_id).
    if (existing) {
      await conversations.updateOne({ _id: existing._id }, { $set: { messages: merged, ...summaryOf(merged), update_at: now } });
    } else {
      await conversations.insertOne({
        phone,
        product_id: target._id,
        name: origin.name ?? phone,
        service_id: origin.service_id ?? null,
        service_ids: origin.service_ids ?? [],
        area_id: target.area_id ?? origin.area_id,
        pinned: false,
        bot_state: null,
        messages: merged,
        ...summaryOf(merged),
        create_at: new Date(Number(merged[0].timestamp)),
        update_at: now,
      });
    }
    if (remaining.length === 0) {
      await conversations.deleteOne({ _id: origin._id });
    } else {
      await conversations.updateOne(
        { _id: origin._id },
        { $set: { messages: remaining, ...summaryOf(remaining), product_id: origin.product_id ?? null, update_at: now } },
      );
    }
  }
  console.log(`\n${moved} mensaje(s) ${apply ? 'movidos' : 'por mover'}.`);
}

/** Igual que ms-message: no leídos = mensajes del cliente con is_read false; último mensaje por timestamp. */
function summaryOf(messages) {
  const sorted = [...messages].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  const last = sorted.at(-1) ?? null;
  return {
    unread_count: sorted.filter((message) => message.is_read === false && isClient(message)).length,
    last_message: last,
    last_message_at: last ? new Date(Number(last.timestamp)) : null,
  };
}

function windowRange() {
  return until ? { $gte: since.getTime(), $lt: until.getTime() } : { $gte: since.getTime() };
}

function formatTs(ts) {
  return ts ? new Date(Number(ts)).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : '';
}

function readPhones(options) {
  const raw = [options.phones ?? '', options.file ? readFileSync(options.file, 'utf8') : ''].join(',');
  return [...new Set(raw.split(/[\s,;]+/).map((value) => value.replace(/\D/g, '')).filter(Boolean))];
}

function parseDate(value, name) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    console.error(`${name} no es una fecha válida: ${value}`);
    process.exit(1);
  }
  return date;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const [key, inline] = arg.slice(2).split('=', 2);
    if (inline !== undefined) out[key] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}
