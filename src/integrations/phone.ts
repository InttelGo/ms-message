/** Solo dígitos. */
export const digits = (value: unknown): string => String(value ?? '').replace(/\D/g, '');

/**
 * Formas en que puede estar guardado un teléfono de WhatsApp en ms-service:
 * `573001112233` → [`573001112233`, `3001112233`, `+573001112233`].
 */
export function phoneVariants(waId: string, countryCode: string): string[] {
  const full = digits(waId);
  if (!full) return [];
  const variants = new Set<string>([full, `+${full}`]);
  if (countryCode && full.startsWith(countryCode) && full.length > countryCode.length + 6) {
    variants.add(full.slice(countryCode.length));
  }
  return [...variants];
}

/** Número local o internacional → wa_id (con indicativo, sin +). Nulo si no parece un teléfono. */
export function toWaId(phone: unknown, countryCode: string): string | null {
  const value = digits(phone);
  if (value.length < 7) return null;
  if (value.length === 10 && countryCode) {
    return `${countryCode}${value}`;
  }
  return value;
}
