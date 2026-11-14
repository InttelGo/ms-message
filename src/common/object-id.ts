import { ObjectId } from 'mongodb';
import { BadRequest } from './exceptions';

export function toObjectId(value: unknown, label = 'id'): ObjectId {
  if (value instanceof ObjectId) return value;
  const text = String(value ?? '').trim();
  if (!ObjectId.isValid(text) || text.length !== 24) {
    throw new BadRequest(`${label} no es válido`);
  }
  return new ObjectId(text);
}

export function maybeObjectId(value: unknown): ObjectId | null {
  if (value instanceof ObjectId) return value;
  const text = String(value ?? '').trim();
  return ObjectId.isValid(text) && text.length === 24 ? new ObjectId(text) : null;
}
