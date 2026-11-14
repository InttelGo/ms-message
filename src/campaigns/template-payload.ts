import type { CampaignTemplateDoc } from '../database/documents';

export interface TemplateParameters {
  header?: string[];
  body?: string[];
  /** Parámetro por índice de botón (botones URL dinámicos). */
  buttons?: Record<number, string>;
  header_media_url?: string | null;
}

/** Reemplaza {{1}}, {{2}}… por los parámetros (para guardar el texto que vio el cliente). */
export function renderPositional(text: string | null | undefined, params: string[] = []): string {
  return String(text ?? '').replace(/\{\{\s*(\d+)\s*\}\}/g, (match, index) => params[Number(index) - 1] ?? match);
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
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerType) && params.header_media_url) {
    const kind = headerType.toLowerCase();
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: { link: params.header_media_url } }] });
  } else if (headerType === 'TEXT' && (params.header?.length ?? 0) > 0) {
    components.push({ type: 'header', parameters: params.header!.map((text) => ({ type: 'text', text })) });
  }
  if ((params.body?.length ?? 0) > 0) {
    components.push({ type: 'body', parameters: params.body!.map((text) => ({ type: 'text', text })) });
  }
  for (const [index, text] of Object.entries(params.buttons ?? {})) {
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text }] });
  }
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
