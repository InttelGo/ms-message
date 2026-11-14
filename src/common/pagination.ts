import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { Collection, Document, Filter, Sort } from 'mongodb';
import { BadRequest } from './exceptions';

export class PageQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;

  @IsOptional()
  @IsString()
  sort_by?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsIn(['asc', 'desc'])
  sort_order?: 'asc' | 'desc';
}

export interface Page<T> {
  items: T[];
  total: number;
  skip: number;
  limit: number;
  has_more: boolean;
}

export interface PageOptions {
  /** Columnas por las que se puede ordenar. */
  sortable: string[];
  default_sort: string;
  default_order: 'asc' | 'desc';
}

export function pageWindow(query: PageQuery): { skip: number; limit: number } {
  return {
    skip: Math.max(query.skip ?? 0, 0),
    limit: Math.min(Math.max(query.limit ?? 100, 1), 1000),
  };
}

export function sortOf(query: PageQuery, options: PageOptions): Sort {
  const column = query.sort_by?.trim() || options.default_sort;
  if (!options.sortable.includes(column)) {
    throw new BadRequest(`Columna de ordenamiento no permitida: ${column}`);
  }
  const field = column === 'id' ? '_id' : column;
  const direction = (query.sort_order ?? options.default_order) === 'desc' ? -1 : 1;
  return field === '_id' ? { _id: direction } : { [field]: direction, _id: direction };
}

export async function paginate<T extends Document>(
  collection: Collection<T>,
  filter: Filter<T>,
  query: PageQuery,
  options: PageOptions,
): Promise<Page<T>> {
  const { skip, limit } = pageWindow(query);
  const [items, total] = await Promise.all([
    collection.find(filter).sort(sortOf(query, options)).skip(skip).limit(limit).toArray(),
    collection.countDocuments(filter),
  ]);
  return { items: items as T[], total, skip, limit, has_more: skip + limit < total };
}

export function pageOf<T>(items: T[], total: number, skip: number, limit: number): Page<T> {
  return { items, total, skip, limit, has_more: skip + limit < total };
}
