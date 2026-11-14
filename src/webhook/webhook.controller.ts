import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiException } from '../common/exceptions';
import { RawResponse } from '../common/response.interceptor';
import { WebhookService } from './webhook.service';

/** Webhook de WhatsApp. proxy-meta lo publica sin token en `/v1/mensajes/webhook`. */
@Controller('api/v1/message/webhook')
export class WebhookController {
  constructor(private readonly webhook: WebhookService) {}

  @Get()
  @RawResponse()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() response: Response,
  ): void {
    const answer = this.webhook.verify(mode, token, challenge);
    if (answer === null) throw new ForbiddenException('Token de verificación inválido');
    response.status(200).type('text/plain').send(answer);
  }

  @Post()
  @HttpCode(200)
  async receive(@Req() request: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature: string, @Body() body: any) {
    if (!this.webhook.signatureValid(request.rawBody, signature)) {
      throw new UnauthorizedException('Firma del webhook inválida');
    }
    if (!body?.entry) {
      throw new ApiException(400, 'BAD_REQUEST', 'Evento de webhook no válido');
    }
    const result = await this.webhook.process(body);
    if (result.failed > 0 && result.messages === 0 && result.statuses === 0) {
      // Meta reintenta ante un 5xx; los mensajes repetidos se descartan por message_id.
      throw new ApiException(500, 'WEBHOOK_NOT_PERSISTED', 'Webhook recibido pero no se pudieron guardar los mensajes');
    }
    return result;
  }
}
