import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BotService } from '../bot/bot.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ConversationsService } from '../conversations/conversations.service';
import { FormsService } from '../forms/forms.service';
import { ProductsService } from '../products/products.service';
import { parseIncoming, parseStatus } from './webhook.parser';

export interface WebhookResult {
  messages: number;
  statuses: number;
  failed: number;
  /** Mensajes que no se pueden guardar nunca (sin número o sin id): reintentarlos no sirve. */
  skipped: number;
}

@Injectable()
export class WebhookService {
  private readonly log = new Logger(WebhookService.name);

  constructor(
    private readonly conversations: ConversationsService,
    private readonly campaigns: CampaignsService,
    private readonly bot: BotService,
    private readonly products: ProductsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly forms: FormsService,
  ) {}

  /** `GET /webhook`: Meta manda hub.challenge y espera recibirlo de vuelta si el token coincide. */
  verify(mode: string | undefined, token: string | undefined, challenge: string | undefined): string | null {
    if (mode !== 'subscribe' || !this.config.meta.verify_token || token !== this.config.meta.verify_token) return null;
    return challenge ?? '';
  }

  /** Firma `X-Hub-Signature-256` (si META_APP_SECRET está configurado). */
  signatureValid(raw: Buffer | undefined, signature: string | undefined): boolean {
    if (!this.config.meta.app_secret) return true;
    if (!raw || !signature?.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', this.config.meta.app_secret).update(raw).digest();
    const received = Buffer.from(signature.slice(7), 'hex');
    return received.length === expected.length && timingSafeEqual(received, expected);
  }

  async process(event: any): Promise<WebhookResult> {
    const result: WebhookResult = { messages: 0, statuses: 0, failed: 0, skipped: 0 };
    for (const entry of event?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value;
        if (!value) continue;
        // Meta puede mandar statuses y messages en el mismo payload: se procesan por separado.
        for (const raw of value.statuses ?? []) {
          const status = parseStatus(raw);
          if (!status) continue;
          result.statuses++;
          await this.conversations.applyStatus(status.message_id, status.status, status.error).catch((error) => this.fail(result, error));
          await this.campaigns.applyStatus(status.message_id, status.status, status.error_detail, status.timestamp).catch((error) => this.fail(result, error));
        }
        const contacts: any[] = value.contacts ?? [];
        const incoming: any[] = value.messages ?? [];
        // El número de la empresa que recibió el mensaje decide el producto (ventas, soporte…).
        const product = incoming.length ? await this.products.byPhoneNumberId(value.metadata?.phone_number_id) : null;
        if (incoming.length && !product) {
          result.failed += incoming.length;
          this.log.error('Webhook: no hay productos configurados; crea uno o define META_NUMBER_ID');
          continue;
        }
        for (const message of incoming) {
          const contact = contacts.find((item) => item?.wa_id === message?.from) ?? contacts[0];
          const waId = String(contact?.wa_id ?? message?.from ?? '').replace(/\D/g, '');
          if (!waId || !message?.id) {
            // No es un fallo pasajero: si se respondiera 500, Meta reintentaría el mismo evento durante días.
            // Se registra su forma (sin contenido ni datos del cliente) para poder darle soporte.
            result.skipped++;
            this.log.warn(
              `Webhook: mensaje sin ${waId ? 'id' : 'número'} descartado ` +
                `(tipo=${message?.type ?? '?'}, campos=${Object.keys(message ?? {}).join(',')}, ` +
                `contacto=${Object.keys(contact ?? {}).join(',') || 'ninguno'})`,
            );
            continue;
          }
          try {
            if (await this.conversations.exists(String(message.id))) continue;
            const profileName = contact?.profile?.name?.trim() || null;
            const parsed = parseIncoming(message, waId, profileName);
            if (parsed.flow_reply !== null) {
              // Respuesta de un formulario: se guarda y asocia; en el chat queda con las respuestas legibles.
              parsed.message.content = await this.forms
                .receive({ product: product!, wa_id: waId, message_id: String(message.id), response_json: parsed.flow_reply })
                .catch((error) => {
                  this.log.error(`Formulario (${waId}): ${error.message}`);
                  return parsed.message.content;
                });
            }
            const stored = await this.conversations.receive({ product: product!, wa_id: waId, profile_name: profileName, message: parsed.message });
            if (!stored) continue;
            result.messages++;
            if (parsed.flow_reply !== null) {
              // Aparte (el webhook responde rápido): observación del beneficio y mensaje final al cliente.
              void this.forms
                .complete(product!, waId, String(message.id))
                .catch((error) => this.log.error(`Cierre del formulario (${waId}): ${error.message}`));
            }
            // ¿Responde a una campaña? (cita la plantilla, reacciona a ella o escribe dentro de la ventana).
            await this.campaigns
              .applyInbound({
                product_id: product!._id,
                wa_id: waId,
                message_id: String(message.id),
                content: parsed.message.content ?? '',
                context_id: message.context?.id ?? message.reaction?.message_id ?? null,
                timestamp: new Date(parsed.message.timestamp),
              })
              .catch((error) => this.log.warn(`Respuesta de campaña (${waId}): ${error.message}`));
            if (parsed.run_bot && this.bot.enabledFor(product!)) {
              // El bot corre aparte: el webhook responde rápido y Meta no reintenta.
              void this.bot
                .handle({ conversation: stored.conversation, product: product!, content: parsed.bot_content ?? '', action_id: parsed.action_id })
                .catch((error) => this.log.error(`Bot (${waId}): ${error.message}`));
            }
          } catch (error) {
            this.fail(result, error);
          }
        }
      }
    }
    return result;
  }

  private fail(result: WebhookResult, error: Error): void {
    result.failed++;
    this.log.error(`Webhook: ${error.message}`);
  }
}
