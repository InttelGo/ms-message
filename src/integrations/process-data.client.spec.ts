import { resolveParameters } from '../campaigns/campaigns.service';
import type { AppConfig } from '../config/env';
import { instantTime, ProcessDataClient } from './process-data.client';

const variable = (origin_type: string, origin_field: string): any => ({ name: `${origin_type}_${origin_field}`, component: 'body', position: 0, origin_type, origin_field, default_value: null });
const config = { services: { installation_url: 'http://inst', ticket_url: 'http://ticket', work_url: 'http://work', timeout_ms: 1000 } } as unknown as AppConfig;
const users = { findByIds: jest.fn(async () => new Map([[9, { full_name: 'Luis Gómez' }]])) } as any;
const ok = (data: unknown) => ({ status: 200, ok: true, json: async () => ({ success: true, data }) });
const member = (service_id: number, identification: string) => ({ service_id, data: { service: { client: { identification } } } as Record<string, unknown> });

describe('ProcessDataClient', () => {
  afterEach(() => jest.restoreAllMocks());

  it('da la hora de Colombia y nada si solo se agendó el día', () => {
    expect(instantTime('2026-12-23T13:30:00Z')).toBe('8:30 a. m.');
    expect(instantTime('2026-12-23T17:05:00Z')).toBe('12:05 p. m.');
    expect(instantTime('2026-12-23T05:00:00Z')).toBeNull();
  });

  it('no consulta nada si la plantilla no usa procesos', async () => {
    const fetch = jest.spyOn(global, 'fetch' as any);
    await new ProcessDataClient(config, users).attach([member(50, '1')], [variable('service', 'code')]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('llena la última instalación por cédula y el ticket y la tarea por servicio', async () => {
    const calls: Record<string, unknown> = {};
    jest.spyOn(global, 'fetch' as any).mockImplementation(async (url: any, init: any) => {
      calls[String(url)] = JSON.parse(init.body);
      if (String(url).startsWith('http://inst')) return ok([{ id: 7, identification: '1001', full_name: 'Ana Pérez', status: 'FINALIZADA', installation_at: '2026-12-23T13:30:00Z', address: 'CALLE 1', operator_by: 9 }]);
      if (String(url).startsWith('http://work')) return ok([{ id: 8, service_id: 50, type: 'Traslado Externo', status: 'Pendiente', reserved_at: '2026-12-24T05:00:00Z' }]);
      throw new Error('caído');
    });
    const variables = [variable('installation', 'full_name'), variable('installation', 'id'), variable('installation', 'date'), variable('installation', 'time'), variable('installation', 'technician'), variable('work', 'type'), variable('work', 'time'), variable('ticket', 'id')];
    const recipients = [member(50, '1001'), member(60, '2002')];
    await new ProcessDataClient(config, users).attach(recipients, variables);
    expect(calls['http://inst/api/v1/installation/latest']).toEqual({ identifications: ['1001', '2002'] });
    expect(calls['http://work/api/v1/work/latest']).toEqual({ service_ids: [50, 60] });
    // ms-ticket caído: solo esa variable queda sin dato.
    expect(resolveParameters(variables, recipients[0]).body).toEqual(['Ana Pérez', '7', '23/12/2026', '8:30 a. m.', 'Luis Gómez', 'Traslado Externo', '-', '-']);
    expect(resolveParameters(variables, recipients[1]).body).toEqual(['-', '-', '-', '-', '-', '-', '-', '-']);
  });
});
