import { timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '../config/env';

export const GATEWAY_SECRET_HEADER = 'x-gateway-secret';
/** Microservicio que hace la llamada. */
export const INTERNAL_SERVICE_HEADER = 'x-internal-service';

const log = new Logger('GatewaySecret');
const MAX_PER_MINUTE = 60;

/** ¿La petición trae la llave interna? Sin GATEWAY_SECRET configurado no pasa ninguna (salvo en pruebas). */
export function hasGatewaySecret(config: AppConfig, provided: string | string[] | undefined): boolean {
  const { secret, required } = config.gateway;
  if (!secret) return !required;
  const expected = Buffer.from(secret);
  const received = Buffer.from(typeof provided === 'string' ? provided.trim() : '');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Solo se atiende lo que llega con la llave interna: la ponen los proxies, después de validar el token, y los demás
 * microservicios. Sin ella X-User-Id no vale nada. `/health` queda libre.
 */
export function gatewaySecretMiddleware(config: AppConfig) {
  if (!config.gateway.secret && config.gateway.required) {
    log.error('Falta GATEWAY_SECRET: se rechazan todas las peticiones. Usa el mismo valor en proxies y microservicios');
  }
  const record = directCallRecorder(config);
  return (request: Request, response: Response, next: NextFunction): void => {
    if (request.path === '/health') return next();
    if (!hasGatewaySecret(config, request.headers[GATEWAY_SECRET_HEADER])) {
      record(request, 403, true);
      response.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso solo a través del proxy' } });
      return;
    }
    if (config.gateway.secret && isDirectWrite(request)) {
      response.on('finish', () => record(request, response.statusCode, false));
    }
    next();
  };
}

/** Escritura con la llave que no viene de un proxy (ya la registra) ni de otro microservicio: un script, por ejemplo. */
function isDirectWrite(request: Request): boolean {
  if (request.headers['x-skip-activity'] || request.headers[INTERNAL_SERVICE_HEADER]) return false;
  if (request.method === 'POST') return !request.path.replace(/\/+$/, '').endsWith('/search');
  return ['PUT', 'PATCH', 'DELETE'].includes(request.method);
}

/** Deja la llamada en la actividad de ms-user, con tope por minuto para que un barrido no llene la tabla. */
function directCallRecorder(config: AppConfig) {
  let minute = 0;
  let count = 0;
  return (request: Request, status: number, rejected: boolean): void => {
    const path = request.originalUrl.split('?')[0].slice(0, 500);
    const ip = request.socket.remoteAddress ?? '';
    log.warn(`Llamada directa ${rejected ? 'rechazada' : 'aceptada'}: ${request.method} ${path} desde ${ip}`);
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) {
      minute = now;
      count = 0;
    }
    if (!config.gateway.secret || !config.services.user_url || ++count > MAX_PER_MINUTE) return;
    fetch(`${config.services.user_url}/api/v1/user/actividades/directas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Skip-Activity': '1', ...internalHeaders(config.gateway.secret) },
      body: JSON.stringify({
        service: 'ms-message',
        httpMethod: request.method,
        path,
        statusCode: status,
        ipAddress: ip,
        declaredUser: String(request.headers['x-user-id'] ?? '').slice(0, 30) || null,
        rejected,
      }),
      signal: AbortSignal.timeout(5000),
    }).catch((error: Error) => log.warn(`No se pudo registrar la llamada directa en ms-user: ${error.message}`));
  };
}

/** Encabezados de una llamada a otro microservicio. Nunca se mandan a terceros (Meta usa su propio cliente). */
export function internalHeaders(secret = process.env.GATEWAY_SECRET?.trim() ?? ''): Record<string, string> {
  return secret ? { [GATEWAY_SECRET_HEADER]: secret, [INTERNAL_SERVICE_HEADER]: 'ms-message' } : {};
}
