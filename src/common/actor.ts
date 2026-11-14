import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { BadRequest } from './exceptions';

export const USER_ID_HEADER = 'x-user-id';

export function parseUserId(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parsed = Number(String(value).trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Id del usuario que hace la escritura (`X-User-Id`, lo pone el proxy). Obligatorio. */
export const ActorId = createParamDecorator((_data: unknown, context: ExecutionContext): number => {
  const request = context.switchToHttp().getRequest<Request>();
  const raw = request.headers[USER_ID_HEADER];
  if (raw === undefined || String(raw).trim() === '') {
    throw new BadRequest('El encabezado X-User-Id es obligatorio');
  }
  const id = parseUserId(raw);
  if (id === null) {
    throw new BadRequest('X-User-Id debe ser numérico');
  }
  return id;
});

/** Igual que ActorId pero opcional: `null` si no viene. */
export const OptionalActorId = createParamDecorator((_data: unknown, context: ExecutionContext): number | null => {
  const request = context.switchToHttp().getRequest<Request>();
  return parseUserId(request.headers[USER_ID_HEADER]);
});
