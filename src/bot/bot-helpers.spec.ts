import { evaluateCondition, isOnlyIdentification } from './bot-helpers';
import { resolveTransition } from './bot.service';

describe('validación de cédula del bot', () => {
  it.each(['1234567890', '1.234.567.890', ' 1 234 567 ', 'CC 1234567890', 'C.C. 1.234.567', 'mi cédula es 1234567890', 'Cédula: 98765432', '‎1234567890‏', '1234567890.'])(
    'acepta %j',
    (content) => {
      expect(isOnlyIdentification(content)).toBe(true);
      expect(evaluateCondition('cedula_valida', content)).toBe(true);
      expect(evaluateCondition('es_numero', content)).toBe(true);
    },
  );

  it.each(['12345', 'hola', 'mi número es 3001234567 y mi cédula 1234567', 'tengo falla en el internet 123456', '1234567890123'])('rechaza %j', (content) => {
    expect(isOnlyIdentification(content)).toBe(false);
    expect(evaluateCondition('cedula_valida', content)).toBe(false);
  });

  it('usa la copia del mensaje que tiene la condición cuando está repetido en el grafo', async () => {
    const graph = {
      nodes: [
        { id: 'pedir_copia', type: 'automessage', position: { x: 0, y: 0 }, data: { message_key: 'solicitar_cedula' } },
        { id: 'error', type: 'automessage', position: { x: 0, y: 0 }, data: { message_key: 'error_cedula' } },
        { id: 'pedir', type: 'automessage', position: { x: 0, y: 0 }, data: { message_key: 'solicitar_cedula' } },
        { id: 'cond', type: 'condition', position: { x: 0, y: 0 }, data: { condition_type: 'cedula_valida' } },
        { id: 'falla', type: 'automessage', position: { x: 0, y: 0 }, data: { message_key: 'solicitar_falla' } },
      ],
      edges: [
        { id: 'e0', source: 'error', target: 'pedir_copia' },
        { id: 'e1', source: 'pedir', target: 'cond' },
        { id: 'e2', source: 'cond', target: 'falla', sourceHandle: 'si' },
        { id: 'e3', source: 'cond', target: 'error', sourceHandle: 'no' },
      ],
    };
    expect(await resolveTransition(graph as never, 'solicitar_cedula', 'CC 1.234.567', null)).toMatchObject({ target_message_key: 'solicitar_falla', passed: true });
    expect(await resolveTransition(graph as never, 'solicitar_cedula', 'no sé', null)).toMatchObject({ target_message_key: 'error_cedula', passed: false });
  });
});
