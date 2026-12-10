import { ObjectId } from 'mongodb';
import { TemplatesService } from './templates.service';

describe('TemplatesService.refreshInReview', () => {
  const build = (rows: any[], meta: any) => {
    const updates: any[] = [];
    const mongo: any = {
      campaignTemplates: {
        find: (filter: any) => ({ toArray: async () => rows.filter((row) => filter.status.$in.includes(row.status)) }),
        updateOne: async (filter: any, update: any) => { updates.push({ id: filter._id, set: update.$set }); },
      },
    };
    const products: any = { defaultProduct: async () => ({ waba_id: 'waba-1' }) };
    const service = new TemplatesService(mongo, {} as any, meta, products, {} as any);
    return { service, updates };
  };

  it('guarda el estado nuevo de las que siguen en revisión, por id o por nombre e idioma', async () => {
    const byId = { _id: new ObjectId(), name: 'contrato_venta', language: 'es', status: 'PENDING', meta_template_id: '111' };
    const byName = { _id: new ObjectId(), name: 'verificacion_identidad', language: 'es', status: 'PENDING', meta_template_id: null };
    const same = { _id: new ObjectId(), name: 'otra', language: 'es', status: 'IN_APPEAL', meta_template_id: '333' };
    const approved = { _id: new ObjectId(), name: 'hello_world', language: 'en_US', status: 'APPROVED', meta_template_id: '444' };
    const meta: any = {
      template: jest.fn(async (id: string) => (id === '111'
        ? { id: '111', status: 'APPROVED', category: 'UTILITY' }
        : { id: '333', status: 'IN_APPEAL' })),
      templatesByName: jest.fn(async () => [
        { id: '220', name: 'verificacion_identidad_v2', language: 'es', status: 'APPROVED' },
        { id: '221', name: 'verificacion_identidad', language: 'en_US', status: 'APPROVED' },
        { id: '222', name: 'verificacion_identidad', language: 'es', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' },
      ]),
    };
    const { service, updates } = build([byId, byName, same, approved], meta);

    const result = await service.refreshInReview();

    expect(result.checked).toBe(3);
    expect(result.changed).toEqual([
      { name: 'contrato_venta', language: 'es', from: 'PENDING', to: 'APPROVED' },
      { name: 'verificacion_identidad', language: 'es', from: 'PENDING', to: 'REJECTED' },
    ]);
    expect(meta.templatesByName).toHaveBeenCalledWith('verificacion_identidad', 'waba-1');
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toMatchObject({ status: 'REJECTED', rejection_reason: 'INVALID_FORMAT', meta_template_id: '222' });
  });

  it('sigue con las demás si Meta falla en una', async () => {
    const rows = [
      { _id: new ObjectId(), name: 'a', language: 'es', status: 'PENDING', meta_template_id: '1' },
      { _id: new ObjectId(), name: 'b', language: 'es', status: 'PENDING', meta_template_id: '2' },
    ];
    const meta: any = {
      template: jest.fn(async (id: string) => {
        if (id === '1') throw new Error('Meta caída');
        return { id: '2', status: 'APPROVED' };
      }),
    };
    const { service } = build(rows, meta);
    const result = await service.refreshInReview();
    expect(result.failed).toBe(1);
    expect(result.changed.map((item) => item.name)).toEqual(['b']);
  });
});
