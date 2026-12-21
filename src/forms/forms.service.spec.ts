import { ObjectId } from 'mongodb';
import { FormsService } from './forms.service';
import { newFlowToken } from './flow-token';

/** Colección en memoria con lo que usa FormsService.receive. */
function memory(rows: any[] = []) {
  const matches = (row: any, filter: any) => Object.entries(filter).every(([key, value]) =>
    value instanceof ObjectId ? row[key]?.equals?.(value) : row[key] === value);
  return {
    rows,
    findOne: async (filter: any) => rows.find((row) => matches(row, filter)) ?? null,
    updateOne: async (filter: any, update: any, options: any = {}) => {
      let row = rows.find((item) => matches(item, filter));
      if (!row && options.upsert) {
        row = { _id: new ObjectId(), ...filter, ...(update.$setOnInsert ?? {}) };
        rows.push(row);
      }
      if (row) Object.assign(row, update.$set ?? {});
      return { modifiedCount: row ? 1 : 0 };
    },
  };
}

describe('Respuestas de formularios de WhatsApp', () => {
  const formId = new ObjectId();
  const form = {
    _id: formId,
    name: 'Agenda instalación',
    target_type: 'installation',
    require_document: true,
    fields: [{ key: 'horario', label: 'Horario', type: 'radio', required: true, options: [{ id: '1_manana', title: 'Mañana' }] }],
  };

  function setup(installations: Record<string, any>, sent: any[] = []) {
    const responses = memory(sent);
    const mongo = { whatsappForms: memory([form]), whatsappFormResponses: responses };
    const installationClient = {
      latestByIdentification: async (document: string) => installations[document] ?? null,
      findById: async (id: number) => Object.values(installations).find((item: any) => item.id === id) ?? null,
    };
    const service = new FormsService(mongo as any, {} as any, {} as any, {} as any, {} as any, installationClient as any, {} as any, {} as any);
    return { service, responses };
  }
  const product = { _id: new ObjectId() } as any;
  const reply = (token: string, answers: Record<string, unknown>) =>
    ({ product, wa_id: '573001112233', message_id: `wamid.${Math.random()}`, response_json: JSON.stringify({ flow_token: token, ...answers }) });

  it('sin envío previo busca la instalación por la cédula y la asocia', async () => {
    const { service, responses } = setup({ '1032456789': { id: 77, identification: '1032456789', full_name: 'Ana Pérez' } });
    const text = await service.receive(reply(newFlowToken(formId.toHexString()), { documento: '1.032.456.789', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'LINKED', target_type: 'installation', target_id: 77, match: 'document', document: '1032456789' });
    expect(text).toContain('Formulario respondido: Agenda instalación · Instalación 77');
    expect(text).toContain('Horario: Mañana');
  });

  it('si la cédula aún no tiene instalación (cliente sin crear) queda guardada sin asociar', async () => {
    const { service, responses } = setup({});
    const text = await service.receive(reply(newFlowToken(formId.toHexString()), { documento: '55667788', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'UNLINKED', target_id: null, document: '55667788' });
    expect(text).toContain('todavía no tiene instalación');
  });

  it('enviado a una instalación con otra cédula queda como MISMATCH', async () => {
    const token = newFlowToken(formId.toHexString());
    const { service, responses } = setup(
      { '1032456789': { id: 77, identification: '1032456789', full_name: 'Ana Pérez' } },
      [{ _id: new ObjectId(), form_id: formId, flow_token: token, target_type: 'installation', target_id: 77, status: 'SENT', product_id: product._id }],
    );
    await service.receive(reply(token, { documento: '99999999', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'MISMATCH', target_id: 77, match: 'sent' });
    expect(responses.rows[0].note).toContain('no es la de la instalación');
  });
});
