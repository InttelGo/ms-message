import { ObjectId } from 'mongodb';

/**
 * Deja un documento de Mongo listo para JSON: `_id` pasa a `id` y los ObjectId a texto.
 * Las fechas se quedan como Date (salen en ISO UTC).
 */
export function serialize<T = unknown>(value: unknown): T {
  return convert(value) as T;
}

function convert(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map(convert);
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    const source = value as Record<string, unknown>;
    if ('_id' in source) {
      output.id = convert(source._id);
    }
    for (const [key, item] of Object.entries(source)) {
      if (key === '_id') continue;
      output[key] = convert(item);
    }
    return output;
  }
  return value;
}
