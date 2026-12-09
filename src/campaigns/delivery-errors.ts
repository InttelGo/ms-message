/**
 * Motivos más comunes por los que un mensaje de WhatsApp no llega, según el código de Meta
 * (https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes).
 */
const REASONS: Record<number, string> = {
  131026: 'El número no tiene WhatsApp o no puede recibir el mensaje',
  131045: 'El número no está registrado en WhatsApp',
  133010: 'El número no está registrado en WhatsApp',
  131049: 'Meta no lo entregó para cuidar la experiencia del usuario (límite de mensajes de marketing)',
  131050: 'El cliente dejó de recibir mensajes de marketing de la empresa',
  131047: 'Pasaron más de 24 horas desde el último mensaje del cliente',
  131051: 'Tipo de mensaje no soportado',
  131052: 'No se pudo descargar el archivo del mensaje',
  131053: 'No se pudo subir o descargar la imagen del encabezado',
  131048: 'Límite de envíos por posible spam',
  131056: 'Demasiados mensajes seguidos al mismo número',
  131042: 'Problema con el método de pago de la cuenta de WhatsApp',
  131031: 'La cuenta de WhatsApp Business está bloqueada',
  131021: 'El número que recibe es el mismo que envía',
  130472: 'Meta excluyó el número de este envío (experimento de Meta)',
  130429: 'Se superó el límite de envíos por segundo',
  131000: 'Error interno de WhatsApp',
  131016: 'WhatsApp no está disponible en este momento',
  132000: 'La cantidad de variables no coincide con la plantilla',
  132001: 'La plantilla no existe en ese idioma o no está aprobada',
  132005: 'El texto de la plantilla con las variables es demasiado largo',
  132007: 'El contenido viola las políticas de WhatsApp',
  132012: 'Una variable tiene un formato no válido',
  132015: 'La plantilla está pausada por baja calidad',
  132016: 'La plantilla está deshabilitada',
  368: 'La cuenta está restringida temporalmente por políticas de Meta',
  100: 'Parámetro no válido en el mensaje',
};

export interface DeliveryError {
  code: number | null;
  title: string | null;
  details: string | null;
}

/** Motivo legible de por qué no le llegó; sin código conocido, lo que diga Meta. */
export function deliveryReason(error: DeliveryError | null | undefined): string {
  if (!error) return 'Meta reportó la entrega como fallida';
  if (error.code !== null && REASONS[error.code]) return REASONS[error.code];
  return error.details || error.title || 'Meta reportó la entrega como fallida';
}

/** Código numérico dentro de un mensaje de error de Meta ("(#131026) ..." o meta_code). */
export function errorCodeOf(error: unknown): number | null {
  const fromDetails = Number((error as any)?.details?.meta_code ?? (error as any)?.response?.meta_code);
  if (Number.isInteger(fromDetails) && fromDetails > 0) return fromDetails;
  const match = String((error as any)?.message ?? error ?? '').match(/\(#(\d+)\)/);
  return match ? Number(match[1]) : null;
}
