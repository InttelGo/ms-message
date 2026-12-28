import { ApiException, BadGateway } from '../common/exceptions';
import { internalHeaders } from '../common/gateway-secret';

export interface JsonRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined | null>;
  timeout_ms: number;
}

export function withQuery(url: string, query?: JsonRequest['query']): string {
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${url}${url.includes('?') ? '&' : '?'}${text}` : url;
}

/**
 * Llama a otro microservicio que responde `{ success, data | error }`.
 * Un 4xx del otro servicio se propaga con su estado y mensaje; caída o 5xx → 502.
 */
export async function callService<T = any>(service: string, url: string, request: JsonRequest): Promise<T> {
  let response: Response;
  try {
    response = await fetch(withQuery(url, request.query), {
      method: request.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        // FormData pone su propio Content-Type (multipart con boundary).
        ...(request.body !== undefined && !(request.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(request.headers ?? {}),
        ...internalHeaders(),
      },
      body: request.body instanceof FormData ? request.body : request.body !== undefined ? JSON.stringify(request.body) : undefined,
      signal: AbortSignal.timeout(request.timeout_ms),
    });
  } catch {
    throw new BadGateway(`${service} no responde`);
  }
  const payload = await response.json().catch(() => null);
  if (response.status >= 400 && response.status < 500) {
    const error = payload?.error;
    throw new ApiException(
      response.status,
      error?.code ?? 'UPSTREAM_ERROR',
      error?.message ?? payload?.message ?? `${service} rechazó la petición`,
    );
  }
  if (!response.ok || !payload || payload.success === false) {
    throw new BadGateway(`${service} respondió con error`);
  }
  return payload.data as T;
}
