import type { FormBenefitType, FormField, FormFieldType, WhatsappFormDoc } from '../database/documents';

/** Versión del Flow JSON. Sin endpoint propio: el formulario es estático y la respuesta llega por el webhook. */
export const FLOW_JSON_VERSION = '6.0';
/** Pantalla única del formulario (Meta exige mayúsculas y _). */
export const FLOW_SCREEN = 'FORMULARIO';
/** Campo que se agrega cuando el formulario pide la cédula. */
export const DOCUMENT_KEY = 'documento';

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_FIELDS = 40;
/** Máximo de componentes por pantalla en Meta. */
const MAX_COMPONENTS = 50;

/** Largo máximo del label por tipo (límites de los componentes de Meta). */
export const LABEL_MAX: Record<FormFieldType, number> = {
  text: 20,
  textarea: 20,
  number: 20,
  email: 20,
  phone: 20,
  dropdown: 20,
  radio: 30,
  checkbox: 30,
  date: 40,
};
const OPTIONS_MAX: Partial<Record<FormFieldType, number>> = { dropdown: 200, radio: 20, checkbox: 20 };
const OPTION_TITLE_MAX = 30;
const HELPER_MAX = 80;
export const TITLE_MAX = 30;
export const SUBMIT_MAX = 35;
export const INTRO_MAX = 4096;
export const QUESTION_MAX = 300;
export const BENEFIT_MAX = 200;
/** WhatsApp admite 4096 por mensaje: se deja espacio para el agradecimiento y el beneficio que van antes. */
export const CLOSING_MAX = 3500;
/** El cuerpo del mensaje admite 1024 y el beneficio se agrega al final. */
export const SEND_TEXT_MAX = 750;

type FormShape = Pick<WhatsappFormDoc, 'title' | 'intro_text' | 'submit_label' | 'fields' | 'require_document' | 'benefit_type' | 'benefit_text'>;

const BENEFIT_LABEL: Record<Exclude<FormBenefitType, 'none'>, string> = {
  promotion: 'una promoción',
  discount: 'un descuento',
  both: 'una promoción o descuento',
};

/** "un descuento: 10% en tu próxima factura", o null si el formulario no da beneficio. */
export function benefitLabel(form: Pick<WhatsappFormDoc, 'benefit_type' | 'benefit_text'>): string | null {
  const type = form.benefit_type ?? 'none';
  if (type === 'none') return null;
  const detail = form.benefit_text?.trim();
  return detail ? `${BENEFIT_LABEL[type]}: ${detail}` : BENEFIT_LABEL[type];
}

/** Campo de cédula que va primero cuando el formulario la pide. */
export function documentField(): FormField {
  return { key: DOCUMENT_KEY, label: 'Cédula', type: 'number', required: true, helper_text: 'Número de documento del titular' };
}

/** Campos que ve el cliente: la cédula (si se pide) y los del formulario. */
export function formFields(form: Pick<WhatsappFormDoc, 'fields' | 'require_document'>): FormField[] {
  const own = (form.fields ?? []).filter((field) => field.key !== DOCUMENT_KEY);
  return form.require_document ? [documentField(), ...own] : own;
}

/** Errores de un formulario frente a las reglas de Meta; vacío si se puede enviar. */
export function validateForm(form: FormShape): string[] {
  const errors: string[] = [];
  if (!form.title?.trim()) errors.push('El título es obligatorio');
  else if (form.title.trim().length > TITLE_MAX) errors.push(`El título admite ${TITLE_MAX} caracteres`);
  if (!form.submit_label?.trim()) errors.push('El texto del botón es obligatorio');
  else if (form.submit_label.trim().length > SUBMIT_MAX) errors.push(`El texto del botón admite ${SUBMIT_MAX} caracteres`);
  if ((form.benefit_text ?? '').length > BENEFIT_MAX) errors.push(`El beneficio admite ${BENEFIT_MAX} caracteres`);
  if ((form.intro_text ?? '').length > INTRO_MAX) errors.push(`La introducción admite ${INTRO_MAX} caracteres`);
  const own = form.fields ?? [];
  if (own.length === 0 && !form.require_document) errors.push('Agrega al menos un campo');
  if (own.length > MAX_FIELDS) errors.push(`Máximo ${MAX_FIELDS} campos`);
  // Cada pregunta completa es un componente más, igual que el beneficio, la introducción, la cédula y el botón.
  const components = own.length + own.filter((field) => field.question?.trim()).length + 1
    + [benefitLabel(form), form.intro_text?.trim(), form.require_document].filter(Boolean).length;
  if (components > MAX_COMPONENTS) errors.push(`El formulario suma ${components} elementos y Meta admite ${MAX_COMPONENTS}: quita campos o preguntas completas`);
  const keys = new Set<string>();
  own.forEach((field, index) => {
    const name = `Campo ${index + 1}${field.label ? ` (${field.label})` : ''}`;
    if (!KEY.test(field.key ?? '')) errors.push(`${name}: el nombre interno usa minúsculas, números y _ y empieza con letra`);
    else if (field.key === DOCUMENT_KEY && form.require_document) errors.push(`${name}: "${DOCUMENT_KEY}" ya lo usa la cédula`);
    else if (keys.has(field.key)) errors.push(`${name}: el nombre interno "${field.key}" está repetido`);
    keys.add(field.key);
    const max = LABEL_MAX[field.type];
    if (!max) {
      errors.push(`${name}: tipo ${field.type} no válido`);
      return;
    }
    if (!field.label?.trim()) errors.push(`${name}: la pregunta es obligatoria`);
    else if (field.label.trim().length > max) errors.push(`${name}: la pregunta admite ${max} caracteres en este tipo`);
    if ((field.question ?? '').length > QUESTION_MAX) errors.push(`${name}: la pregunta completa admite ${QUESTION_MAX} caracteres`);
    if ((field.helper_text ?? '').length > HELPER_MAX) errors.push(`${name}: la ayuda admite ${HELPER_MAX} caracteres`);
    const limit = OPTIONS_MAX[field.type];
    if (limit) {
      const options = field.options ?? [];
      if (options.length === 0) errors.push(`${name}: agrega opciones`);
      if (options.length > limit) errors.push(`${name}: máximo ${limit} opciones`);
      const titles = new Set<string>();
      options.forEach((option, position) => {
        const title = option.title?.trim() ?? '';
        if (!title) errors.push(`${name}: la opción ${position + 1} está vacía`);
        else if (title.length > OPTION_TITLE_MAX) errors.push(`${name}: la opción "${title}" admite ${OPTION_TITLE_MAX} caracteres`);
        else if (titles.has(title.toLowerCase())) errors.push(`${name}: la opción "${title}" está repetida`);
        titles.add(title.toLowerCase());
      });
    }
  });
  return errors;
}

/** Id de opción válido para Meta a partir del título (o su posición). */
export function optionId(title: string, index: number): string {
  const slug = String(title ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return slug ? `${index + 1}_${slug}` : `opcion_${index + 1}`;
}

/** Opciones con id (las que no lo traen lo sacan del título). */
export function normalizeOptions(field: FormField): FormField {
  if (!OPTIONS_MAX[field.type]) return { ...field, options: null };
  return {
    ...field,
    options: (field.options ?? []).map((option, index) => ({
      id: /^[a-zA-Z0-9_]{1,60}$/.test(option.id ?? '') ? option.id : optionId(option.title, index),
      title: option.title.trim(),
    })),
  };
}

const INPUT_TYPES: Partial<Record<FormFieldType, string>> = { text: 'text', number: 'number', email: 'email', phone: 'phone' };

function component(field: FormField): Record<string, unknown> {
  const base: Record<string, unknown> = { name: field.key, label: field.label.trim(), required: Boolean(field.required) };
  const helper = field.helper_text?.trim();
  const source = (field.options ?? []).map((option) => ({ id: option.id, title: option.title }));
  switch (field.type) {
    case 'textarea':
      return { type: 'TextArea', ...base, ...(helper ? { 'helper-text': helper } : {}) };
    case 'date':
      return { type: 'DatePicker', ...base, ...(helper ? { 'helper-text': helper } : {}) };
    case 'dropdown':
      return { type: 'Dropdown', ...base, 'data-source': source };
    case 'radio':
      return { type: 'RadioButtonsGroup', ...base, 'data-source': source };
    case 'checkbox':
      return { type: 'CheckboxGroup', ...base, 'data-source': source };
    default:
      return { type: 'TextInput', ...base, 'input-type': INPUT_TYPES[field.type] ?? 'text', ...(helper ? { 'helper-text': helper } : {}) };
  }
}

/**
 * Flow JSON de una sola pantalla: título, beneficio, introducción, los campos (con su pregunta completa encima) y el botón que termina el formulario y manda
 * las respuestas (`complete`). WhatsApp las entrega en el webhook como `nfm_reply`.
 */
export function buildFlowJson(form: FormShape): Record<string, unknown> {
  const fields = formFields(form).map(normalizeOptions);
  const children: Record<string, unknown>[] = [];
  const benefit = benefitLabel(form);
  if (benefit) children.push({ type: 'TextBody', text: `🎁 Al responder recibes ${benefit}`, 'font-weight': 'bold' });
  if (form.intro_text?.trim()) children.push({ type: 'TextBody', text: form.intro_text.trim() });
  for (const field of fields) {
    if (field.question?.trim()) children.push({ type: 'TextBody', text: field.question.trim(), 'font-weight': 'bold' });
    children.push(component(field));
  }
  children.push({
    type: 'Footer',
    label: form.submit_label.trim(),
    'on-click-action': {
      name: 'complete',
      payload: Object.fromEntries(fields.map((field) => [field.key, `\${form.${field.key}}`])),
    },
  });
  return {
    version: FLOW_JSON_VERSION,
    screens: [
      {
        id: FLOW_SCREEN,
        title: form.title.trim(),
        terminal: true,
        success: true,
        layout: { type: 'SingleColumnLayout', children },
      },
    ],
  };
}

/** Respuesta legible: pregunta → respuesta, con el título de las opciones en vez de su id. */
export function readableAnswers(form: Pick<WhatsappFormDoc, 'fields' | 'require_document'> | null, answers: Record<string, unknown>): { label: string; value: string }[] {
  const fields = form ? formFields(form).map(normalizeOptions) : [];
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const optionTitle = (field: FormField | undefined, value: unknown) =>
    field?.options?.find((option) => option.id === String(value))?.title ?? String(value);
  const rows: { label: string; value: string }[] = [];
  const keys = [...fields.map((field) => field.key), ...Object.keys(answers).filter((key) => !byKey.has(key) && key !== 'flow_token')];
  for (const key of keys) {
    if (!(key in answers)) continue;
    const field = byKey.get(key);
    const raw = answers[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Array.isArray(raw) ? raw.map((item) => optionTitle(field, item)).join(', ') : optionTitle(field, raw);
    rows.push({ label: field?.question?.trim() || field?.label || key, value });
  }
  return rows;
}

/** Solo los dígitos de la cédula. */
export function cleanDocument(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 5 ? digits : null;
}
