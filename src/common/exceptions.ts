import { HttpException } from '@nestjs/common';

/** Error de negocio con código propio: sale como `{ success: false, error: { code, message } }`. */
export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message, status);
  }
}

export class BadRequest extends ApiException {
  constructor(message: string, details?: unknown) {
    super(400, 'BAD_REQUEST', message, details);
  }
}

export class NotFound extends ApiException {
  constructor(message: string) {
    super(404, 'NOT_FOUND', message);
  }
}

export class Conflict extends ApiException {
  constructor(message: string) {
    super(409, 'CONFLICT', message);
  }
}

export class BadGateway extends ApiException {
  constructor(message: string, details?: unknown) {
    super(502, 'BAD_GATEWAY', message, details);
  }
}
