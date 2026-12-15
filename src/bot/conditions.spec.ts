import { AUTO_MESSAGE_DEFAULTS } from './auto-message-keys';
import { matchesRegexKey } from './bot-helpers';
import { resolveEntryMessage, resolveTransition } from './bot.service';
import { ConditionEvaluator, ConditionUnavailable, evaluateText } from './condition-evaluator';
import { FLOWS } from '../database/flows.seed';
import { ambiguousConditions, prepareGraphForSave, validateGraph } from '../flows/flow-graph';

const rule = (condition_type: string, min: number | null = null, max: number | null = null) => ({ node_id: 'c', condition_type, min, max, input_key: null });

describe('condiciones del flujo', () => {
  it.each([['3', true], ['7', true], [' 5 ', true], ['2', false], ['8', false], ['4.5', false], ['cinco', false], ['-4', false], ['', false]])('numero_rango 3 a 7 con %j', async (content, passed) => {
    expect((await evaluateText(rule('numero_rango', 3, 7), content)).passed).toBe(passed);
  });

  it('valid_number solo acepta números', async () => {
    expect((await evaluateText(rule('valid_number'), '123')).passed).toBe(true);
    expect((await evaluateText(rule('valid_number'), '12a')).passed).toBe(false);
  });

  const clients = { findByIdentification: jest.fn() };
  const combopay = { byIdentification: jest.fn() };
  const evaluator = new ConditionEvaluator(clients as never, combopay as never);

  it('busca la cédula en la base de datos y en ComboPay', async () => {
    clients.findByIdentification.mockResolvedValue({ id: 1, identification: '1234567', full_name: 'LUISA MARÍA Gil' });
    expect(await evaluator.evaluate(rule('cedula_base_datos'), 'CC 1.234.567')).toEqual({ passed: true, variables: { identification: '1234567', cedula: '1234567', nombre: 'Luisa' } });
    expect(clients.findByIdentification).toHaveBeenCalledWith('1234567');
    combopay.byIdentification.mockResolvedValue(null);
    expect((await evaluator.evaluate(rule('cedula_combopay'), '1234567')).passed).toBe(false);
    combopay.byIdentification.mockResolvedValue({ identification: '1234567', invoices: [{ name: 'Pedro Gil' }] });
    expect(await evaluator.evaluate(rule('cedula_combopay'), '1234567')).toMatchObject({ passed: true, variables: { nombre: 'Pedro' } });
  });

  it('no consulta un formato inválido y distingue un servicio caído', async () => {
    clients.findByIdentification.mockClear();
    expect((await evaluator.evaluate(rule('cedula_base_datos'), 'hola')).passed).toBe(false);
    expect(clients.findByIdentification).not.toHaveBeenCalled();
    clients.findByIdentification.mockRejectedValue(new Error('ms-client no responde'));
    await expect(evaluator.evaluate(rule('cedula_base_datos'), '1234567')).rejects.toBeInstanceOf(ConditionUnavailable);
  });
});

describe('flujos de procesos sembrados', () => {
  const processes = FLOWS.filter((flow) => flow.key.startsWith('proceso_'));
  const started = (text: string) => processes.filter((flow) => matchesRegexKey(text, flow.regex_key)).map((flow) => flow.key);

  it('tienen un grafo válido, sus mensajes existen y nacen desactivados', () => {
    expect(processes).toHaveLength(4);
    const messages = new Set(AUTO_MESSAGE_DEFAULTS.map((message) => message.key));
    expect(messages.size).toBe(AUTO_MESSAGE_DEFAULTS.length);
    for (const flow of processes) {
      const { graph, removed_edges } = prepareGraphForSave(flow.graph);
      const validation = validateGraph(graph, flow.entry_message_key);
      expect([flow.key, validation.errors, removed_edges, ambiguousConditions(graph), flow.active]).toEqual([flow.key, [], [], [], false]);
      expect(validation.message_keys.filter((key) => !messages.has(key))).toEqual([]);
      expect(resolveEntryMessage({ ...flow, graph } as never)).toBe(flow.entry_message_key);
      expect(flow.regex_key.length).toBeLessThanOrEqual(500);
    }
    for (const message of AUTO_MESSAGE_DEFAULTS) for (const action of message.actions) expect(action.title!.length).toBeLessThanOrEqual(20);
  });

  it.each([
    ['Quiero un traslado', ['proceso_traslado']],
    ['necesito mover el módem a otra pieza', ['proceso_traslado']],
    ['traslado externo por favor', ['proceso_traslado_externo']],
    ['me voy a mudar', ['proceso_traslado_externo']],
    ['cambio de dirección', ['proceso_traslado_externo']],
    ['quiero contratar el servicio', ['proceso_venta']],
    ['¿tienen cobertura en el centro?', ['proceso_venta']],
    ['no tengo internet', ['proceso_soporte']],
    ['el wifi está lento', ['proceso_soporte']],
    ['Soporte', ['proceso_soporte']],
    ['hola', []],
    ['quiero pagar mi factura', []],
  ])('%j arranca %j', (text, expected) => {
    expect(started(text)).toEqual(expected);
  });

  it('sigue la cadena formato → base de datos, y reintenta desde el error', async () => {
    const { graph } = prepareGraphForSave(processes.find((flow) => flow.key === 'proceso_traslado')!.graph);
    const evaluate = async (item: { condition_type: string | null }, content: string) =>
      item.condition_type === 'cedula_base_datos' ? { passed: content === '1234567' } : evaluateText(item as never, content);
    const step = (key: string, text: string, action: string | null = null) => resolveTransition(graph, key, text, action, null, evaluate);
    expect(await step('proceso_pedir_cedula', 'x')).toMatchObject({ target_message_key: 'error_proceso_cedula_formato', passed: false });
    expect(await step('error_proceso_cedula_formato', '7654321')).toMatchObject({ target_message_key: 'error_proceso_cedula_no_registrada', passed: false });
    expect(await step('error_proceso_cedula_no_registrada', '1234567')).toMatchObject({ target_message_key: 'proceso_tipo_traslado', passed: true });
    expect(await step('error_proceso_cedula_no_registrada', '', 'proceso_asesor_button')).toMatchObject({ target_message_key: 'proceso_pasa_a_asesor' });
    expect(await step('proceso_tipo_traslado', '', 'traslado_externo_button')).toMatchObject({ target_message_key: 'proceso_traslado_externo_direccion' });
  });
});
