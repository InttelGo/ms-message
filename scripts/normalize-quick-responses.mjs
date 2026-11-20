#!/usr/bin/env node
/**
 * Normaliza las respuestas rápidas de backend_pipelines (colección `quickanswers`, campos en
 * español) al documento de ms-message (colección `quick_responses`, ver
 * src/database/documents.ts → QuickResponseDoc).
 *
 *   llave → key · respuesta → content · estado → active · usuario → user_id
 *   createAt → create_at · updateAt → update_at · deleteAt → delete_at
 *
 * Entrada: export de Mongo en Extended JSON (mongoexport línea por línea, --jsonArray o Compass).
 *
 *   mongoexport --uri "$MONGO_OLD" --collection quickanswers --out quickanswers.json
 *
 * Uso:
 *   node scripts/normalize-quick-responses.mjs <entrada.json> [salida.json] [--jsonl]
 *
 * Salida: Extended JSON canónico (conserva ObjectId y Date), listo para:
 *   mongoimport --uri "$MONGO_NEW" --collection quick_responses --jsonArray --file salida.json
 *   (con --jsonl se omite --jsonArray)
 *
 * Se descartan los registros sin usuario, llave o respuesta, y los duplicados de (usuario, llave)
 * entre los no eliminados (se queda el más reciente), porque ms-message exige que sean únicos.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { EJSON } from 'bson';

const args = process.argv.slice(2);
const jsonl = args.includes('--jsonl');
const [input, output = 'quick_responses.json'] = args.filter((arg) => !arg.startsWith('--'));
if (!input) {
  console.error('Uso: node scripts/normalize-quick-responses.mjs <entrada.json> [salida.json] [--jsonl]');
  process.exit(1);
}

const readDocs = (file) => {
  const raw = readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) return EJSON.parse(raw, { relaxed: false });
  return raw.split(/\r?\n/).filter(Boolean).map((line) => EJSON.parse(line, { relaxed: false }));
};

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const toUserId = (value) => {
  const raw = typeof value === 'object' && value !== null ? value.id ?? value.idUsuario ?? value.toString() : value;
  const id = Number.parseInt(String(raw ?? ''), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const toActive = (value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return !['inactivo', 'false', '0', ''].includes(value.trim().toLowerCase());
  return Boolean(value);
};

const skipped = { invalid: 0, duplicated: 0 };
const kept = new Map();
const deleted = [];

for (const doc of readDocs(input)) {
  const userId = toUserId(doc.usuario);
  const key = String(doc.llave ?? '').trim().replace(/\s+/g, '');
  const content = String(doc.respuesta ?? '');
  if (!userId || !key || !content.trim()) {
    skipped.invalid++;
    continue;
  }
  const createAt = toDate(doc.createAt ?? doc.create_at) ?? new Date();
  const normalized = {
    _id: doc._id,
    user_id: userId,
    key,
    content,
    active: toActive(doc.estado),
    create_at: createAt,
    create_by: userId,
    update_at: toDate(doc.updateAt ?? doc.update_at),
    update_by: null,
    delete_at: toDate(doc.deleteAt ?? doc.delete_at),
  };
  if (normalized.delete_at) {
    deleted.push(normalized);
    continue;
  }
  const uniqueKey = `${userId}\u0000${key}`;
  const previous = kept.get(uniqueKey);
  if (previous) {
    skipped.duplicated++;
    const newer = (normalized.update_at ?? normalized.create_at) > (previous.update_at ?? previous.create_at);
    if (!newer) continue;
  }
  kept.set(uniqueKey, normalized);
}

const docs = [...kept.values(), ...deleted];
const serialized = docs.map((doc) => EJSON.stringify(doc, { relaxed: false }));
writeFileSync(output, jsonl ? `${serialized.join('\n')}\n` : `[\n${serialized.join(',\n')}\n]\n`);

console.log(
  `${docs.length} respuestas rápidas → ${output} (activas/inactivas: ${kept.size}, eliminadas: ${deleted.length}; ` +
    `descartadas: ${skipped.invalid} incompletas, ${skipped.duplicated} atajos repetidos)`,
);
