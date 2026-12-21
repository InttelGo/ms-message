import type { MessageDoc } from '../database/documents';
import { MESSAGE_TYPES, MessageType } from '../database/schemas';

export interface ParsedIncoming {
  message: MessageDoc;
  /** Texto con el que el bot decide (texto del cliente o título del botón). */
  bot_content: string | null;
  action_id: string | null;
  run_bot: boolean;
  /** Respuesta de un formulario de WhatsApp (Flow): el JSON con el flow_token y lo que llenó el cliente. */
  flow_reply: string | null;
}

export interface ParsedStatus {
  message_id: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  /** Texto del error (código - título - detalle) para el chat. */
  error: string | null;
  /** Error estructurado para las métricas de campañas. */
  error_detail: { code: number | null; title: string | null; details: string | null } | null;
  /** Hora del evento en WhatsApp. */
  timestamp: Date | null;
}

const STORED_TYPES = new Set<string>(MESSAGE_TYPES);

/** Mensaje de la Cloud API → mensaje guardado en la conversación. */
export function parseIncoming(message: any, waId: string, profileName: string | null): ParsedIncoming {
  const type: string = message?.type ?? 'unknown';
  const seconds = Number(message?.timestamp);
  const timestamp = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
  let content: string;
  let documentUrl: string | null = null;
  let fileName: string | null = null;
  let mimeType: string | null = null;
  let location: MessageDoc['location'] = null;
  let actionId: string | null = null;
  let flowReply: string | null = null;

  switch (type) {
    case 'text':
      content = message.text?.body ?? '';
      break;
    case 'interactive':
      if (message.interactive?.type === 'button_reply') {
        content = message.interactive.button_reply?.title ?? '';
        actionId = message.interactive.button_reply?.id ?? null;
      } else if (message.interactive?.type === 'list_reply') {
        content = message.interactive.list_reply?.title ?? '';
        actionId = message.interactive.list_reply?.id ?? null;
      } else if (message.interactive?.type === 'nfm_reply') {
        content = 'Formulario respondido';
        flowReply = String(message.interactive.nfm_reply?.response_json ?? '{}');
      } else {
        content = 'Respuesta interactiva';
      }
      break;
    case 'image':
      content = message.image?.caption || 'Imagen recibida';
      documentUrl = message.image?.id ?? null;
      mimeType = message.image?.mime_type ?? null;
      break;
    case 'video':
      content = message.video?.caption || 'Video recibido';
      documentUrl = message.video?.id ?? null;
      mimeType = message.video?.mime_type ?? null;
      break;
    case 'document':
      content = message.document?.caption || message.document?.filename || 'Documento recibido';
      documentUrl = message.document?.id ?? null;
      fileName = message.document?.filename ?? null;
      mimeType = message.document?.mime_type ?? null;
      break;
    case 'audio':
      content = 'Audio recibido';
      documentUrl = message.audio?.id ?? null;
      mimeType = message.audio?.mime_type ?? null;
      break;
    case 'sticker':
      content = 'Sticker recibido';
      documentUrl = message.sticker?.id ?? null;
      mimeType = message.sticker?.mime_type ?? null;
      break;
    case 'location':
      content = `Ubicación recibida: ${message.location?.address || message.location?.name || 'Sin dirección'}`;
      location = {
        latitude: message.location?.latitude,
        longitude: message.location?.longitude,
        name: message.location?.name ?? null,
        address: message.location?.address ?? null,
      };
      break;
    case 'reaction':
      content = `Reacción: ${message.reaction?.emoji ?? ''}`.trim();
      break;
    case 'button':
      content = message.button?.text || message.button?.payload || 'Botón';
      actionId = message.button?.payload ?? null;
      break;
    case 'contacts':
      content = `Contacto recibido: ${(message.contacts ?? []).map((contact: any) => contact?.name?.formatted_name).filter(Boolean).join(', ') || 'sin nombre'}`;
      break;
    case 'system':
      content = message.system?.body || 'Mensaje de sistema';
      break;
    case 'unsupported':
      content = message.errors?.[0]?.title || 'Mensaje no soportado por WhatsApp';
      break;
    default:
      content = message.text?.body || `[Mensaje ${type}]`;
  }

  const storedType = (STORED_TYPES.has(type) && type !== 'redirection' && type !== 'template' ? type : 'text') as MessageType;
  return {
    message: {
      message_id: String(message.id),
      content,
      type: storedType,
      is_read: false,
      timestamp,
      sender: { id: waId, name: profileName ?? waId, is_client: true },
      ...(documentUrl ? { document_url: documentUrl } : {}),
      ...(fileName ? { file_name: fileName } : {}),
      ...(mimeType ? { mime_type: mimeType } : {}),
      ...(location ? { location } : {}),
      ...(actionId ? { action_id: actionId } : {}),
      ...(message.context?.id ? { reply_to: message.context.id } : {}),
    } as MessageDoc,
    bot_content: content || actionId,
    action_id: actionId,
    // El audio también pasa por el bot con su texto ("Audio recibido"): lo atiende el flujo audio_no_soportado.
    run_bot: ((type === 'text' || type === 'audio') && Boolean(content)) || ((type === 'interactive' || type === 'button') && Boolean(actionId)),
    flow_reply: flowReply,
  };
}

export function parseStatus(status: any): ParsedStatus | null {
  if (!status?.id || !['sent', 'delivered', 'read', 'failed'].includes(status.status)) return null;
  const error = status.errors?.[0];
  const code = Number(error?.code);
  const seconds = Number(status.timestamp);
  return {
    message_id: String(status.id),
    status: status.status,
    error: error ? [error.code, error.title, error.error_data?.details].filter(Boolean).join(' - ') : null,
    error_detail: error
      ? { code: Number.isInteger(code) ? code : null, title: error.title ?? error.message ?? null, details: error.error_data?.details ?? null }
      : null,
    timestamp: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null,
  };
}
