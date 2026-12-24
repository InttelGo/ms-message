import { CAMPAIGN_VARIABLES } from '../database/campaign-variables.seed';
import { receiptData, resolveParameters } from './campaigns.service';

/** Lo que manda ms-pse (TransactionReceiptWhatsapp.values). */
const VALUES = {
  payer_name: 'Ana Pérez', status: 'Aprobada', value: '$2.000', cus: '555', date: '24/12/2026 11:16 AM',
  reference: '1798128899729', bank: 'Bancolombia', identification: 'CC 123',
};
const template = { header_type: 'DOCUMENT', header_text: null, body_text: 'Hola {{1}} {{2}} {{3}} {{4}} {{5}}', buttons: [] } as any;
const variables = (names: string[]) =>
  names.map((name, index) => {
    const seed = CAMPAIGN_VARIABLES.find((variable) => variable.name === name)!;
    return { origin_type: 'service', ...seed, component: 'body', position: index + 1 } as any;
  });
const body = (names: string[], values: Record<string, string> | undefined = VALUES) =>
  resolveParameters(variables(names), { data: { ...receiptData(values), request: values } } as any, null, template).body;

describe('comprobante de pago por WhatsApp', () => {
  const expected = ['Ana Pérez', 'Aprobada', '$2.000', '555', '24/12/2026 11:16 AM'];

  it('llena las variables del comprobante', () => {
    expect(body(['comprobante_nombre', 'comprobante_estado', 'comprobante_valor', 'comprobante_cus', 'comprobante_fecha'])).toEqual(expected);
  });

  it('llena también las de cliente y transacción', () => {
    expect(body(['cliente_nombre', 'transaccion_estado', 'transaccion_valor', 'transaccion_cus', 'transaccion_fecha'])).toEqual(expected);
  });

  it('no cambia los envíos que no son un comprobante', () => {
    expect(receiptData({ token: 'x' })).toEqual({});
    expect(receiptData(undefined)).toEqual({});
  });
});
