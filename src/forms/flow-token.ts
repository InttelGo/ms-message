import { randomBytes } from 'node:crypto';

const PREFIX = 'wf';
const PATTERN = /^wf_([a-f0-9]{24})_[A-Za-z0-9_-]{8,}$/;

/**
 * Token que viaja con cada formulario enviado y vuelve con la respuesta. Lleva el id del formulario para
 * reconocerlo aunque no se haya guardado el envío (botón de plantilla en una campaña).
 */
export function newFlowToken(formId: string | null | undefined): string {
  const random = randomBytes(12).toString('base64url');
  return /^[a-f0-9]{24}$/.test(String(formId ?? '')) ? `${PREFIX}_${formId}_${random}` : `${PREFIX}_${'0'.repeat(24)}_${random}`;
}

/** Id del formulario dentro del token, o null si el token no es nuestro. */
export function formIdOfToken(token: string | null | undefined): string | null {
  const match = PATTERN.exec(String(token ?? ''));
  return match && match[1] !== '0'.repeat(24) ? match[1] : null;
}
