import { ObjectId } from 'mongodb';
import type { CampaignVariableDoc } from '../database/documents';
import { resolveParameters } from './campaigns.service';
import { templateSlots } from './template-payload';

const variable = (name: string, origin_field: string, extra: Partial<CampaignVariableDoc> = {}): CampaignVariableDoc =>
  ({ _id: new ObjectId(), name, component: 'body', position: 0, origin_type: 'service', origin_field, default_value: null, ...extra }) as CampaignVariableDoc;

const recipient = {
  data: {
    phone: '573001112233',
    name: 'Ana Pérez',
    service: { id: 50, code: '1C0050', address: 'Calle 1', status: 'Activo', neighborhood: 'Centro', plan: { megas: 300 }, client: { full_name: 'Ana Pérez', identification: '1001' } },
  },
};

describe('templateSlots', () => {
  it('ordena encabezado de texto, cuerpo y botones URL dinámicos', () => {
    expect(
      templateSlots({
        header_type: 'TEXT',
        header_text: 'Hola {{1}}',
        body_text: 'Tu cuenta {{2}} y {{1}} ({{2}})',
        buttons: [{ type: 'QUICK_REPLY', text: 'Sí' }, { type: 'URL', text: 'Pagar', url: 'https://x.co/{{1}}' }],
      } as any),
    ).toEqual([
      { component: 'header', position: 1 },
      { component: 'body', position: 1 },
      { component: 'body', position: 2 },
      { component: 'button', position: 1 },
    ]);
  });
});

describe('resolveParameters', () => {
  it('usa cualquier variable en cualquier {{n}}, incluido el nombre del cliente desde el servicio', () => {
    const template = { header_type: 'TEXT', header_text: '¡Hola {{1}}!', body_text: 'Tu servicio {{1}} en {{2}} tiene {{3}} megas', buttons: [] } as any;
    const name = variable('cliente_nombre', 'client.full_name');
    const params = resolveParameters(
      [name, variable('servicio_codigo', 'code'), variable('servicio_barrio', 'neighborhood'), variable('servicio_plan_megas', 'plan.megas')],
      recipient,
      null,
      template,
    );
    expect(params.header).toEqual(['Ana Pérez']);
    expect(params.body).toEqual(['1C0050', 'Centro', '300']);
  });

  it('usa el valor por defecto o "-" si el dato está vacío', () => {
    const template = { header_type: 'NONE', body_text: '{{1}} {{2}}', buttons: [] } as any;
    const params = resolveParameters(
      [variable('servicio_mac', 'mac', { default_value: 'sin MAC' }), variable('servicio_complemento', 'complement')],
      recipient,
      null,
      template,
    );
    expect(params.body).toEqual(['sin MAC', '-']);
  });

  it('plantillas viejas (variables que no coinciden con los huecos): usa la posición de cada variable', () => {
    const template = { header_type: 'NONE', body_text: '{{1}} {{2}}', buttons: [] } as any;
    const params = resolveParameters([variable('b', 'code', { position: 2 }), variable('a', 'client.full_name', { position: 1 }), variable('c', 'id', { position: 3 })], recipient, null, template);
    expect(params.body).toEqual(['Ana Pérez', '1C0050', '50']);
  });
});
