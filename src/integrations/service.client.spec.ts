import { ServiceClient } from './service.client';

const config = { chat: { country_code: '57' }, services: { service_url: 'http://ms-service', timeout_ms: 1000 } } as any;

describe('ServiceClient.collect', () => {
  const realFetch = global.fetch;
  let urls: URL[];

  /** ms-service de mentira con `total` servicios. */
  const serve = (total: number) => {
    urls = [];
    global.fetch = jest.fn(async (input: string) => {
      const url = new URL(input);
      urls.push(url);
      const skip = Number(url.searchParams.get('skip'));
      const limit = Number(url.searchParams.get('limit'));
      const services = Array.from({ length: Math.max(0, Math.min(limit, total - skip)) }, (_, i) => ({ id: skip + i + 1 }));
      return { ok: true, status: 200, json: async () => ({ success: true, data: { services, total, hasMore: skip + limit < total } }) };
    }) as any;
  };

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('trae completas y en orden las audiencias de más de 10.000 servicios, sin eliminados', async () => {
    serve(10484);
    const found = await new ServiceClient(config).collect([{ column: 'status_id', operator: 'in', value: [1, 2] }]);
    expect(found.map((service) => service.id)).toEqual(Array.from({ length: 10484 }, (_, i) => i + 1));
    expect(urls).toHaveLength(11);
    expect(urls.every((url) => url.searchParams.get('with_deleted') === 'false')).toBe(true);
  });

  it('con una sola página no pide más', async () => {
    serve(1000);
    expect(await new ServiceClient(config).collect([])).toHaveLength(1000);
    expect(urls).toHaveLength(1);
  });

  it('pasado el tope lo dice sin traer el resto', async () => {
    serve(50001);
    await expect(new ServiceClient(config).collect([])).rejects.toThrow('50001');
    expect(urls).toHaveLength(1);
  });
});
