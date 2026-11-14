import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { serialize } from './serialize';

export const RAW_RESPONSE = Symbol('RAW_RESPONSE');

/** Envuelve todo en `{ success: true, data }`, como el resto de microservicios. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    if (Reflect.getMetadata(RAW_RESPONSE, handler)) {
      return next.handle();
    }
    return next.handle().pipe(
      map((data) => {
        if (data instanceof StreamableFile) return data;
        return { success: true, data: serialize(data ?? null) };
      }),
    );
  }
}

/** La respuesta sale tal cual, sin sobre (archivos, verificación del webhook). */
export const RawResponse = (): MethodDecorator => (_target, _key, descriptor) => {
  Reflect.defineMetadata(RAW_RESPONSE, true, descriptor.value as object);
  return descriptor;
};
