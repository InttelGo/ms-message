import { ObjectId } from 'mongodb';
import { resolveParameters } from '../campaigns/campaigns.service';
import type { AppConfig } from '../config/env';
import type { CampaignVariableDoc } from '../database/documents';
import { day, instantDay, money, month, PaymentClient } from './payment.client';

const variable = (name: string, origin_type: CampaignVariableDoc['origin_type'], origin_field: string): CampaignVariableDoc =>
  ({ _id: new ObjectId(), name, component: 'body', position: 0, origin_type, origin_field, default_value: null }) as CampaignVariableDoc;

const config = { services: { build_url: 'http://build', pse_url: 'http://pse', timeout_ms: 1000 } } as unknown as AppConfig;

const ok = (data: unknown) => ({ status: 200, ok: true, json: async () => ({ success: true, data }) });

describe('formato de pagos', () => {
  it('da dinero y fechas como las lee el cliente', () => {
    expect(money('50000.00')).toBe('$50.000');
    expect(money(null)).toBeNull();
    expect(day('2026-07-21')).toBe('21/07/2026');
    expect(month('2026-12-01')).toBe('diciembre de 2026');
    // 02:00 UTC del 11 es todavía el 10 en Colombia.
    expect(instantDay('2026-12-11T02:00:00Z')).toBe('10/12/2026');
  });
});

describe('PaymentClient.attach', () => {
  afterEach(() => jest.restoreAllMocks());

  it('no consulta nada si la plantilla no usa factura ni transacción', async () => {
    const fetch = jest.spyOn(global, 'fetch' as any);
    await new PaymentClient(config).attach([{ service_id: 50, data: {} }], [variable('nombre', 'service', 'client.full_name')]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('llena la última factura y transacción de cada servicio', async () => {
    const fetch = jest.spyOn(global, 'fetch' as any).mockImplementation(async (url: any) =>
      String(url).startsWith('http://build/api/v1/build/last-by-services')
        ? ok([{ service_id: 50, build_id: 9, build_at: '2026-12-01', create_at: '2026-12-02T15:00:00Z', value: 45000, total_value: 90000, status: 'Pagada', method: 'Efectivo', electronic_number: 123 }])
        : ok([{ service_id: 50, transaction_id: 4, reference: 'T-77', cus: '998', status: 'Aprobada', value: 90000, service_value: 45000, bank_name: 'Bancolombia', create_at: '2026-12-02T15:00:00Z', response_at: null, build_id: 9 }]),
    );
    const variables = [variable('mes', 'build', 'month'), variable('valor', 'build', 'value'), variable('ref', 'transaction', 'reference'), variable('estado', 'transaction', 'status')];
    const recipients = [{ service_id: 50, data: {} as Record<string, unknown> }, { service_id: 60, data: {} as Record<string, unknown> }];
    await new PaymentClient(config).attach(recipients, variables);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetch.mock.calls[0][1] as any).body)).toEqual({ service_ids: [50, 60] });
    expect(resolveParameters(variables, recipients[0]).body).toEqual(['diciembre de 2026', '$45.000', 'T-77', 'Aprobada']);
    // Sin factura ni transacción: el valor por defecto.
    expect(resolveParameters(variables, recipients[1]).body).toEqual(['-', '-', '-', '-']);
  });

  it('si ms-pse no responde, la factura igual se llena', async () => {
    jest.spyOn(global, 'fetch' as any).mockImplementation(async (url: any) => {
      if (String(url).startsWith('http://pse')) throw new Error('caído');
      return ok([{ service_id: 50, build_id: 9, build_at: '2026-12-01', value: 45000 }]);
    });
    const recipients = [{ service_id: 50, data: {} as Record<string, unknown> }];
    await new PaymentClient(config).attach(recipients, [variable('n', 'build', 'id'), variable('r', 'transaction', 'reference')]);
    expect(recipients[0].data.build).toMatchObject({ id: 9 });
    expect(recipients[0].data.transaction).toBeUndefined();
  });
});
