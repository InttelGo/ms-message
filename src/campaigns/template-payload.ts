import type { CampaignTemplateDoc } from '../database/documents';
import { newFlowToken } from '../forms/flow-token';

export interface TemplateParameters {
  header?: string[];
  body?: string[];
  /** Parámetro por índice de botón (botones URL dinámicos). */
  buttons?: Record<number, string>;
  /**
   * Imagen del encabezado. WhatsApp acepta `link` (URL pública HTTPS que Meta descarga y guarda en caché) o `id`
   * (archivo subido antes a /{phone_number_id}/media; dura 30 días). Con imágenes guardadas aquí se usa `id`.
   */
  header_media?: { link: string } | { id: string; filename?: string } | null;
  /**
   * Token de los botones FLOW por índice (lo devuelve WhatsApp con la respuesta del formulario). Si falta, se genera
   * uno con el id del formulario y la respuesta se asocia por cédula o teléfono.
   */
  flow_tokens?: Record<number, string>;
}

/** Reemplaza {{1}}, {{2}}… por los parámetros (para guardar el texto que vio el cliente). */
export function renderPositional(text: string | null | undefined, params: string[] = []): string {
  return String(text ?? '').replace(/\{\{\s*(\d+)\s*\}\}/g, (match, index) => params[Number(index) - 1] ?? match);
}

/** Posiciones {{n}} de un texto, sin repetir y en orden. */
export function placeholderPositions(text: string | null | undefined): number[] {
  return [...new Set([...String(text ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1])))].sort((a, b) => a - b);
}

export interface TemplateSlot {
  component: 'header' | 'body' | 'button';
  /** {{n}} en encabezado y cuerpo; índice del botón en los botones URL dinámicos. */
  position: number;
}

/**
 * Huecos que llenan las variables de una plantilla, en el orden en que se guardan sus `variable_ids`:
 * los {{n}} del encabezado de texto, los del cuerpo y luego los botones URL con {{1}}.
 */
export function templateSlots(template: Pick<CampaignTemplateDoc, 'header_type' | 'header_text' | 'body_text' | 'buttons'>): TemplateSlot[] {
  const slots: TemplateSlot[] = [];
  if ((template.header_type ?? 'NONE').toUpperCase() === 'TEXT') {
    placeholderPositions(template.header_text).forEach((position) => slots.push({ component: 'header', position }));
  }
  placeholderPositions(template.body_text).forEach((position) => slots.push({ component: 'body', position }));
  (template.buttons ?? []).forEach((button, index) => {
    if (String(button.type).toUpperCase() === 'URL' && placeholderPositions(button.url).length > 0) slots.push({ component: 'button', position: index });
  });
  return slots;
}

/** Cuántos parámetros {{n}} usa un texto. */
export function countParameters(text: string | null | undefined): number {
  const indexes = [...String(text ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1]));
  return indexes.length ? Math.max(...indexes) : 0;
}

/** Componentes de la Cloud API para enviar una plantilla aprobada. */
export function templateComponents(template: CampaignTemplateDoc, params: TemplateParameters): unknown[] {
  const components: unknown[] = [];
  const headerType = (template.header_type ?? 'NONE').toUpperCase();
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerType) && params.header_media) {
    const kind = headerType.toLowerCase();
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: params.header_media }] });
  } else if (headerType === 'TEXT' && (params.header?.length ?? 0) > 0) {
    components.push({ type: 'header', parameters: params.header!.map((text) => ({ type: 'text', text })) });
  }
  if ((params.body?.length ?? 0) > 0) {
    components.push({ type: 'body', parameters: params.body!.map((text) => ({ type: 'text', text })) });
  }
  for (const [index, text] of Object.entries(params.buttons ?? {})) {
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text }] });
  }
  (template.buttons ?? []).forEach((button, index) => {
    if (String(button.type).toUpperCase() !== 'FLOW') return;
    const token = params.flow_tokens?.[index] ?? newFlowToken(button.form_id);
    components.push({ type: 'button', sub_type: 'flow', index: String(index), parameters: [{ type: 'action', action: { flow_token: token } }] });
  });
  return components;
}

/** Payload completo (sin `to`) de una plantilla. */
export function templatePayload(template: CampaignTemplateDoc, params: TemplateParameters): Record<string, unknown> {
  const components = templateComponents(template, params);
  return {
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      ...(components.length ? { components } : {}),
    },
  };
}

/** Texto que queda guardado en el chat. */
export function renderTemplateText(template: CampaignTemplateDoc, params: TemplateParameters): string {
  return [renderPositional(template.header_type === 'TEXT' ? template.header_text : null, params.header), renderPositional(template.body_text, params.body), template.footer_text]
    .filter((part) => part && String(part).trim())
    .join('\n\n');
}

export interface TemplatePreview {
  header:
    | { type: 'NONE' }
    | { type: 'TEXT'; text: string }
    | { type: 'IMAGE'; image_url: string | null; source: 'link' | 'campaign' | 'template' | null }
    | { type: 'DOCUMENT'; filename: string | null };
  body: string;
  footer: string | null;
  buttons: { type: string; text: string; url: string | null; phone_number: string | null }[];
}

/**
 * Cómo verá el cliente el mensaje (estilo burbuja de WhatsApp): textos con las variables ya reemplazadas,
 * encabezado y botones. Los botones URL dinámicos llevan su variable en el link.
 */
export function renderPreview(
  template: CampaignTemplateDoc,
  params: TemplateParameters,
  image: { url: string | null; source: 'link' | 'campaign' | 'template' | null } = { url: null, source: null },
): TemplatePreview {
  const headerType = (template.header_type ?? 'NONE').toUpperCase();
  const header: TemplatePreview['header'] =
    headerType === 'TEXT'
      ? { type: 'TEXT', text: renderPositional(template.header_text, params.header) }
      : headerType === 'IMAGE'
        ? { type: 'IMAGE', image_url: image.url, source: image.source }
        : headerType === 'DOCUMENT'
          ? { type: 'DOCUMENT', filename: params.header_media && 'filename' in params.header_media ? params.header_media.filename ?? null : null }
          : { type: 'NONE' };
  return {
    header,
    body: renderPositional(template.body_text, params.body),
    footer: template.footer_text ?? null,
    buttons: (template.buttons ?? []).map((button, index) => ({
      type: button.type,
      text: button.text,
      url: button.url ? renderPositional(button.url, params.buttons?.[index] !== undefined ? [params.buttons[index]] : []) : null,
      phone_number: button.phone_number ?? null,
    })),
  };
}
