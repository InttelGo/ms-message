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

/** Caracteres invisibles que WhatsApp o el teclado meten al copiar y pegar (marcas de dirección, espacios de ancho cero). */
const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
/** Palabras con que el cliente acompaña la cédula: "CC 123…", "mi cédula es 123…", "C.C. No. 123…". */
const IDENTIFICATION_WORDS = /\b(mi|el|la|es|soy|numero|nro|num|no|n|de|del|cedula|cc|c|documento|identificacion|id|ti|ce|nit)\b/g;

/**
 * El mensaje es una cédula: de 6 a 12 dígitos, con o sin puntos, comas, espacios o guiones, y a lo sumo las
 * palabras con que se suele acompañar ("CC", "mi cédula es"). Un texto con otras palabras no cuenta.
 */
export const isOnlyIdentification = (content: unknown): boolean => {
  const text = normalizeText(content).replace(INVISIBLE, '').trim();
  if (!text || extractIdentification(text) === null) return false;
  const rest = text.replace(/[\d\s.,:;#°º*()_/-]+/g, ' ').replace(IDENTIFICATION_WORDS, ' ').trim();
  return rest === '';
};

/** Condición "es_numero"/"validar_cedula": se usa para pedir la cédula, así que acepta lo mismo que cedula_valida. */
export const isIdentificationDigits = (content: unknown): boolean => isOnlyIdentification(content);

export const isOnlyNumber = (content: unknown): boolean => /^\d+$/.test(String(content ?? '').trim());

/** Número de plan del 1 al 10. */
export const extractPlanNumber = (content: unknown): number | null => {
  const trimmed = String(content ?? '').trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return value >= 1 && value <= 10 ? value : null;
};

/** Número entero entre `min` y `max` (incluidos); un límite sin definir no se revisa. */
export const extractNumberInRange = (content: unknown, min: number | null = null, max: number | null = null): number | null => {
  const text = String(content ?? '').replace(INVISIBLE, '').trim();
  if (!/^\d{1,15}$/.test(text)) return null;
  const value = Number(text);
  return (min === null || value >= min) && (max === null || value <= max) ? value : null;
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
  cedula_base_datos: 'identification_registered',
  cedula_combopay: 'identification_in_combopay',
  numero_rango: 'number_range',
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
