export const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Minúsculas sin tildes, para comparar texto del cliente. */
export const normalizeText = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

export const slugify = (value: unknown): string =>
  normalizeText(value)
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '');

export const isBlank = (value: unknown): boolean => value === undefined || value === null || String(value).trim() === '';

export const trimOrNull = (value: unknown): string | null => (isBlank(value) ? null : String(value).trim());

/** Nombre visible de un usuario de ms-user. */
export const fullName = (user: { first_name?: string | null; second_name?: string | null; first_last_name?: string | null; second_last_name?: string | null; username?: string | null } | null | undefined): string | null => {
  if (!user) return null;
  const name = [user.first_name, user.first_last_name].filter(Boolean).join(' ').trim();
  return name || user.username || null;
};
