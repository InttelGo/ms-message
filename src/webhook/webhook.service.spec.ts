import { WebhookService } from './webhook.service';

describe('WebhookService.process', () => {
  const product = { _id: 'p1', name: 'Ventas' };

  function service() {
    const conversations = { exists: jest.fn().mockResolvedValue(false), receive: jest.fn(), applyStatus: jest.fn() };
    const campaigns = { applyStatus: jest.fn(), applyInbound: jest.fn().mockResolvedValue(undefined) };
    const bot = { enabledFor: jest.fn().mockReturnValue(false), handle: jest.fn() };
    const products = { byPhoneNumberId: jest.fn().mockResolvedValue(product) };
    const webhook = new WebhookService(conversations as any, campaigns as any, bot as any, products as any, { meta: {} } as any, {} as any);
    return { webhook, conversations };
  }

  const event = (message: Record<string, unknown>, contacts: unknown[] = []) => ({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: '111' }, contacts, messages: [message] } }] }],
  });

  it('descarta sin marcarlo como fallido un mensaje que llega sin número, para que Meta no lo reintente', async () => {
    const { webhook, conversations } = service();

    const result = await webhook.process(event({ id: 'wamid.1', type: 'text', text: { body: 'hola' } }));

    expect(result).toEqual({ messages: 0, statuses: 0, failed: 0, skipped: 1 });
    expect(conversations.receive).not.toHaveBeenCalled();
  });

  it('descarta un mensaje sin id', async () => {
    const { webhook } = service();

    const result = await webhook.process(event({ from: '573001112233', type: 'text' }, [{ wa_id: '573001112233' }]));

    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(0);
  });
});
