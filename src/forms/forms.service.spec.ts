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
      lastFinishedByIdentification: async (document: string) => (installations[document]?.finished === false ? null : installations[document] ?? null),
      lastFinishedByPhone: async (phone: string) => Object.values(installations).find((item: any) => item.phone === phone) ?? null,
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

  it('si el técnico no ha finalizado la instalación la asocia y lo avisa', async () => {
    const { service, responses } = setup({ '1032456789': { id: 77, identification: '1032456789', finished: false } });
    await service.receive(reply(newFlowToken(formId.toHexString()), { documento: '1032456789', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'LINKED', target_id: 77, note: 'El técnico todavía no ha finalizado esta instalación' });
  });

  it('responde otra persona desde el teléfono de la instalación finalizada: queda para confirmar', async () => {
    const { service, responses } = setup({ '1032456789': { id: 77, identification: '1032456789', phone: '573001112233' } });
    await service.receive(reply(newFlowToken(formId.toHexString()), { documento: '55667788', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'MISMATCH', target_id: 77, match: 'phone', document: '55667788' });
  });

  it('sin cédula usa la instalación finalizada de ese teléfono', async () => {
    const { service, responses } = setup({ '1032456789': { id: 77, identification: '1032456789', phone: '573001112233' } });
    await service.receive(reply(newFlowToken(formId.toHexString()), { horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'LINKED', target_id: 77, match: 'phone' });
  });

  it.each(['work', 'ticket'])('%s: toma el último que el técnico finalizó en los servicios del cliente', async (kind) => {
    const responses = memory();
    const mongo = { whatsappForms: memory([{ ...form, target_type: kind }]), whatsappFormResponses: responses };
    const asked: any[] = [];
    const processes = {
      lastFinished: async (...args: any[]) => {
        asked.push(args);
        return args[1].includes(51) ? { id: 900, service_id: 51, end_at: new Date() } : null;
      },
    };
    const services = { collectIn: async () => [{ id: 50 }, { id: 51, client: { full_name: 'Ana Pérez' } }], findByPhone: async () => [{ id: 60 }] };
    const clients = { findByIdentification: async (document: string) => (document === '1032456789' ? { id: 15 } : null) };
    const service = new FormsService(mongo as any, {} as any, {} as any, {} as any, {} as any, {} as any, clients as any, services as any, undefined, processes as any);
    await service.receive(reply(newFlowToken(formId.toHexString()), { documento: '1032456789', horario: '1_manana' }));
    expect(responses.rows[0]).toMatchObject({ status: 'LINKED', target_type: kind, target_id: 900, target_label: 'Ana Pérez', match: 'document' });
    expect(asked[0].slice(0, 2)).toEqual([kind, [50, 51]]);
    // Por teléfono hay servicio, pero nada finalizado: queda sin asociar.
    await service.receive(reply(newFlowToken(formId.toHexString()), { horario: '1_manana' }));
    expect(responses.rows[1]).toMatchObject({ status: 'UNLINKED', target_id: null });
    expect(responses.rows[1].note).toContain('no ha finalizado');
  });
});
