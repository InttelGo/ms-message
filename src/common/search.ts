import { IsArray, IsOptional } from 'class-validator';
import type { Document, Filter } from 'mongodb';
import { BadRequest } from './exceptions';
import { maybeObjectId } from './object-id';
import { escapeRegex } from './text';

/** Body de `POST …/search`: el mismo formato de filtros que usan ms-ticket, ms-service y ms-user. */
export class SearchBody {
  @IsOptional()
  @IsArray()
  filters?: SearchFilter[];
}

export interface SearchFilter {
  column?: string;
  operator?: string;
  value?: unknown;
  logic?: 'AND' | 'OR' | 'and' | 'or';
  filters?: SearchFilter[];
}

export type ColumnType = 'string' | 'number' | 'date' | 'bool' | 'object_id' | 'mixed';

export interface ColumnSpec {
  /** Campo en Mongo; por defecto el mismo nombre de la columna (`id` → `_id`). */
  field?: string;
  type: ColumnType;
}

export type Columns = Record<string, ColumnSpec>;

const TEXT_OPERATORS = new Set(['contains', 'notContains', 'like', 'startsWith', 'endsWith']);

/** Traduce la lista de filtros a una consulta de Mongo. Columna desconocida → 400. */
export function buildFilter(filters: SearchFilter[] | undefined, columns: Columns): Filter<Document> {
  const clause = combine(filters ?? [], columns);
  return clause ?? {};
}

function combine(filters: SearchFilter[], columns: Columns): Filter<Document> | null {
  let result: Filter<Document> | null = null;
  for (const filter of filters) {
    if (!filter || typeof filter !== 'object') continue;
    const clause = Array.isArray(filter.filters) ? combine(filter.filters, columns) : single(filter, columns);
    if (!clause) continue;
    if (!result) {
      result = clause;
      continue;
    }
    result = String(filter.logic ?? 'AND').toUpperCase() === 'OR' ? { $or: [result, clause] } : { $and: [result, clause] };
  }
  return result;
}

function single(filter: SearchFilter, columns: Columns): Filter<Document> | null {
  const column = String(filter.column ?? '').trim();
  if (!column) return null;
  const spec = columns[column];
  if (!spec) {
    throw new BadRequest(`Columna no permitida: ${column}`);
  }
  const field = spec.field ?? (column === 'id' ? '_id' : column);
  const operator = String(filter.operator ?? (spec.type === 'string' ? 'contains' : 'equals')).trim();
  const value = filter.value;

  if (TEXT_OPERATORS.has(operator)) {
    const text = escapeRegex(String(value ?? ''));
    switch (operator) {
      case 'contains':
      case 'like':
        return { [field]: { $regex: text, $options: 'i' } };
      case 'notContains':
        return { [field]: { $not: { $regex: text, $options: 'i' } } };
      case 'startsWith':
        return { [field]: { $regex: `^${text}`, $options: 'i' } };
      case 'endsWith':
        return { [field]: { $regex: `${text}$`, $options: 'i' } };
    }
  }

  switch (operator) {
    case 'equals':
      if (value === null) return { [field]: null };
      if (spec.type === 'date' && isDayOnly(value)) {
        const { start, end } = dayRange(String(value));
        return { [field]: { $gte: start, $lt: end } };
      }
      return { [field]: cast(value, spec.type, column) };
    case 'notEquals':
      if (value === null) return { [field]: { $ne: null } };
      return { [field]: { $ne: cast(value, spec.type, column) } };
    case 'greaterThan':
      return { [field]: { $gt: cast(value, spec.type, column) } };
    case 'greaterThanOrEqual':
      return { [field]: { $gte: cast(value, spec.type, column) } };
    case 'lessThan':
      return { [field]: { $lt: cast(value, spec.type, column) } };
    case 'lessThanOrEqual':
      if (spec.type === 'date' && isDayOnly(value)) {
        return { [field]: { $lt: dayRange(String(value)).end } };
      }
      return { [field]: { $lte: cast(value, spec.type, column) } };
    case 'in':
    case 'notIn': {
      const list = (Array.isArray(value) ? value : [value]).map((item) => cast(item, spec.type, column));
      return { [field]: operator === 'in' ? { $in: list } : { $nin: list } };
    }
    case 'day':
    case 'month':
    case 'year': {
      if (spec.type !== 'date') throw new BadRequest(`El operador ${operator} solo aplica a fechas`);
      const part = { day: '$dayOfMonth', month: '$month', year: '$year' }[operator];
      return {
        $expr: { $eq: [{ [part]: { date: `$${field}`, timezone: 'America/Bogota' } }, Number(value)] },
      };
    }
    default:
      throw new BadRequest(`Operador no permitido: ${operator}`);
  }
}

function cast(value: unknown, type: ColumnType, column: string): unknown {
  if (value === null || value === undefined) return null;
  switch (type) {
    case 'number': {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) throw new BadRequest(`${column} debe ser numérico`);
      return parsed;
    }
    case 'bool':
      return value === true || value === 'true' || value === 1 || value === '1';
    case 'date': {
      const date = isDayOnly(value) ? dayRange(String(value)).start : new Date(String(value));
      if (Number.isNaN(date.getTime())) throw new BadRequest(`${column} no es una fecha válida`);
      return date;
    }
    case 'object_id': {
      const id = maybeObjectId(value);
      if (!id) throw new BadRequest(`${column} no es un id válido`);
      return id;
    }
    case 'string':
      return String(value);
    default:
      return value;
  }
}

const isDayOnly = (value: unknown): boolean => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());

/** Día completo en hora de Bogotá (UTC-5, sin horario de verano). */
export function dayRange(day: string): { start: Date; end: Date } {
  const start = new Date(`${day.trim()}T00:00:00-05:00`);
  if (Number.isNaN(start.getTime())) throw new BadRequest(`Fecha inválida: ${day}`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/** Columnas de auditoría comunes a los catálogos. */
export const AUDIT_COLUMNS: Columns = {
  id: { type: 'object_id' },
  create_at: { type: 'date' },
  create_by: { type: 'number' },
  update_at: { type: 'date' },
  update_by: { type: 'number' },
  delete_at: { type: 'date' },
};
