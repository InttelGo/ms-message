import { normalizeText } from '../common/text';

export const PLAN_OPTIONS: Record<number, string> = {
  1: 'Internet 200 Mbps = $55.000',
  2: 'Internet 300 Mbps = $70.000',
  3: 'Internet 500 Mbps = $90.000',
  4: 'Internet 750 Mbps = $120.000',
  5: 'Internet 920 Mbps = $150.000',
  6: 'Internet 200 Mbps + TV = $80.000',
  7: 'Internet 300 Mbps + TV = $95.000',
  8: 'Internet 500 Mbps + TV = $115.000',
  9: 'Internet 750 Mbps + TV = $145.000',
  10: 'Internet 920 Mbps + TV = $175.000',
};

export const extractIdentification = (content: unknown): string | null => {
  const value = String(content ?? '').replace(/\D/g, '');
  return value.length >= 6 && value.length <= 12 ? value : null;
};

/** El mensaje es solo una cédula (dígitos con puntos, guiones o espacios). */
export const isOnlyIdentification = (content: unknown): boolean => {
  const trimmed = String(content ?? '').trim();
  return Boolean(trimmed) && /^[\d.\s-]+$/.test(trimmed) && extractIdentification(trimmed) !== null;
};

/** Cédula escrita solo con dígitos, como pide el mensaje de validación. */
export const isIdentificationDigits = (content: unknown): boolean => /^\d{6,12}$/.test(String(content ?? '').trim());

export const isOnlyNumber = (content: unknown): boolean => /^\d+$/.test(String(content ?? '').trim());

/** Número de plan del 1 al 10. */
export const extractPlanNumber = (content: unknown): number | null => {
  const trimmed = String(content ?? '').trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return value >= 1 && value <= 10 ? value : null;
};

export const planLabel = (plan: number): string | null => PLAN_OPTIONS[plan] ?? null;

/** regex_key del flujo contra el texto del cliente (sin tildes, sin distinguir mayúsculas). */
export const matchesRegexKey = (content: unknown, regexKey: string | null | undefined): boolean => {
  const pattern = String(regexKey ?? '').trim();
  const text = normalizeText(content);
  if (!pattern || !text) return false;
  try {
    return new RegExp(pattern, 'i').test(text);
  } catch {
    return false;
  }
};

const CONDITION_ALIASES: Record<string, string> = {
  cedula_valida: 'identification_valid',
  cedula_valido: 'identification_valid',
  cedula_valid: 'identification_valid',
  validar_cedula: 'identification_digits',
  es_numero: 'identification_digits',
};

export const normalizeConditionType = (type: string | null | undefined): string | null => {
  const trimmed = type?.trim();
  if (!trimmed) return null;
  return CONDITION_ALIASES[trimmed] ?? trimmed;
};

const CONDITIONS: Record<string, (content: string) => boolean> = {
  identification_valid: (content) => isOnlyIdentification(content),
  identification_digits: (content) => isIdentificationDigits(content),
  valid_number: (content) => isOnlyNumber(content),
  plan_number_1_10: (content) => extractPlanNumber(content) !== null,
};

export const evaluateCondition = (type: string | null | undefined, content: string): boolean => {
  const key = normalizeConditionType(type);
  const handler = key ? CONDITIONS[key] : undefined;
  return handler ? handler(content) : false;
};
