import { buildFlowJson, DOCUMENT_KEY, FLOW_SCREEN, normalizeOptions, readableAnswers, validateForm } from './flow-json';
import { formIdOfToken, newFlowToken } from './flow-token';
import { parseIncoming } from '../webhook/webhook.parser';
import { templateComponents } from '../campaigns/template-payload';

const form = {
  title: 'Datos de instalación',
  intro_text: 'Ayúdanos con estos datos',
  submit_label: 'Enviar',
  require_document: true,
  fields: [
    { key: 'horario', label: 'Horario preferido', type: 'dropdown' as const, required: true, options: [{ id: '', title: 'Mañana' }, { id: '', title: 'Tarde' }] },
    { key: 'servicios', label: 'Servicios que quieres', type: 'checkbox' as const, required: false, options: [{ id: '', title: 'Internet' }, { id: '', title: 'Televisión' }] },
    { key: 'notas', label: 'Notas', type: 'textarea' as const, required: false },
  ],
};

describe('Flow JSON de los formularios', () => {
  it('arma una pantalla con la cédula primero, los campos y el botón que completa con todas las respuestas', () => {
    const json: any = buildFlowJson(form);
    const screen = json.screens[0];
    expect(screen.id).toBe(FLOW_SCREEN);
    expect(screen.terminal).toBe(true);
    const children = screen.layout.children;
    expect(children.map((child: any) => child.type)).toEqual(['TextBody', 'TextInput', 'Dropdown', 'CheckboxGroup', 'TextArea', 'Footer']);
    expect(children[1]).toMatchObject({ name: DOCUMENT_KEY, 'input-type': 'number', required: true });
    expect(children[2]['data-source']).toEqual([{ id: '1_manana', title: 'Mañana' }, { id: '2_tarde', title: 'Tarde' }]);
    expect(children[5]['on-click-action']).toEqual({
      name: 'complete',
      payload: { documento: '${form.documento}', horario: '${form.horario}', servicios: '${form.servicios}', notas: '${form.notas}' },
    });
  });

  it('rechaza lo que Meta no acepta: label largo, opciones vacías, nombres repetidos o "documento" con cédula', () => {
    const errors = validateForm({
      ...form,
      fields: [
        { key: 'nombre_completo', label: 'Nombre completo del titular', type: 'text', required: true },
        { key: 'plan', label: 'Plan', type: 'radio', required: true, options: [] },
        { key: 'plan', label: 'Plan otra vez', type: 'text', required: false },
        { key: DOCUMENT_KEY, label: 'Cédula', type: 'number', required: true },
      ],
    });
    expect(errors.join(' | ')).toMatch(/admite 20 caracteres/);
    expect(errors.join(' | ')).toMatch(/agrega opciones/);
    expect(errors.join(' | ')).toMatch(/"plan" está repetido/);
    expect(errors.join(' | ')).toMatch(/ya lo usa la cédula/);
    expect(validateForm(form)).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => ({ key: `p${i}`, label: 'Pregunta', question: 'Pregunta completa', type: 'text' as const, required: true }));
    expect(validateForm({ ...form, fields: many }).join()).toMatch(/63 elementos y Meta admite 50/);
  });

  it('muestra las respuestas con la pregunta y el título de las opciones', () => {
    const stored = { ...form, fields: form.fields.map((field) => normalizeOptions(field as any)) };
    const rows = readableAnswers(stored, { documento: '1032456789', horario: '2_tarde', servicios: ['1_internet', '2_television'], notas: 'Casa azul', flow_token: 'x' });
    expect(rows).toEqual([
      { label: 'Cédula', value: '1032456789' },
      { label: 'Horario preferido', value: 'Tarde' },
      { label: 'Servicios que quieres', value: 'Internet, Televisión' },
      { label: 'Notas', value: 'Casa azul' },
    ]);
  });

  it('el token lleva el id del formulario', () => {
    const id = '65f1a2b3c4d5e6f7a8b9c0d1';
    expect(formIdOfToken(newFlowToken(id))).toBe(id);
    expect(formIdOfToken(newFlowToken(null))).toBeNull();
    expect(formIdOfToken('unused')).toBeNull();
  });

  it('el webhook reconoce la respuesta del formulario (nfm_reply) y no la pasa al bot', () => {
    const parsed = parseIncoming(
      { id: 'wamid.1', type: 'interactive', timestamp: '1700000000', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: '{"flow_token":"t","notas":"hola"}' } } },
      '573001112233',
      'Ana',
    );
    expect(parsed.flow_reply).toBe('{"flow_token":"t","notas":"hola"}');
    expect(parsed.run_bot).toBe(false);
  });

  it('la plantilla con botón de formulario lleva el token en su componente', () => {
    const template: any = { name: 't', language: 'es', header_type: 'NONE', body_text: 'Hola', buttons: [{ type: 'QUICK_REPLY', text: 'Ok' }, { type: 'FLOW', text: 'Llenar', form_id: '65f1a2b3c4d5e6f7a8b9c0d1', flow_id: '999' }] };
    const [component]: any[] = templateComponents(template, { flow_tokens: { 1: 'mi_token' } });
    expect(component).toEqual({ type: 'button', sub_type: 'flow', index: '1', parameters: [{ type: 'action', action: { flow_token: 'mi_token' } }] });
    const [generated]: any[] = templateComponents(template, {});
    expect(formIdOfToken(generated.parameters[0].action.flow_token)).toBe('65f1a2b3c4d5e6f7a8b9c0d1');
  });
});
