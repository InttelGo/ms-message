/**
 * Prueba de punta a punta contra un MongoDB real (MONGO_TEST_URL, por defecto mongodb://localhost:27099)
 * con ms-service, ms-user, ms-ticket, ms-work y la Graph API de Meta simulados en un servidor local.
 */
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MongoClient, ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { io as connect, Socket } from 'socket.io-client';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MongoService } from '../src/database/mongo.service';

jest.setTimeout(60000);

const MONGO_URL = process.env.MONGO_TEST_URL ?? 'mongodb://localhost:27099';
const DATABASE = `ms-message-e2e-${Date.now()}`;
const WA_ID = '573001112233';

interface Call {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: any;
}

const calls: Call[] = [];
let wamid = 0;
let registered456 = false;
let subscribed = false;
let flowPublished = false;

const SERVICE = {
  id: 50,
  account_number: 50,
  address: 'Calle 1 # 2-3',
  complement: 'Casa',
  mac: 'AA:BB:CC:DD:EE:FF',
  installation_at: '2024-01-10',
  status_id: 1,
  status: { id: 1, description: 'Activo' },
  type_id: 1,
  type: { id: 1, description: 'Internet' },
  client_id: 15,
  client: { id: 15, identification: '1001', full_name: 'Ana Pérez' },
  board: { id: 3, port: 1, ip: '10.0.0.1', neighborhood: { id: 2, description: 'Centro', prefijo: 'C', zone: 1 } },
  phones: [{ id: 1, number: '3001112233' }],
};

/** Segundo servicio: su número no tiene WhatsApp (Meta responde 131026). */
const SERVICE_NO_WHATSAPP = { ...SERVICE, id: 51, account_number: 51, client_id: 16, client: { id: 16, identification: '1002', full_name: 'Luis Gil' }, phones: [{ id: 2, number: '3105556677' }] };

function stub(req: IncomingMessage, res: ServerResponse, raw: string): void {
  const url = new URL(req.url ?? '/', 'http://stub');
  const body = raw ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : null;
  calls.push({ method: req.method ?? 'GET', path: url.pathname, headers: req.headers, body });
  const json = (status: number, payload: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (url.pathname === '/api/v1/service/search') {
    const filter = body?.filters?.[0];
    const values: unknown[] = Array.isArray(filter?.value) ? filter.value : [filter?.value];
    const found =
      filter?.column === 'number' && values.includes('3001112233')
        ? [SERVICE]
        : filter?.column === 'client_id'
          ? [SERVICE, SERVICE_NO_WHATSAPP].filter((service) => values.map(Number).includes(service.client_id))
        : filter?.column === 'id'
          ? [SERVICE, SERVICE_NO_WHATSAPP].filter((service) => values.map(Number).includes(service.id))
          : [];
    return json(200, { success: true, data: { services: found, total: found.length, hasMore: false } });
  }
  if (url.pathname === '/api/v1/client/search') {
    if (body?.filters?.[0]?.column === 'identification') {
      const value = body.filters[0].value;
      if (value === '500000000') return json(500, { success: false });
      const clients = value === '1000000015' ? [{ id: 15, identification: value, name1: 'ANA', name2: null, lastname1: 'Pérez', lastname2: null }] : [];
      return json(200, { success: true, data: { clients, total: clients.length } });
    }
    const ids = (body?.filters?.[0]?.value ?? []).map(Number);
    const clients = [
      { id: 15, identification: '1001', name1: 'Ana', name2: null, lastname1: 'Pérez', lastname2: null },
      { id: 17, identification: '1003', name1: 'Eva', name2: null, lastname1: 'Sin Servicio', lastname2: null },
    ].filter((client) => ids.includes(client.id));
    return json(200, { success: true, data: { clients, total: clients.length } });
  }
  if (url.pathname === '/api/v1/user/search') {
    return json(200, { success: true, data: { users: [{ id: 7, username: 'asesor', firstName: 'Laura', firstLastName: 'Gómez', color: '#1565C0' }] } });
  }
  if (url.pathname === '/api/v1/ticket/service/50' && req.method === 'GET') {
    return json(200, { success: true, data: { items: [{ id: 12, observation: 'Lento' }], total: 1, skip: 0, limit: 100, hasMore: false } });
  }
  if (url.pathname === '/api/v1/ticket/service/50' && req.method === 'POST') {
    return json(201, { success: true, data: { id: 13, ...body } });
  }
  if (url.pathname === '/api/v1/work/service/50' && req.method === 'POST') {
    return json(400, { success: false, error: { code: 'BAD_REQUEST', message: 'reserved_at es obligatorio' } });
  }
  if (url.pathname === '/graph/123/messages' || url.pathname === '/graph/456/messages') {
    if (body?.status === 'read') return json(200, { success: true });
    if (body?.to === '573105556677') return json(400, { error: { message: '(#131026) Message Undeliverable', code: 131026 } });
    return json(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${++wamid}` }] });
  }
  if (url.pathname === '/graph/123' || url.pathname === '/graph/456') {
    const id = url.pathname.split('/').pop();
    return json(200, {
      id,
      display_phone_number: id === '456' ? '+57 300 000 0456' : '+57 300 000 0123',
      verified_name: id === '456' ? 'Inttelgo Soporte' : 'Inttelgo',
      quality_rating: 'GREEN',
      status: id === '456' && !registered456 ? 'PENDING' : 'CONNECTED',
      code_verification_status: 'VERIFIED',
    });
  }
  if (url.pathname === '/graph/123/media' && req.method === 'POST') {
    return json(200, { id: `media.${calls.filter((call) => call.path === '/graph/123/media').length}` });
  }
  if (url.pathname === '/graph/app-1/uploads' && req.method === 'POST') return json(200, { id: 'upload:abc' });
  if (url.pathname === '/graph/upload:abc' && req.method === 'POST') return json(200, { h: 'handle-imagen' });
  if (url.pathname === '/graph/waba/message_templates' && req.method === 'POST') {
    return json(200, { id: '1000', status: 'PENDING', category: 'MARKETING' });
  }
  if (url.pathname === '/graph/456/register' && req.method === 'POST') {
    if (body?.pin !== '123456') return json(400, { error: { message: 'PIN incorrecto', code: 133005 } });
    registered456 = true;
    return json(200, { success: true });
  }
  if (url.pathname === '/graph/waba/subscribed_apps') {
    if (req.method === 'POST') subscribed = true;
    return json(200, req.method === 'POST' ? { success: true } : { data: subscribed ? [{ whatsapp_business_api_data: { id: 'app' } }] : [] });
  }
  if (url.pathname === '/graph/waba/phone_numbers') {
    return json(200, { data: [{ id: '123', display_phone_number: '+57 300 000 0123' }, { id: '456', display_phone_number: '+57 300 000 0456' }] });
  }
  if (url.pathname === '/graph/waba/message_templates' && req.method === 'GET') {
    return json(200, {
      data: [
        {
          id: '999',
          name: 'promo_internet',
          language: 'es',
          category: 'MARKETING',
          status: 'APPROVED',
          components: [{ type: 'BODY', text: 'Hola {{1}}, tu cuenta {{2}} tiene una promoción.' }],
        },
      ],
    });
  }
  // Plantilla 888: se edita en Meta; "prohibido" lo rechaza y la 889 tiene un carrusel.
  if (url.pathname === '/graph/888' && req.method === 'POST') {
    if (JSON.stringify(body).includes('prohibido')) return json(400, { error: { message: 'Límite de ediciones', code: 100 } });
    return json(200, { success: true });
  }
  if ((url.pathname === '/graph/888' || url.pathname === '/graph/889') && req.method === 'GET') {
    if (url.searchParams.get('fields') === 'components') return json(200, { components: [{ type: 'BODY' }, ...(url.pathname.endsWith('889') ? [{ type: 'CAROUSEL' }] : [])] });
    return json(200, { id: '888', name: 'editable', language: 'es', status: 'PENDING', category: 'UTILITY' });
  }
  // WhatsApp Flows (formularios) en la Graph API.
  if (url.pathname === '/graph/waba/flows' && req.method === 'POST') return json(200, { id: 'flow-1' });
  if (url.pathname === '/graph/flow-1/assets' && req.method === 'POST') return json(200, { success: true, validation_errors: [] });
  if (url.pathname === '/graph/flow-1/publish' && req.method === 'POST') {
    flowPublished = true;
    return json(200, { success: true });
  }
  if (url.pathname === '/graph/flow-1' && req.method === 'GET') {
    return json(200, { id: 'flow-1', status: flowPublished ? 'PUBLISHED' : 'DRAFT', validation_errors: [], preview: { preview_url: 'https://business.facebook.com/wa/manage/flows/flow-1/preview' } });
  }
  // La 90 la finalizó el técnico 7; la 91 no tiene celular.
  if (url.pathname === '/api/v1/installation/90') {
    return json(200, { success: true, data: { id: 90, identification: '5551', full_name: 'Rosa Gil', phones: '6012345678 - 311 222 3344', status: { description: 'PENDIENTE APROBACION' }, installation_at: '2026-12-22T13:30:00Z', operator_by: 7, address: 'CALLE 9' } });
  }
  if (url.pathname === '/api/v1/installation/91') {
    return json(200, { success: true, data: { id: 91, identification: '5552', full_name: 'Sin Celular', phones: '6012345678', status: { description: 'PENDIENTE APROBACION' } } });
  }
  // ms-installation: instalación 77 de la cédula 1032456789.
  if (url.pathname === '/api/v1/installation/latest' && req.method === 'POST') {
    const found = (body?.identifications ?? []).includes('1032456789') ? [{ id: 77, identification: '1032456789' }] : [];
    return json(200, { success: true, data: found });
  }
  // La 77 es la que el técnico finalizó.
  if (url.pathname === '/api/v1/installation/search' && req.method === 'POST') {
    const found = body?.filters?.[0]?.value === '1032456789' ? [{ id: 77, identification: '1032456789', full_name: 'Ana Pérez' }] : [];
    return json(200, { success: true, data: { installations: found, total: found.length } });
  }
  if (url.pathname === '/api/v1/installation/77/observations' && req.method === 'POST') {
    return json(201, { success: true, data: { id: 1 } });
  }
  if (url.pathname === '/api/v1/installation/77') {
    return json(200, { success: true, data: { id: 77, identification: '1032456789', full_name: 'Ana Pérez' } });
  }
  json(404, { error: { message: `stub: ${req.method} ${url.pathname}` } });
}

describe('ms-message (e2e)', () => {
  let stubServer: Server;
  let app: NestExpressApplication;
  let http: string;
  let mongo: MongoClient;
  let conversationId = '';
  let generalAreaId = '';

  const webhook = (value: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/message/webhook')
      .send({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', ...value } }] }] });

  /** Pasa 3 h atrás los mensajes de asesores: ya no está atendiendo y el bot vuelve a contestar texto libre. */
  const ageAdvisorMessages = () =>
    mongo.db(DATABASE).collection('conversation').updateMany(
      { 'messages.sender.is_client': false },
      { $inc: { 'messages.$[m].timestamp': -3 * 60 * 60 * 1000 } },
      { arrayFilters: [{ 'm.sender.is_client': false, 'm.sender.id': { $nin: ['bot', 'campaign'] } }] },
    );

  const inbound = (id: string, text: string, extra: Record<string, unknown> = {}) =>
    webhook({
      contacts: [{ wa_id: WA_ID, profile: { name: 'Anita' } }],
      messages: [{ from: WA_ID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text }, ...extra }],
    });

  beforeAll(async () => {
    stubServer = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => stub(req, res, raw));
    });
    await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve));
    const stubUrl = `http://127.0.0.1:${(stubServer.address() as AddressInfo).port}`;

    Object.assign(process.env, {
      APP_ENV: 'test',
      APP_SEED: 'true',
      MONGO_URL,
      MONGO_DATABASE: DATABASE,
      MS_SERVICE_URL: stubUrl,
      MS_CLIENT_URL: stubUrl,
      MS_USER_URL: stubUrl,
      MS_TICKET_URL: stubUrl,
      MS_WORK_URL: stubUrl,
      MS_INSTALLATION_URL: stubUrl,
      META_GRAPH_URL: `${stubUrl}/graph`,
      META_TOKEN: 'test-token',
      META_NUMBER_ID: '123',
      // Sin número de soporte no se siembra: la prueba de productos lo agrega por la API.
      META_SUPPORT_NUMBER_ID: '',
      META_WABA_ID: 'waba',
      META_VERIFY_TOKEN: 'verify-me',
      META_APP_SECRET: '',
      META_APP_ID: 'app-1',
      CAMPAIGN_MEDIA_DIRECTORY: `/tmp/ms-message-e2e-media-${Date.now()}`,
      META_SEND_READ_RECEIPTS: 'false',
      BOT_ENABLED: 'true',
      CHAT_SCHEDULE_FILE: 'config/does-not-exist.json',
      CAMPAIGN_WORKER_ENABLED: 'false',
      TICKET_ORIGIN_ID: '3',
    });
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    http = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    mongo = await new MongoClient(MONGO_URL).connect();
  });

  afterAll(async () => {
    await mongo?.db(DATABASE).dropDatabase();
    await mongo?.close();
    await app?.close();
    await new Promise((resolve) => stubServer?.close(resolve));
  });

  it('verifica el webhook con hub.challenge', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/message/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' })
      .expect(200)
      .expect('42');
    const denied = await request(app.getHttpServer()).get('/api/v1/message/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '42' });
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
  });

  it('siembra las áreas y valida los datos', async () => {
    const select = await request(app.getHttpServer()).get('/api/v1/message/areas/select').expect(200);
    const general = select.body.data.items.find((item: any) => item.key === 'general');
    expect(general).toBeTruthy();
    generalAreaId = general.value;

    const missingActor = await request(app.getHttpServer()).post('/api/v1/message/areas').send({ name: 'Cobranza' });
    expect(missingActor.status).toBe(400);
    expect(missingActor.body.error.message).toContain('X-User-Id');

    const created = await request(app.getHttpServer())
      .post('/api/v1/message/areas')
      .set('X-User-Id', '7')
      .send({ name: 'Cobranza', usuario: { id: 7 }, origen: 'administrativo' })
      .expect(201);
    expect(created.body.data).toMatchObject({ name: 'Cobranza', key: 'cobranza', create_by: 7 });
    expect(created.body.data.create_user).toMatchObject({ id: 7, full_name: 'Laura Gómez' });

    const duplicated = await request(app.getHttpServer()).post('/api/v1/message/areas').set('X-User-Id', '7').send({ name: 'Cobranza' });
    expect(duplicated.status).toBe(409);
  });

  it('crea la conversación al llegar el primer mensaje y busca el servicio por teléfono', async () => {
    const response = await inbound('wamid.in.1', 'Buenas, no tengo internet').expect(200);
    expect(response.body.data).toMatchObject({ messages: 1, failed: 0 });

    // El mismo webhook repetido no duplica el mensaje.
    await inbound('wamid.in.1', 'Buenas, no tengo internet').expect(200);

    const list = await request(app.getHttpServer()).get('/api/v1/message/conversations').query({ area_id: generalAreaId }).expect(200);
    expect(list.body.data.total).toBe(1);
    const item = list.body.data.items[0];
    conversationId = item.id;
    expect(item).toMatchObject({ phone: WA_ID, name: 'Ana Pérez', service_id: 50, service_ids: [50], area_id: generalAreaId, unread_count: 1 });
    expect(item.messages).toBeUndefined();
    expect(item.last_message).toMatchObject({ message_id: 'wamid.in.1', is_read: false, sender: { id: WA_ID, is_client: true } });

    const searchPhone = calls.find((call) => call.path === '/api/v1/service/search' && call.body?.filters?.[0]?.column === 'number');
    expect(searchPhone?.body.filters[0].value).toEqual(expect.arrayContaining([WA_ID, '3001112233']));
  });

  it('trae los datos del servicio al consultar la conversación por id', async () => {
    const detail = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}`).expect(200);
    expect(detail.body.data).toMatchObject({
      id: conversationId,
      area: { key: 'general' },
      total_messages: 1,
      service: { id: 50, code: '1C0050', address: 'Calle 1 # 2-3', client: { full_name: 'Ana Pérez', identification: '1001' } },
      last_client_message: { message_id: 'wamid.in.1' },
    });
    expect(detail.body.data.services).toHaveLength(1);
  });

  it('muestra quién está escribiendo al consultar los mensajes', async () => {
    const socket: Socket = connect(http, { transports: ['websocket'], extraHeaders: { 'x-user-id': '7' }, forceNew: true });
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    socket.emit('conversation:join', { conversation_id: conversationId });
    socket.emit('conversation:typing', { conversation_id: conversationId, is_typing: true, area_id: generalAreaId });
    await new Promise((resolve) => setTimeout(resolve, 200));

    const page = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).query({ limit: 10 }).expect(200);
    expect(page.body.data.typing_users).toEqual([{ id: 7, name: 'Laura Gómez' }]);
    expect(page.body.data.items.map((message: any) => message.message_id)).toEqual(['wamid.in.1']);

    socket.emit('conversation:typing', { conversation_id: conversationId, is_typing: false });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).expect(200);
    expect(after.body.data.typing_users).toEqual([]);
    socket.disconnect();
  });

  it('envía un mensaje del asesor por Meta y lo emite por socket', async () => {
    const socket: Socket = connect(http, { transports: ['websocket'], extraHeaders: { 'x-user-id': '7' }, forceNew: true });
    const event = new Promise<any>((resolve) => socket.on('message:created', resolve));
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

    const sent = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages`)
      .set('X-User-Id', '7')
      .send({ type: 'text', content: 'Hola Ana, ya revisamos tu servicio. Costo $55.000' })
      .expect(201);
    expect(sent.body.data.message).toMatchObject({ type: 'text', status: 'sent', sender: { id: 7, name: 'Laura Gómez', is_client: false } });

    const metaCall = calls.filter((call) => call.path === '/graph/123/messages').pop();
    expect(metaCall?.body).toMatchObject({ messaging_product: 'whatsapp', to: WA_ID, type: 'text', text: { body: 'Hola Ana, ya revisamos tu servicio. Costo $55.000' } });
    expect(metaCall?.headers.authorization).toBe('Bearer test-token');

    const payload = await event;
    expect(payload).toMatchObject({ origin: 'agent', area_id: generalAreaId, conversation: { id: conversationId }, message: { content: 'Hola Ana, ya revisamos tu servicio. Costo $55.000' } });
    socket.disconnect();
  });

  it('reintenta un mensaje que falló', async () => {
    const sent = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages`)
      .set('X-User-Id', '7')
      .send({ type: 'text', content: 'Mensaje que va a fallar' })
      .expect(201);
    const failedId = sent.body.data.message.message_id;
    // Aún no falló: no se deja reintentar.
    await request(app.getHttpServer()).post(`/api/v1/message/conversations/${conversationId}/messages/${failedId}/retry`).set('X-User-Id', '7').expect(400);
    await webhook({ statuses: [{ id: failedId, status: 'failed', errors: [{ code: 131000, title: 'Something went wrong' }] }] }).expect(200);

    const before = calls.length;
    const retried = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages/${failedId}/retry`)
      .set('X-User-Id', '7')
      .expect(200);
    expect(retried.body.data).toMatchObject({ retried: failedId, message: { type: 'text', content: 'Mensaje que va a fallar', status: 'sent', retry_of: failedId } });
    const call = calls.slice(before).find((c) => /\/graph\/\d+\/messages/.test(c.path));
    expect(call?.body).toMatchObject({ to: WA_ID, type: 'text', text: { body: 'Mensaje que va a fallar' } });
    // Ya reintentado: no otra vez.
    await request(app.getHttpServer()).post(`/api/v1/message/conversations/${conversationId}/messages/${failedId}/retry`).set('X-User-Id', '7').expect(400);
    const doc = await mongo.db(DATABASE).collection('conversation').findOne({ 'messages.message_id': failedId }, { projection: { 'messages.$': 1 } });
    expect(doc?.messages[0]).toMatchObject({ status: 'failed', retried_by: retried.body.data.message.message_id });
  });

  it('marca leídos y aplica los estados de entrega del webhook', async () => {
    const read = await request(app.getHttpServer())
      .put(`/api/v1/message/conversations/${conversationId}/messages/wamid.in.1`)
      .send({ is_read: true })
      .expect(200);
    expect(read.body.data).toMatchObject({ is_read: true, unread_count: 0 });

    const status = await webhook({ statuses: [{ id: 'wamid.out.1', status: 'read', timestamp: '1', recipient_id: WA_ID }] }).expect(200);
    expect(status.body.data.statuses).toBe(1);
    const page = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).expect(200);
    expect(page.body.data.items.find((message: any) => message.message_id === 'wamid.out.1')).toMatchObject({ status: 'read', is_read: true });

    const summary = await request(app.getHttpServer()).get('/api/v1/message/conversations/status').query({ area_id: generalAreaId }).expect(200);
    expect(summary.body.data).toEqual([
      { key: 'unread', label: 'No leídos', total: 0 },
      { key: 'read', label: 'Leídos', total: 1 },
    ]);
  });

  it('consulta y crea procesos del cliente en ms-ticket y ms-work', async () => {
    const tickets = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/tickets`).expect(200);
    expect(tickets.body.data).toMatchObject({ service_id: 50, total: 1, items: [{ id: 12 }] });

    const created = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/tickets`)
      .set('X-User-Id', '7')
      .send({ observation: 'Sin internet', reserved_at: '2026-11-14', type_id: 1, usuario: { id: 7 }, origen: 'administrativo' })
      .expect(201);
    expect(created.body.data).toMatchObject({ id: 13, origin_id: 3 });
    const ticketCall = calls.filter((call) => call.path === '/api/v1/ticket/service/50' && call.method === 'POST').pop();
    expect(ticketCall?.headers['x-user-id']).toBe('7');
    expect(ticketCall?.body.usuario).toBeUndefined();

    const work = await request(app.getHttpServer()).post(`/api/v1/message/conversations/${conversationId}/works`).set('X-User-Id', '7').send({ observation: 'Traslado' });
    expect(work.status).toBe(400);
    expect(work.body.error.message).toBe('reserved_at es obligatorio');

    const other = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/tickets`).query({ service_id: 99 });
    expect(other.status).toBe(400);
  });

  it('redirige guardando solo el área y el contenido', async () => {
    const areas = await request(app.getHttpServer()).get('/api/v1/message/areas/select').expect(200);
    const support = areas.body.data.items.find((item: any) => item.key === 'soporte');
    const redirected = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/redirection`)
      .set('X-User-Id', '7')
      .send({ area_id: support.value, content: 'Cliente reporta caída del servicio' })
      .expect(201);
    expect(redirected.body.data.conversation.area_id).toBe(support.value);
    expect(redirected.body.data.message).toMatchObject({
      type: 'redirection',
      content: 'Cliente reporta caída del servicio',
      redirection: { area: { id: support.value, key: 'soporte', name: 'Soporte' } },
    });
    expect(Object.keys(redirected.body.data.message.redirection)).toEqual(['area']);

    const detail = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}`).expect(200);
    expect(detail.body.data.redirections).toHaveLength(1);
    const timeline = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).expect(200);
    expect(timeline.body.data.items.some((message: any) => message.type === 'redirection')).toBe(false);
  });

  it('arranca el flujo del bot con el regex y responde con botones', async () => {
    const actor = { 'X-User-Id': '7' };
    // El asesor de la prueba anterior escribió hace segundos: se envejece para que el saludo arranque el menú.
    await ageAdvisorMessages();
    // La siembra ya crea flujo_principal: la prueba arma el suyo.
    await mongo.db(DATABASE).collection('conversation_flows').deleteOne({ key: 'flujo_principal' });
    await request(app.getHttpServer()).post('/api/v1/message/auto-messages').set(actor).send({ key: 'menu_principal', title: 'Menú', content: '¡Hola! ¿En qué te ayudamos?' }).expect(201);
    const flow = await request(app.getHttpServer())
      .post('/api/v1/message/flows')
      .set(actor)
      .send({
        key: 'flujo_principal',
        name: 'Principal',
        entry_message_key: 'menu_principal',
        regex_key: 'hola|buenos dias',
        graph: {
          nodes: [
            { id: 'm1', type: 'automessage', position: { x: 0, y: 0 }, data: { messageKey: 'menu_principal' } },
            { id: 'b1', type: 'button', position: { x: 0, y: 100 }, data: { actionId: 'soporte', label: 'Soporte' } },
            { id: 'm2', type: 'automessage', position: { x: 0, y: 200 }, data: { message_key: 'soporte_tecnico' } },
          ],
          edges: [
            { id: 'e1', source: 'm1', target: 'b1' },
            { id: 'e2', source: 'b1', target: 'm2' },
            { id: 'e3', source: 'm2', target: 'ghost' },
          ],
        },
      })
      .expect(201);
    expect(flow.body.data.removed_edges).toEqual([{ id: 'e3', source: 'm2', target: 'ghost', reason: 'orphan' }]);
    expect(flow.body.data.flow.graph.nodes[0].data).toMatchObject({ message_key: 'menu_principal', ends_flow: false });
    expect(flow.body.data.synced_message_keys).toEqual(['menu_principal']);

    const before = calls.filter((call) => call.path === '/graph/123/messages').length;
    await inbound('wamid.in.2', 'Holá, buenos días').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const menu = calls.filter((call) => call.path === '/graph/123/messages').slice(before)[0];
    expect(menu?.body).toMatchObject({ type: 'interactive', interactive: { type: 'button', action: { buttons: [{ type: 'reply', reply: { id: 'soporte', title: 'Soporte' } }] } } });

    await inbound('wamid.in.3', 'Soporte', { type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'soporte', title: 'Soporte' } } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const reply = calls.filter((call) => call.path === '/graph/123/messages').pop();
    expect(reply?.body).toMatchObject({ type: 'text', text: { body: expect.stringContaining('302 213 9106') } });

    const state = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(state.body.data).toMatchObject({ user_id: WA_ID, flow_key: 'flujo_principal', current_message_key: 'soporte_tecnico', status: 'waiting_agent' });

    // Una nota de voz: el bot pide que escriba; una segunda seguida no repite el aviso ni mueve el flujo.
    const voice = { type: 'audio', text: undefined, audio: { id: 'media-audio-1', mime_type: 'audio/ogg; codecs=opus', voice: true } };
    const beforeAudio = calls.filter((call) => call.path === '/graph/123/messages').length;
    await inbound('wamid.in.audio.1', '', voice).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const audioReplies = calls.filter((call) => call.path === '/graph/123/messages').slice(beforeAudio);
    expect(audioReplies).toHaveLength(1);
    expect(audioReplies[0].body).toMatchObject({ type: 'text', text: { body: expect.stringContaining('no permite reproducir audios') } });
    await inbound('wamid.in.audio.2', '', { ...voice, audio: { ...voice.audio, id: 'media-audio-2' } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls.filter((call) => call.path === '/graph/123/messages').slice(beforeAudio)).toHaveLength(1);
    const after = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(after.body.data).toMatchObject({ current_message_key: 'soporte_tecnico' });
  });

  it('finaliza el flujo en curso cuando el cliente escribe "asesor"', async () => {
    // Usa el flujo_principal de la prueba anterior: "hola" lo arranca y queda en el menú (activo).
    await inbound('wamid.in.advisor.1', 'hola').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const started = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(started.body.data).toMatchObject({ current_message_key: 'menu_principal', status: 'active' });

    const before = calls.filter((call) => call.path === '/graph/123/messages').length;
    await inbound('wamid.in.advisor.2', 'Quiero hablar con un ASESÓR').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const closed = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(closed.body.data).toMatchObject({ flow_key: 'flujo_principal', current_message_key: 'menu_principal', status: 'closed' });

    // Cerrado: el botón del menú ya no avanza el flujo y el bot no responde.
    await inbound('wamid.in.advisor.3', 'Soporte', { type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'soporte', title: 'Soporte' } } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls.filter((call) => call.path === '/graph/123/messages').slice(before)).toHaveLength(0);
    const still = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(still.body.data).toMatchObject({ current_message_key: 'menu_principal', status: 'closed' });
  });

  it('finaliza el flujo en curso cuando interviene un asesor', async () => {
    await inbound('wamid.in.agent.flow.1', 'hola').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const started = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(started.body.data).toMatchObject({ current_message_key: 'menu_principal', status: 'active' });

    await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages`)
      .set('X-User-Id', '7')
      .send({ type: 'text', content: 'Hola, te atiendo yo' })
      .expect(201);
    const closed = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(closed.body.data).toMatchObject({ flow_key: 'flujo_principal', current_message_key: 'menu_principal', status: 'closed' });

    // Cerrado: el botón del menú ya no avanza el flujo.
    const before = calls.filter((call) => call.path === '/graph/123/messages').length;
    await inbound('wamid.in.agent.flow.2', 'Soporte', { type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'soporte', title: 'Soporte' } } }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls.filter((call) => call.path === '/graph/123/messages').slice(before)).toHaveLength(0);

    // El cliente le contesta el saludo al asesor: el bot no arranca el menú, la respuesta es para el asesor.
    await inbound('wamid.in.agent.flow.3', 'Buenos dias').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls.filter((call) => call.path === '/graph/123/messages').slice(before)).toHaveLength(0);

    // Pasado el tiempo de atención del asesor (BOT_ADVISOR_SILENCE_MINUTES), un saludo sí vuelve a abrir el menú.
    await ageAdvisorMessages();
    await inbound('wamid.in.agent.flow.4', 'Buenos dias').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const later = await request(app.getHttpServer()).get(`/api/v1/message/flow-user-states/${WA_ID}`).expect(200);
    expect(later.body.data).toMatchObject({ current_message_key: 'menu_principal', status: 'active' });
  });

  it('pide la cédula en pago y en soporte sin mezclar las ramas, y solo en el producto del flujo', async () => {
    const actor = { 'X-User-Id': '7' };
    const http = () => request(app.getHttpServer());
    for (const key of ['menu_cedulas', 'error_pago', 'error_soporte', 'falla_soporte']) {
      await http().post('/api/v1/message/auto-messages').set(actor).send({ key, title: key, content: key }).expect(201);
    }
    const message = (id: string, key: string) => ({ id, type: 'automessage', position: { x: 0, y: 0 }, data: { message_key: key } });
    const button = (id: string, title: string) => ({ id, type: 'button', position: { x: 0, y: 0 }, data: { action_id: id.slice(2), label: title } });
    const condition = (id: string) => ({ id, type: 'condition', position: { x: 0, y: 0 }, data: { condition_type: 'cedula_valida' } });
    const edge = (source: string, target: string, sourceHandle?: string) => ({ id: `${source}-${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}) });
    const body = {
      name: 'Cédulas',
      entry_message_key: 'menu_cedulas',
      regex_key: 'probar cedulas',
      graph: {
        nodes: [
          message('menu', 'menu_cedulas'), button('b_ir_pago', 'Pagar'), button('b_ir_soporte', 'Soporte'),
          // La misma solicitud en las dos ramas, y una copia sin salidas para volver después de cada error.
          message('pide_pago', 'solicitar_identificacion'), condition('c_pago'), message('link', 'link_pago_generado'), message('err_pago', 'error_pago'), message('otra_pago', 'solicitar_identificacion'),
          message('pide_sop', 'solicitar_identificacion'), condition('c_sop'), message('falla', 'falla_soporte'), message('err_sop', 'error_soporte'), message('otra_sop', 'solicitar_identificacion'),
        ],
        edges: [
          edge('menu', 'b_ir_pago'), edge('menu', 'b_ir_soporte'), edge('b_ir_pago', 'pide_pago'), edge('b_ir_soporte', 'pide_sop'),
          edge('pide_pago', 'c_pago'), edge('c_pago', 'link', 'si'), edge('c_pago', 'err_pago', 'no'), edge('err_pago', 'otra_pago'),
          edge('pide_sop', 'c_sop'), edge('c_sop', 'falla', 'si'), edge('c_sop', 'err_sop', 'no'), edge('err_sop', 'otra_sop'),
        ],
      },
    };
    await http().post('/api/v1/message/flows').set(actor).send({ key: 'cedulas', ...body }).expect(201);
    const db = mongo.db(DATABASE);
    const keysAfter = async (send: () => Promise<unknown>): Promise<string[]> => {
      const count = async () => ((await db.collection('conversation').findOne({ phone: WA_ID }))?.messages ?? []).filter((item: any) => !item.sender?.is_client);
      const before = (await count()).length;
      await send();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return (await count()).slice(before).map((item: any) => item.bot_key);
    };
    const tap = (id: string, action: string) => inbound(id, action, { type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: action, title: action } } }).expect(200);

    expect(await keysAfter(() => inbound('wamid.in.ced.1', 'probar cedulas').expect(200))).toEqual(['menu_cedulas']);
    expect(await keysAfter(() => tap('wamid.in.ced.2', 'ir_soporte'))).toEqual(['solicitar_identificacion']);
    // Mal escrita dos veces: solo el error de soporte, también después de volver a pedirla.
    expect(await keysAfter(() => inbound('wamid.in.ced.3', '12x').expect(200))).toEqual(['error_soporte', 'solicitar_identificacion']);
    expect(await keysAfter(() => inbound('wamid.in.ced.4', 'no sé').expect(200))).toEqual(['error_soporte', 'solicitar_identificacion']);
    expect(await keysAfter(() => inbound('wamid.in.ced.5', '1234567890').expect(200))).toEqual(['falla_soporte']);

    // Dos mensajes a la vez: se atienden en orden y el segundo ya está dentro del flujo.
    expect(
      await keysAfter(() => Promise.all([inbound('wamid.in.ced.6', 'probar cedulas').expect(200), inbound('wamid.in.ced.7', 'probar cedulas').expect(200)])),
    ).toHaveLength(2);
    expect(await keysAfter(() => tap('wamid.in.ced.8', 'ir_pago'))).toEqual(['solicitar_identificacion']);
    expect(await keysAfter(() => inbound('wamid.in.ced.9', '12x').expect(200))).toEqual(['error_pago', 'solicitar_identificacion']);

    // Con producto: en la lista sale cuál y en los demás números no arranca.
    const other = new ObjectId();
    await db.collection('products').insertOne({ _id: other, key: 'otro', name: 'Otro', phone_number_id: '999', bot_enabled: true, is_default: false, active: true, create_at: new Date(), delete_at: null });
    await http().put('/api/v1/message/flows/key/cedulas').set(actor).send({ ...body, product_ids: [String(other), String(new ObjectId())] }).expect(404);
    await http().put('/api/v1/message/flows/key/cedulas').set(actor).send({ ...body, product_ids: [String(other), String(other)] }).expect(200);
    // Sin el campo se conserva.
    await http().put('/api/v1/message/flows/key/cedulas').set(actor).send(body).expect(200);
    const found = await http().post('/api/v1/message/flows/search').send({ filters: [{ column: 'product_ids', operator: 'equals', value: String(other) }] }).expect(200);
    expect(found.body.data.items).toHaveLength(1);
    expect(found.body.data.items[0]).toMatchObject({ key: 'cedulas', product_ids: [String(other)], products: [{ id: String(other), name: 'Otro' }] });
    const editor = await http().get('/api/v1/message/flows/key/cedulas/graph').expect(200);
    expect(editor.body.data).toMatchObject({ product_ids: [String(other)], active: true });
    await db.collection('flow_user_states').deleteMany({ user_id: WA_ID });
    expect(await keysAfter(() => inbound('wamid.in.ced.10', 'probar cedulas').expect(200))).toEqual([]);
    // Los guardados con un solo producto pasan a la lista al arrancar.
    await db.collection('conversation_flows').updateOne({ key: 'cedulas' }, { $set: { product_id: other }, $unset: { product_ids: '' } });
    await app.get(MongoService).onModuleInit();
    expect((await http().get('/api/v1/message/flows/key/cedulas').expect(200)).body.data).toMatchObject({ product_ids: [String(other)] });
    expect(await db.collection('conversation_flows').countDocuments({ product_id: { $exists: true } })).toBe(0);
    // En los dos números.
    const main = await db.collection('products').findOne({ is_default: true });
    await http().put('/api/v1/message/flows/key/cedulas').set(actor).send({ ...body, product_ids: [String(other), String(main!._id)] }).expect(200);
    expect(await keysAfter(() => inbound('wamid.in.ced.12', 'probar cedulas').expect(200))).toEqual(['menu_cedulas']);
    await db.collection('flow_user_states').deleteMany({ user_id: WA_ID });
    // De vuelta a todos los números.
    await http().put('/api/v1/message/flows/key/cedulas').set(actor).send({ ...body, product_ids: [] }).expect(200);
    expect(await keysAfter(() => inbound('wamid.in.ced.11', 'probar cedulas').expect(200))).toEqual(['menu_cedulas']);

    await db.collection('products').deleteOne({ _id: other });
    await db.collection('conversation_flows').deleteOne({ key: 'cedulas' });
  });

  it('atiende el proceso de soporte sembrado: cédula en la base de datos y opción de 1 a 4', async () => {
    const http = () => request(app.getHttpServer());
    const flow = (await http().get('/api/v1/message/flows/key/proceso_soporte').expect(200)).body.data;
    expect(flow.active).toBe(false);
    const replies = async (id: string, text: string): Promise<{ key: string | null; content: string }[]> => {
      const read = async () => ((await mongo.db(DATABASE).collection('conversation').findOne({ phone: WA_ID }))?.messages ?? []).filter((item: any) => !item.sender?.is_client);
      const before = (await read()).length;
      await inbound(id, text).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 700));
      return (await read()).slice(before).map((item: any) => ({ key: item.bot_key, content: item.content }));
    };
    // Sembrado pero apagado: no le responde a nadie.
    expect(await replies('wamid.in.sop.0', 'no tengo internet')).toEqual([]);
    await http().put(`/api/v1/message/flows/${flow.id}/active`).set('X-User-Id', '7').send({ active: true }).expect(200);

    const keys = async (id: string, text: string) => (await replies(id, text)).map((item) => item.key);
    expect(await keys('wamid.in.sop.1', 'No tengo internet')).toEqual(['proceso_pedir_cedula']);
    expect(await keys('wamid.in.sop.2', '12x')).toEqual(['error_proceso_cedula_formato']);
    const unknown = await replies('wamid.in.sop.3', '999999999');
    expect(unknown).toEqual([{ key: 'error_proceso_cedula_no_registrada', content: expect.stringContaining('999999999') }]);
    // ms-client no responde: se avisa y sigue en el mismo paso.
    expect(await replies('wamid.in.sop.4', '500000000')).toEqual([{ key: null, content: expect.stringContaining('no pudimos consultar') }]);
    expect(await replies('wamid.in.sop.5', 'CC 1.000.000.015')).toEqual([{ key: 'proceso_soporte_tipo', content: expect.stringContaining('¡Gracias, *Ana*!') }]);
    expect(await replies('wamid.in.sop.6', '9')).toEqual([{ key: 'error_proceso_opcion', content: expect.stringContaining('número del 1 al 4') }]);
    expect(await keys('wamid.in.sop.7', '2')).toEqual(['proceso_soporte_detalle']);
    expect(await replies('wamid.in.sop.8', 'Desde ayer, luz roja')).toEqual([{ key: 'proceso_soporte_recibido', content: expect.stringContaining('Desde ayer, luz roja') }]);

    // Botón "Soporte" del menú sin flecha: abre el flujo por su título, aunque el producto tenga el menú como flujo propio.
    const flows = mongo.db(DATABASE).collection('conversation_flows');
    const products = mongo.db(DATABASE).collection('products');
    const menu = await flows.findOne({ key: 'flujo_principal' });
    const main = await products.findOne({ is_default: true });
    const support = menu!.graph.nodes.find((node: any) => node.data.action_id === 'soporte');
    const tap = async (id: string, action: string, title: string) => {
      const read = async () => ((await mongo.db(DATABASE).collection('conversation').findOne({ phone: WA_ID }))?.messages ?? []).filter((item: any) => !item.sender?.is_client);
      const before = (await read()).length;
      await inbound(id, title, { type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: action, title } } }).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 700));
      return (await read()).slice(before).map((item: any) => item.bot_key);
    };
    await products.updateOne({ _id: main!._id }, { $set: { flow_key: 'flujo_principal' } });
    // Con flecha manda la flecha.
    await mongo.db(DATABASE).collection('flow_user_states').deleteMany({ user_id: WA_ID });
    expect(await keys('wamid.in.sop.9', 'hola')).toEqual(['menu_principal']);
    expect(await tap('wamid.in.sop.10', 'soporte', 'Soporte')).not.toContain('proceso_pedir_cedula');
    await flows.updateOne({ key: 'flujo_principal' }, { $set: { 'graph.edges': menu!.graph.edges.filter((edge: any) => edge.source !== support.id) } });
    await mongo.db(DATABASE).collection('flow_user_states').deleteMany({ user_id: WA_ID });
    expect(await keys('wamid.in.sop.11', 'hola')).toEqual(['menu_principal']);
    expect(await tap('wamid.in.sop.12', 'soporte', 'Soporte')).toEqual(['proceso_pedir_cedula']);
    expect(await keys('wamid.in.sop.13', '1000000015')).toEqual(['proceso_soporte_tipo']);
    // Vuelve a tocar el menú de arriba a mitad del proceso: empieza de nuevo.
    expect(await tap('wamid.in.sop.14', 'soporte', 'Soporte')).toEqual(['proceso_pedir_cedula']);
    // Un botón que no es de ningún flujo (plantilla de campaña) no abre nada.
    expect(await tap('wamid.in.sop.15', 'otro_boton', 'Soporte')).not.toContain('proceso_pedir_cedula');
    await flows.updateOne({ key: 'flujo_principal' }, { $set: { 'graph.edges': menu!.graph.edges } });
    await products.updateOne({ _id: main!._id }, { $set: { flow_key: main!.flow_key ?? null } });
    await http().put(`/api/v1/message/flows/${flow.id}/active`).set('X-User-Id', '7').send({ active: false }).expect(200);
  });

  it('envía una campaña solo a teléfonos de servicios y mide entregas, fallas y respuestas', async () => {
    const actor = { 'X-User-Id': '7' };
    const sync = await request(app.getHttpServer()).post('/api/v1/message/campaigns/templates/sync').set(actor).expect(200);
    expect(sync.body.data).toMatchObject({ created: 1, total: 1 });
    const name = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/variables')
      .set(actor)
      .send({ component: 'body', name: 'nombre_cliente', position: 1, origin_type: 'client', origin_field: 'full_name', default_value: 'cliente' })
      .expect(201);
    const code = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/variables')
      .set(actor)
      .send({ component: 'body', name: 'codigo_cuenta', position: 2, origin_type: 'service', origin_field: 'code' })
      .expect(201);
    // Las variables del servicio (y el nombre del cliente desde el servicio) quedan sembradas.
    const seeded = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/variables/search')
      .send({ filters: [{ column: 'name', operator: 'equals', value: 'cliente_nombre' }] })
      .expect(200);
    expect(seeded.body.data.items[0]).toMatchObject({ origin_type: 'service', origin_field: 'client.full_name' });
    const templates = await request(app.getHttpServer()).get('/api/v1/message/campaigns/templates/select').expect(200);
    // hello_world también está (sembrada): se toma la de Meta por nombre.
    const templateId = templates.body.data.items.find((item: any) => item.label.startsWith('promo_internet')).value;
    await request(app.getHttpServer())
      .put(`/api/v1/message/campaigns/templates/${templateId}`)
      .set(actor)
      .send({ variable_ids: [name.body.data.id, code.body.data.id] })
      .expect(200);
    // Mientras Meta la revisa no se edita el texto.
    const setStatus = (status: string) => mongo.db(DATABASE).collection('campaign_templates').updateOne({ _id: new ObjectId(templateId) }, { $set: { status } });
    await setStatus('PENDING');
    const locked = await request(app.getHttpServer()).put(`/api/v1/message/campaigns/templates/${templateId}`).set(actor).send({ body_text: 'otro' });
    expect(locked.status).toBe(409);
    await setStatus('APPROVED');

    // Solo teléfonos de servicios: los sueltos se rechazan.
    const loose = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/categories')
      .set(actor)
      .send({ name: 'Sueltos', phones: ['3109998877'] });
    expect(loose.status).toBe(400);
    const category = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/categories')
      .set(actor)
      .send({ name: 'Centro', service_ids: [50, 51] })
      .expect(201);
    const sheet = async (name: string, rows: unknown[][]) => {
      const workbook = new ExcelJS.Workbook();
      workbook.addWorksheet(name).addRows(rows);
      return Buffer.from(await workbook.xlsx.writeBuffer());
    };
    const check = async (type: string, name: string, rows: unknown[][]) =>
      request(app.getHttpServer()).post(`/api/v1/message/campaigns/categories/import?type=${type}`).set(actor).attach('file', await sheet(name, rows), 'ids.xlsx');

    // Excel de las respuestas de un formulario: registrado, repetido, sin servicios, no registrado y sin sesión.
    const imported = await check('client', 'Respuestas', [['ID CLIENTE', 'NOMBRE PARTICIPANTE'], [15, 'Ana'], ['15', 'Ana'], [17, 'Eva'], [999, 'Otro'], [null, 'Invitado']]);
    expect(imported.status).toBe(200);
    expect(imported.body.data).toMatchObject({
      total_rows: 5,
      repeated: 1,
      items: [{ id: 15, name: 'Ana Pérez', phones: 1 }, { id: 17, phones: 0 }],
      missing: [{ row: 5, id: 999, name: 'Otro', reason: 'No registrado' }, { row: 6, id: null, name: 'Invitado', reason: 'Sin id' }],
    });
    const importedServices = await check('service', 'Servicios', [['ID', 'ID CLIENTE', 'CLIENTE'], [51, 16, 'Luis Gil'], [777, 1, 'Nadie']]);
    expect(importedServices.body.data).toMatchObject({ items: [{ id: 51, name: 'Luis Gil', phones: 1 }], missing: [{ id: 777 }] });
    // El ID de otra tabla no se toma como cliente.
    expect((await check('client', 'Tareas', [['ID'], [15]])).status).toBe(400);
    expect((await check('client', 'Hoja1', [['ID'], [15]])).body.data.items).toHaveLength(1);

    const byClient = await request(app.getHttpServer()).post('/api/v1/message/campaigns/categories').set(actor).send({ name: 'Por clientes', client_ids: [15, 16, 15] }).expect(201);
    expect(byClient.body.data.client_ids).toEqual([15, 16]);
    const clientAudience = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/categories/${byClient.body.data.id}/audience`).expect(200);
    expect(clientAudience.body.data.total).toBe(2);

    const audience = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/categories/${category.body.data.id}/audience`).expect(200);
    expect(audience.body.data.total).toBe(2);

    const campaign = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns')
      .set(actor)
      .send({ name: 'Promo noviembre', template_id: templateId, category_ids: [category.body.data.id] })
      .expect(201);
    const id = campaign.body.data.id;

    // Vista previa en borrador: con los datos del primer servicio.
    const preview = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/${id}/preview`).expect(200);
    expect(preview.body.data).toMatchObject({
      header: { type: 'NONE' },
      body: 'Hola Ana Pérez, tu cuenta 1C0050 tiene una promoción.',
      recipient: { phone: WA_ID, service_id: 50 },
    });

    const started = await request(app.getHttpServer()).post(`/api/v1/message/campaigns/${id}/start`).set(actor).expect(200);
    expect(started.body.data).toMatchObject({ status: 'running', total_recipients: 2, total_pending: 2 });

    // Meta avisa "entregado" antes de que se guarde el envío: queda en espera y se aplica al guardarlo.
    const nextWamid = `wamid.out.${wamid + 1}`;
    await webhook({ statuses: [{ id: nextWamid, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }] }).expect(200);

    const { CampaignWorker } = await import('../src/campaigns/campaign.worker');
    await app.get(CampaignWorker).tick();

    const templateCalls = calls.filter((call) => call.path === '/graph/123/messages' && call.body?.type === 'template');
    expect(templateCalls.find((call) => call.body.to === WA_ID)?.body.template).toMatchObject({
      name: 'promo_internet',
      language: { code: 'es' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana Pérez' }, { type: 'text', text: '1C0050' }] }],
    });

    const timeline = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).query({ limit: 50 }).expect(200);
    expect(timeline.body.data.items.pop()).toMatchObject({
      type: 'template',
      content: 'Hola Ana Pérez, tu cuenta 1C0050 tiene una promoción.',
      // La plantilla queda como la vio el cliente, para mostrarla igual en el chat.
      template: { name: 'promo_internet', preview: { header: { type: 'NONE' }, body: 'Hola Ana Pérez, tu cuenta 1C0050 tiene una promoción.', buttons: [] } },
    });

    // Desde el chat: la plantilla llega con las variables llenas con los datos del cliente de la conversación.
    const draft = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/templates/${templateId}`).expect(200);
    expect(draft.body.data).toMatchObject({
      name: 'promo_internet',
      body_text: 'Hola {{1}}, tu cuenta {{2}} tiene una promoción.',
      parameters: { header: [], body: ['Ana Pérez', '1C0050'] },
      labels: { body: ['nombre_cliente', 'codigo_cuenta'] },
    });
    // El asesor cambia un valor y la envía.
    const sentTemplate = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages`)
      .set(actor)
      .send({ type: 'template', template_id: templateId, parameters: ['Ana', '1C0050'], header_parameters: [], button_parameters: {} })
      .expect(201);
    expect(sentTemplate.body.data.message).toMatchObject({
      type: 'template',
      content: 'Hola Ana, tu cuenta 1C0050 tiene una promoción.',
      template: { name: 'promo_internet', preview: { body: 'Hola Ana, tu cuenta 1C0050 tiene una promoción.' } },
    });
    expect(calls.filter((call) => call.path === '/graph/123/messages' && call.body?.type === 'template').pop()?.body).toMatchObject({
      to: WA_ID,
      template: { name: 'promo_internet', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '1C0050' }] }] },
    });

    // Si la plantilla falla, se reintenta con lo mismo que se mandó.
    const templateWamid = sentTemplate.body.data.message.message_id;
    await webhook({ statuses: [{ id: templateWamid, status: 'failed', errors: [{ code: 131000 }] }] }).expect(200);
    const retriedTemplate = await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${conversationId}/messages/${templateWamid}/retry`)
      .set(actor)
      .expect(200);
    expect(retriedTemplate.body.data.message).toMatchObject({ type: 'template', retry_of: templateWamid, template: { name: 'promo_internet' } });
    expect(calls.filter((call) => call.path === '/graph/123/messages' && call.body?.type === 'template').pop()?.body).toMatchObject({
      to: WA_ID,
      template: { name: 'promo_internet', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '1C0050' }] }] },
    });

    const recipients = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/${id}/recipients`).expect(200);
    const toClient = recipients.body.data.items.find((item: any) => item.phone === WA_ID);
    expect(toClient).toMatchObject({ status: 'delivered', message_id: nextWamid });
    expect(toClient.delivered_at).toBeTruthy();
    // A quién no le llegó y por qué.
    expect(recipients.body.data.items.find((item: any) => item.phone === '573105556677')).toMatchObject({
      status: 'failed',
      error_code: 131026,
      error_reason: 'El número no tiene WhatsApp o no puede recibir el mensaje',
    });

    // El cliente responde (sin haber llegado "read": tiene apagadas las confirmaciones de lectura).
    await inbound('wamid.in.campaign.reply', 'Me interesa la promo').expect(200);
    // Un "read" que llega después no lo baja de "respondió".
    await webhook({ statuses: [{ id: nextWamid, status: 'read' }] }).expect(200);

    const replied = await request(app.getHttpServer())
      .post(`/api/v1/message/campaigns/${id}/recipients/search`)
      .send({ filters: [{ column: 'status', operator: 'equals', value: 'replied' }] })
      .expect(200);
    expect(replied.body.data.items).toHaveLength(1);
    expect(replied.body.data.items[0]).toMatchObject({ phone: WA_ID, reply: 'Me interesa la promo', reply_message_id: 'wamid.in.campaign.reply' });
    expect(replied.body.data.items[0].read_at).toBeTruthy();

    const stats = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/${id}/stats`).expect(200);
    expect(stats.body.data).toMatchObject({
      total: 2,
      replied: 1,
      failed: 1,
      summary: { not_delivered: 1, unconfirmed: 0, delivered: 0, read: 0, replied: 1 },
      rates: { delivered: 50, replied: 100 },
      failure_reasons: [{ code: 131026, reason: 'El número no tiene WhatsApp o no puede recibir el mensaje', total: 1 }],
    });

    await app.get(CampaignWorker).tick();
    const done = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/${id}`).expect(200);
    expect(done.body.data).toMatchObject({
      status: 'completed',
      total_sent: 1,
      total_received: 1,
      total_read: 1,
      total_replied: 1,
      total_failed: 1,
      total_pending: 0,
    });
  });

  it('plantillas con imagen en el encabezado: guarda la imagen, la previsualiza y la envía por media_id', async () => {
    const actor = { 'X-User-Id': '7' };
    const video = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/templates')
      .set(actor)
      .send({ name: 'promo_video', category: 'MARKETING', header_type: 'VIDEO', body_text: 'Mira el video' });
    expect(video.status).toBe(400);

    const created = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/templates')
      .set(actor)
      .send({ name: 'promo_imagen', category: 'MARKETING', header_type: 'IMAGE', body_text: 'Nueva promoción', footer_text: 'Inttelgo', buttons: [{ type: 'QUICK_REPLY', text: 'Me interesa' }] })
      .expect(201);
    const templateId = created.body.data.id;
    // Sin imagen no se envía a Meta.
    expect((await request(app.getHttpServer()).post(`/api/v1/message/campaigns/templates/${templateId}/submit`).set(actor)).status).toBe(400);
    // Solo JPG o PNG.
    const text = await request(app.getHttpServer())
      .post(`/api/v1/message/campaigns/templates/${templateId}/header-image`)
      .set(actor)
      .attach('file', Buffer.from('no soy imagen'), 'nota.png');
    expect(text.status).toBe(400);

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const saved = await request(app.getHttpServer())
      .post(`/api/v1/message/campaigns/templates/${templateId}/header-image`)
      .set(actor)
      .attach('file', png, 'promo.png')
      .expect(200);
    expect(saved.body.data.header_image).toMatchObject({ mime_type: 'image/png', size: png.length, name: 'promo.png' });
    const image = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/templates/${templateId}/header-image`).expect(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(image.body, png)).toBe(0);

    const preview = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/templates/${templateId}/preview`).expect(200);
    expect(preview.body.data).toMatchObject({
      header: { type: 'IMAGE', image_url: `/campaigns/templates/${templateId}/header-image`, source: 'template' },
      body: 'Nueva promoción',
      footer: 'Inttelgo',
      buttons: [{ type: 'QUICK_REPLY', text: 'Me interesa' }],
    });

    // A revisión con la imagen como ejemplo (subida reanudable de la app de Meta).
    const submitted = await request(app.getHttpServer()).post(`/api/v1/message/campaigns/templates/${templateId}/submit`).set(actor).expect(200);
    expect(submitted.body.data.status).toBe('PENDING');
    const createCall = calls.filter((call) => call.path === '/graph/waba/message_templates' && call.method === 'POST').pop();
    expect(createCall?.body.components[0]).toEqual({ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['handle-imagen'] } });

    await mongo.db(DATABASE).collection('campaign_templates').updateOne({ name: 'promo_imagen' }, { $set: { status: 'APPROVED' } });
    const category = await request(app.getHttpServer()).post('/api/v1/message/campaigns/categories').set(actor).send({ name: 'Solo Ana', service_ids: [50] }).expect(201);
    const campaign = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns')
      .set(actor)
      .send({ name: 'Promo con imagen', template_id: templateId, category_ids: [category.body.data.id] })
      .expect(201);
    const campaignPreview = await request(app.getHttpServer()).get(`/api/v1/message/campaigns/${campaign.body.data.id}/preview`).expect(200);
    expect(campaignPreview.body.data.header).toMatchObject({ type: 'IMAGE', source: 'template' });

    await request(app.getHttpServer()).post(`/api/v1/message/campaigns/${campaign.body.data.id}/start`).set(actor).expect(200);
    const mediaBefore = calls.filter((call) => call.path === '/graph/123/media').length;
    const { CampaignWorker } = await import('../src/campaigns/campaign.worker');
    await app.get(CampaignWorker).tick();
    const sent = calls.filter((call) => call.path === '/graph/123/messages' && call.body?.template?.name === 'promo_imagen').pop();
    expect(calls.filter((call) => call.path === '/graph/123/media').length).toBe(mediaBefore + 1);
    expect(sent?.body.template.components[0]).toEqual({ type: 'header', parameters: [{ type: 'image', image: { id: `media.${mediaBefore + 1}` } }] });
  });

  it('envía una plantilla con botón URL dinámico a un solo número (enlace de verificación)', async () => {
    const actor = { 'X-User-Id': '7' };
    // La siembra la crea LOCAL, con sus tres variables y el botón de SEED_VERIFICATION_URL; aquí se reemplaza.
    const templates = mongo.db(DATABASE).collection('campaign_templates');
    const seeded = await templates.findOne({ name: 'verificacion_identidad_v2', language: 'es' });
    expect(seeded).toMatchObject({ status: 'LOCAL', meta_template_id: null, header_type: 'TEXT' });
    expect(seeded?.variable_ids).toHaveLength(3);
    expect(seeded?.buttons[0]).toMatchObject({ type: 'URL', url: 'http://localhost:8040/v1/verificacion/public/{{1}}' });
    expect(await templates.findOne({ name: 'hello_world', language: 'en_US' })).toMatchObject({ status: 'APPROVED' });
    await templates.deleteOne({ _id: seeded!._id });
    const created = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/templates')
      .set(actor)
      .send({
        name: 'verificacion_identidad_v2',
        category: 'UTILITY',
        header_type: 'TEXT',
        header_text: 'Verifica tu identidad',
        body_text: 'Hola {{1}}, para firmar {{2}} necesitamos confirmar tu identidad. El enlace vence en 30 minutos.',
        footer_text: 'Inttelgo · No compartas este enlace',
        buttons: [{ type: 'URL', text: 'Verificar identidad', url: 'https://events.inttelgo.com/v1/verificacion/public/{{1}}' }],
      })
      .expect(201);
    const templateId = created.body.data.id;

    // A revisión: el botón URL lleva su ejemplo (Meta lo exige).
    await request(app.getHttpServer()).post(`/api/v1/message/campaigns/templates/${templateId}/submit`).set(actor).expect(200);
    const createCall = calls.filter((call) => call.path === '/graph/waba/message_templates' && call.method === 'POST').pop();
    expect(createCall?.body.components.find((component: { type: string }) => component.type === 'BUTTONS').buttons[0]).toEqual({
      type: 'URL',
      text: 'Verificar identidad',
      url: 'https://events.inttelgo.com/v1/verificacion/public/{{1}}',
      example: ['https://events.inttelgo.com/v1/verificacion/public/mowAuWODnzHPuRR3AeH-qxxE74ALLPNyeMd2qz0K4BM'],
    });

    const send = (body: Record<string, unknown>) =>
      request(app.getHttpServer()).post('/api/v1/message/campaigns/templates/send').set(actor).send(body);
    const message = { template: 'verificacion_identidad_v2', phone: '300 111 2233', body: ['Ana', 'el cambio de plan'], buttons: { '0': 'tok_123' } };
    // Sin aprobar no sale; faltan valores: 400; sin X-User-Id: 400.
    expect((await send(message)).status).toBe(400);
    await mongo.db(DATABASE).collection('campaign_templates').updateOne({ _id: new ObjectId(templateId) }, { $set: { status: 'APPROVED' } });
    expect((await send({ ...message, buttons: {} })).status).toBe(400);
    expect((await send({ ...message, body: ['Ana'] })).status).toBe(400);
    expect((await send({ ...message, phone: '12' })).status).toBe(400);
    expect((await send({ ...message, template: 'no_existe' })).status).toBe(404);
    expect((await request(app.getHttpServer()).post('/api/v1/message/campaigns/templates/send').send(message)).status).toBe(400);

    const sent = await send({ ...message, body: ['Ana', ' '] }).expect(200);
    expect(sent.body.data).toMatchObject({ to: WA_ID, template: 'verificacion_identidad_v2' });
    const call = calls.filter((item) => item.path === '/graph/123/messages' && item.body?.template?.name === 'verificacion_identidad_v2').pop();
    expect(call?.body).toMatchObject({ to: WA_ID, type: 'template' });
    expect(call?.body.template.components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '-' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok_123' }] },
    ]);
    // Por id también, y queda en el chat del cliente.
    await send({ ...message, template: templateId }).expect(200);

    // verificacion_token queda sembrada (origen request) y una campaña no puede usar la plantilla.
    const seededToken = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/variables/search')
      .send({ filters: [{ column: 'name', operator: 'equals', value: 'verificacion_token' }] })
      .expect(200);
    expect(seededToken.body.data.items[0]).toMatchObject({ origin_type: 'request', origin_field: 'token' });
    for (const [variable, field] of [['verificacion_nombre', 'name'], ['verificacion_titulo', 'title']]) {
      const found = await request(app.getHttpServer())
        .post('/api/v1/message/campaigns/variables/search')
        .send({ filters: [{ column: 'name', operator: 'equals', value: variable }] })
        .expect(200);
      expect(found.body.data.items[0]).toMatchObject({ origin_type: 'request', origin_field: field });
    }
    await mongo.db(DATABASE).collection('campaign_templates').updateOne(
      { _id: new ObjectId(templateId) },
      { $set: { variable_ids: [new ObjectId(seededToken.body.data.items[0].id)] } },
    );
    const group = await request(app.getHttpServer()).post('/api/v1/message/campaigns/categories').set(actor).send({ name: 'Verificación', service_ids: [50] }).expect(201);
    const blocked = await request(app.getHttpServer())
      .post('/api/v1/message/campaigns')
      .set(actor)
      .send({ name: 'No debe salir', template_id: templateId, category_ids: [group.body.data.id] })
      .expect(201);
    const start = await request(app.getHttpServer()).post(`/api/v1/message/campaigns/${blocked.body.data.id}/start`).set(actor);
    expect(start.status).toBe(400);
    expect(start.body.error?.message ?? start.body.message).toContain('verificacion_token');
    // El envío directo no usa variables: sigue saliendo con el token que llega.
    await send(message).expect(200);
    const messages = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}/messages`).query({ limit: 50 }).expect(200);
    expect(JSON.stringify(messages.body.data)).toContain('para firmar el cambio de plan');
  });

  it('crea la conversación al enviar una plantilla a quien nunca ha escrito', async () => {
    const phone = '573209998877';
    const conversations = mongo.db(DATABASE).collection('conversation');
    expect(await conversations.countDocuments({ phone })).toBe(0);
    const send = () =>
      request(app.getHttpServer()).post('/api/v1/message/campaigns/templates/send').set({ 'X-User-Id': '7' })
        .send({ template: 'verificacion_identidad_v2', phone: '320 999 8877', body: ['Eva', 'la venta'], buttons: { '0': 'tok' } });
    const first = (await send().expect(200)).body.data.message_id;
    const [chat] = await conversations.find({ phone }).toArray();
    expect(chat).toMatchObject({ name: phone, service_id: null, unread_count: 0, last_message: { type: 'template', message_id: first } });
    expect(chat.area_id).toBeTruthy();
    const list = await request(app.getHttpServer()).get('/api/v1/message/conversations').query({ search: phone }).expect(200);
    expect(list.body.data.items).toHaveLength(1);

    // El estado de entrega llega a ese chat, y otra plantilla o la respuesta del cliente quedan en el mismo.
    await webhook({ statuses: [{ id: first, status: 'delivered' }] }).expect(200);
    await send().expect(200);
    await webhook({
      metadata: { phone_number_id: '123' },
      contacts: [{ wa_id: phone, profile: { name: 'Eva' } }],
      messages: [{ from: phone, id: 'wamid.in.eva', timestamp: String(Math.floor(Date.now() / 1000) + 1), type: 'text', text: { body: 'gracias' } }],
    }).expect(200);
    const after = await conversations.find({ phone }).toArray();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: 'Eva', unread_count: 1 });
    expect(after[0].messages[0]).toMatchObject({ message_id: first, status: 'delivered' });
    expect(after[0].messages.filter((m: any) => m.type === 'template')).toHaveLength(2);
    expect(after[0].messages.some((m: any) => m.message_id === 'wamid.in.eva')).toBe(true);
  });

  it('una campaña crea la conversación con el servicio y el nombre del cliente', async () => {
    const { ConversationsService } = await import('../src/conversations/conversations.service');
    const { ProductsService } = await import('../src/products/products.service');
    const conversations = mongo.db(DATABASE).collection('conversation');
    const original = await conversations.findOne({ _id: new ObjectId(conversationId) });
    // Como si el cliente con servicio nunca hubiera escrito; al final se deja como estaba.
    await conversations.deleteOne({ _id: original!._id });
    const product = (await app.get(ProductsService).defaultProduct())!;
    const message = (id: string) => ({ message_id: id, content: 'Promo', type: 'template' as const, timestamp: Date.now(), sender: { id: 'campaign', name: 'Campaña', is_client: false } });
    // Dos envíos a la vez no crean dos conversaciones ni pierden mensajes.
    await Promise.all(['wamid.c1', 'wamid.c2'].map((id) => app.get(ConversationsService).recordTemplate(WA_ID, product, message(id), 'Ana')));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const rows = await conversations.find({ phone: WA_ID, product_id: product._id }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Ana Pérez', service_id: 50, service_ids: [50] });
    expect(rows[0].messages).toHaveLength(2);
    await conversations.deleteOne({ _id: rows[0]._id });
    await conversations.insertOne(original!);
  });

  it('envía el contrato firmado con la plantilla de documento (contrato_venta)', async () => {
    const actor = { 'X-User-Id': '7' };
    const templates = mongo.db(DATABASE).collection('campaign_templates');
    // La siembra la deja LOCAL con encabezado de documento; a Meta va con un PDF de ejemplo.
    const seeded = await templates.findOne({ name: 'contrato_venta', language: 'es' });
    expect(seeded).toMatchObject({ status: 'LOCAL', header_type: 'DOCUMENT' });
    expect(seeded?.variable_ids).toHaveLength(2);
    await request(app.getHttpServer()).post(`/api/v1/message/campaigns/templates/${seeded!._id.toHexString()}/submit`).set(actor).expect(200);
    const createCall = calls.filter((call) => call.path === '/graph/waba/message_templates' && call.method === 'POST').pop();
    expect(createCall?.body.name).toBe('contrato_venta');
    expect(createCall?.body.components[0]).toEqual({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: ['handle-imagen'] } });

    // Se puede crear y editar una plantilla con documento (no se usa en campañas).
    await request(app.getHttpServer())
      .post('/api/v1/message/campaigns/templates')
      .set(actor)
      .send({ name: 'otro_documento', category: 'UTILITY', header_type: 'DOCUMENT', body_text: 'Tu documento' })
      .expect(201);
    expect((await request(app.getHttpServer()).post('/api/v1/message/campaigns/templates').set(actor)
      .send({ name: 'con_video', category: 'UTILITY', header_type: 'VIDEO', body_text: 'x' })).status).toBe(400);

    await templates.updateOne({ _id: seeded!._id }, { $set: { status: 'APPROVED' } });
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');
    const send = (body: Record<string, unknown>) =>
      request(app.getHttpServer()).post('/api/v1/message/campaigns/templates/send').set(actor).send(body);
    const message = { template: 'contrato_venta', phone: '300 111 2233', body: ['Ana', 'la venta #120'] };
    // Sin el archivo o si no es PDF, no sale.
    expect((await send(message)).status).toBe(400);
    expect((await send({ ...message, document: { content_base64: Buffer.from('hola').toString('base64'), filename: 'x.pdf' } })).status).toBe(400);

    const uploadsBefore = calls.filter((call) => call.path === '/graph/123/media').length;
    await send({ ...message, document: { content_base64: pdf, filename: 'contrato-venta-120.pdf' } }).expect(200);
    expect(calls.filter((call) => call.path === '/graph/123/media')).toHaveLength(uploadsBefore + 1);
    const call = calls.filter((item) => item.path === '/graph/123/messages' && item.body?.template?.name === 'contrato_venta').pop();
    expect(call?.body.template.components[0]).toEqual({
      type: 'header',
      parameters: [{ type: 'document', document: { id: `media.${uploadsBefore + 1}`, filename: 'contrato-venta-120.pdf' } }],
    });
    expect(call?.body.template.components[1]).toEqual({
      type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: 'la venta #120' }],
    });
  });

  it('crea el producto principal con META_NUMBER_ID y le asigna las conversaciones', async () => {
    const products = await request(app.getHttpServer()).get('/api/v1/message/products/select').expect(200);
    expect(products.body.data.items).toEqual([expect.objectContaining({ key: 'principal', is_default: true })]);
    const mainId = products.body.data.items[0].value;
    const detail = await request(app.getHttpServer()).get(`/api/v1/message/conversations/${conversationId}`).expect(200);
    expect(detail.body.data).toMatchObject({ product_id: mainId, product: { key: 'principal' } });
    const state = await mongo.db(DATABASE).collection('flow_user_states').findOne({ user_id: WA_ID });
    expect(state?._id).toBe(`${WA_ID}:${mainId}`);
  });

  it('registra el número de soporte, separa sus conversaciones y responde por ese número', async () => {
    const numbers = await request(app.getHttpServer()).get('/api/v1/message/products/meta/phone-numbers').expect(200);
    expect(numbers.body.data.map((item: any) => [item.id, Boolean(item.product_id)])).toEqual([['123', true], ['456', false]]);

    const created = await request(app.getHttpServer())
      .post('/api/v1/message/products')
      .set('X-User-Id', '7')
      .send({ name: 'Soporte', key: 'soporte', phone_number_id: '456', position: 2 })
      .expect(201);
    const support = created.body.data;
    expect(support).toMatchObject({
      key: 'soporte',
      is_default: false,
      bot_enabled: false,
      display_phone_number: '+57 300 000 0456',
      verified_name: 'Inttelgo Soporte',
      meta_status: 'PENDING',
      webhook_subscribed: false,
    });

    const duplicated = await request(app.getHttpServer()).post('/api/v1/message/products').set('X-User-Id', '7').send({ name: 'Otro', phone_number_id: '456' });
    expect(duplicated.status).toBe(409);
    const badPin = await request(app.getHttpServer()).post(`/api/v1/message/products/${support.id}/register`).set('X-User-Id', '7').send({ pin: '000000' });
    expect(badPin.status).toBe(400);
    const failed = await request(app.getHttpServer()).get(`/api/v1/message/products/${support.id}`).expect(200);
    expect(failed.body.data.last_error).toBe('PIN incorrecto');

    const registered = await request(app.getHttpServer()).post(`/api/v1/message/products/${support.id}/register`).set('X-User-Id', '7').send({ pin: '123456' }).expect(200);
    expect(registered.body.data).toMatchObject({ registered: true, webhook_subscribed: true, meta_status: 'CONNECTED', last_error: null });
    expect(calls.some((call) => call.path === '/graph/waba/subscribed_apps' && call.method === 'POST')).toBe(true);

    // El mismo cliente escribe al número de soporte: conversación aparte y el bot no responde (bot_enabled false).
    const before = calls.filter((call) => call.path === '/graph/456/messages').length;
    await webhook({
      metadata: { display_phone_number: '573000000456', phone_number_id: '456' },
      contacts: [{ wa_id: WA_ID, profile: { name: 'Anita' } }],
      messages: [{ from: WA_ID, id: 'wamid.support.1', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'hola' } }],
    }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls.filter((call) => call.path === '/graph/456/messages').length).toBe(before);

    const list = await request(app.getHttpServer()).get('/api/v1/message/conversations').query({ product_id: support.id }).expect(200);
    expect(list.body.data.total).toBe(1);
    const supportConversation = list.body.data.items[0];
    expect(supportConversation).toMatchObject({ phone: WA_ID, product_id: support.id, unread_count: 1 });
    expect(supportConversation.id).not.toBe(conversationId);

    const unread = await request(app.getHttpServer()).get('/api/v1/message/products/unread').expect(200);
    expect(unread.body.data.map((item: any) => [item.key, item.unread_chats])).toEqual([['principal', expect.any(Number)], ['soporte', 1]]);

    await request(app.getHttpServer())
      .post(`/api/v1/message/conversations/${supportConversation.id}/messages`)
      .set('X-User-Id', '7')
      .send({ type: 'text', content: 'Hola, te ayudo con tu servicio' })
      .expect(201);
    expect(calls.filter((call) => call.path === '/graph/456/messages').pop()?.body).toMatchObject({ to: WA_ID, text: { body: 'Hola, te ayudo con tu servicio' } });

    const remove = await request(app.getHttpServer()).delete(`/api/v1/message/products/${support.id}`).set('X-User-Id', '7');
    expect(remove.status).toBe(409);
    const disableDefault = await request(app.getHttpServer())
      .put(`/api/v1/message/products/${supportConversation.product_id}`)
      .set('X-User-Id', '7')
      .send({ is_default: true, bot_enabled: true });
    expect(disableDefault.status).toBe(200);
    const select = await request(app.getHttpServer()).get('/api/v1/message/products/select').expect(200);
    expect(select.body.data.items.map((item: any) => [item.key, item.is_default])).toEqual([['principal', false], ['soporte', true]]);
  });

  it('crea un formulario de WhatsApp, lo publica, lo envía y asocia la respuesta a la instalación por la cédula', async () => {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/api/v1/message/campaigns/forms')
      .set('X-User-Id', '7')
      .send({
        name: 'Agenda instalación',
        categories: ['APPOINTMENT_BOOKING'],
        target_type: 'installation',
        require_document: true,
        title: 'Agenda tu visita',
        submit_label: 'Enviar',
        fields: [{ key: 'horario', label: 'Horario', type: 'dropdown', required: true, options: [{ title: 'Mañana' }, { title: 'Tarde' }] }],
      })
      .expect(201);
    const form = created.body.data;
    expect(form.status).toBe('LOCAL');
    expect(form.flow_json.screens[0].layout.children.map((child: any) => child.type)).toEqual(['TextInput', 'Dropdown', 'Footer']);

    // GET /campaigns/forms no cae en GET /campaigns/:id.
    const list = await request(server).get('/api/v1/message/campaigns/forms').expect(200);
    expect(list.body.data.items.find((item: any) => item.name === 'Agenda instalación')).toMatchObject({ sent_count: 0, answered_count: 0 });

    const submitted = await request(server).post(`/api/v1/message/campaigns/forms/${form.id}/submit`).set('X-User-Id', '7').expect(200);
    expect(submitted.body.data).toMatchObject({ status: 'DRAFT', meta_flow_id: 'flow-1' });
    const asset = calls.filter((call) => call.path === '/graph/flow-1/assets').pop();
    expect(asset?.headers['content-type']).toContain('multipart/form-data');
    const published = await request(server).post(`/api/v1/message/campaigns/forms/${form.id}/publish`).set('X-User-Id', '7').expect(200);
    expect(published.body.data.status).toBe('PUBLISHED');
    const locked = await request(server).put(`/api/v1/message/campaigns/forms/${form.id}`).set('X-User-Id', '7').send({ title: 'Otro' });
    expect(locked.status).toBe(409);

    // Enviado a la instalación 77 desde el chat.
    const sent = await request(server)
      .post(`/api/v1/message/campaigns/forms/${form.id}/send`)
      .set('X-User-Id', '7')
      .send({ phone: WA_ID, target_type: 'installation', target_id: 77 })
      .expect(200);
    // Sale por el producto por defecto (en este punto, soporte).
    const message = calls.filter((call) => /^\/graph\/(123|456)\/messages$/.test(call.path) && call.body?.type === 'interactive').pop()?.body;
    expect(message.interactive).toMatchObject({ type: 'flow', action: { parameters: { flow_id: 'flow-1', flow_token: sent.body.data.flow_token } } });
    expect(message.interactive.action.parameters.mode).toBeUndefined();

    const reply = (id: string, json: Record<string, unknown>) =>
      webhook({
        contacts: [{ wa_id: WA_ID, profile: { name: 'Anita' } }],
        messages: [{ from: WA_ID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: JSON.stringify(json) } } }],
      }).expect(200);
    const horario = form.fields[0].options[1].id;
    await reply('wamid.flow.1', { flow_token: sent.body.data.flow_token, documento: '1032456789', horario });

    const ofInstallation = await request(server).get('/api/v1/message/campaigns/forms/responses/target/installation/77').expect(200);
    expect(ofInstallation.body.data.items).toHaveLength(1);
    expect(ofInstallation.body.data.items[0]).toMatchObject({ status: 'LINKED', target_id: 77, match: 'sent', form_name: 'Agenda instalación' });
    expect(ofInstallation.body.data.items[0].rows).toEqual([{ label: 'Cédula', value: '1032456789' }, { label: 'Horario', value: 'Tarde' }]);
    const chat = await mongo.db(DATABASE).collection('conversation').findOne({ 'messages.message_id': 'wamid.flow.1' });
    const stored = chat?.messages.find((item: any) => item.message_id === 'wamid.flow.1');
    expect(stored.content).toContain('Formulario respondido: Agenda instalación · Instalación 77');
    expect(stored.content).toContain('Horario: Tarde');

    // Se cambia en Meta por fuera: "Actualizar desde Meta" lo trae a la tabla.
    await mongo.db(DATABASE).collection('whatsapp_forms').updateOne({ meta_flow_id: 'flow-1' }, { $set: { status: 'DRAFT', published_at: null } });
    const synced = await request(server).post('/api/v1/message/campaigns/forms/sync').set('X-User-Id', '7').expect(200);
    expect(synced.body.data).toEqual({ checked: 1, changed: 1, failed: [] });
    const refreshed = await mongo.db(DATABASE).collection('whatsapp_forms').findOne({ meta_flow_id: 'flow-1' });
    expect(refreshed).toMatchObject({ status: 'PUBLISHED', published_at: expect.any(Date) });

    // Cliente sin instalación todavía: la respuesta queda con su cédula y se asocia a mano después.
    const token = `wf_${form.id}_desdeCampana1`;
    await reply('wamid.flow.2', { flow_token: token, documento: '88990011', horario });
    const search = await request(server)
      .post('/api/v1/message/campaigns/forms/responses/search')
      .send({ filters: [{ column: 'status', operator: 'equals', value: 'UNLINKED' }] })
      .expect(200);
    const pending = search.body.data.items.find((item: any) => item.document === '88990011');
    expect(pending).toMatchObject({ status: 'UNLINKED', target_id: null });
    expect(pending.note).toContain('todavía no tiene instalación');
    const linked = await request(server)
      .put(`/api/v1/message/campaigns/forms/responses/${pending.id}/link`)
      .set('X-User-Id', '7')
      .send({ target_type: 'installation', target_id: 77 })
      .expect(200);
    expect(linked.body.data).toMatchObject({ status: 'LINKED', target_id: 77, match: 'manual' });
    expect(linked.body.data.note).toContain('no es la de la instalación');

    // Calificación del cliente por instalación (reporte de técnicos): solo las asociadas y la última de cada formulario.
    const rated = await mongo.db(DATABASE).collection('whatsapp_forms').findOne({ name: 'Encuesta de instalación' });
    const answer = (target_id: number, status: string, score: string, answered_at: string) => ({
      form_id: rated!._id, flow_token: `calif-${target_id}-${status}-${score}`, phone: '573001112233', product_id: null, target_type: 'installation',
      target_id, target_label: null, document: null, status, match: null, note: null, answers: { instalacion: score, asesoramiento: '5', sugerencias: 'Muy amable' },
      message_id: null, response_message_id: null, sent_at: null, answered_at: new Date(answered_at), create_at: new Date(), create_by: 0, update_at: null, update_by: null, delete_at: null, delete_by: null,
    });
    const saved = await mongo.db(DATABASE).collection('whatsapp_form_responses').insertMany([
      answer(501, 'LINKED', '1', '2026-12-01T10:00:00Z'), answer(501, 'LINKED', '4', '2026-12-02T10:00:00Z'), answer(502, 'MISMATCH', '1', '2026-12-02T10:00:00Z'),
    ]);
    const ratings = await request(server).post('/api/v1/message/campaigns/forms/responses/target/installation/ratings').send({ target_ids: [77, 501, 502] }).expect(200);
    expect(ratings.body.data.items).toHaveLength(1);
    expect(ratings.body.data.items[0]).toMatchObject({ target_id: 501, average: 4.5, comment: 'Muy amable', answered_at: '2026-12-02T10:00:00.000Z' });
    expect(ratings.body.data.items[0].scores[0]).toEqual({ label: 'Instalación', score: 4, min: 1, max: 5 });
    await request(server).post('/api/v1/message/campaigns/forms/responses/target/installation/ratings').send({ target_ids: [] }).expect(400);
    await mongo.db(DATABASE).collection('whatsapp_form_responses').deleteMany({ _id: { $in: Object.values(saved.insertedIds) } });

    // Uno enviado y respondido, y otro respondido sin envío registrado.
    const counted = await request(server).post('/api/v1/message/campaigns/forms/search').send({ filters: [{ column: 'name', value: 'Agenda' }] }).expect(200);
    expect(counted.body.data.items[0]).toMatchObject({ sent_count: 1, answered_count: 2, average: null, average_max: null });

    const metrics = await request(server).get(`/api/v1/message/campaigns/forms/${form.id}/metrics`).expect(200);
    expect(metrics.body.data).toMatchObject({ form: { name: 'Agenda instalación' }, sent: { total: 1, answered: 1 }, answered: 2, average: null, scale: null });
    expect(metrics.body.data.fields[0]).toMatchObject({ key: 'horario', kind: 'options', answered: 2 });
    expect(metrics.body.data.fields[0].options.map((option: any) => option.count)).toEqual([0, 2]);
    const past = await request(server).get(`/api/v1/message/campaigns/forms/${form.id}/metrics?from=2020-01-01&to=2020-01-31`).expect(200);
    expect(past.body.data).toMatchObject({ answered: 0, sent: { total: 0, answered: 0 }, series: { points: [] } });
    await request(server).get(`/api/v1/message/campaigns/forms/${form.id}/metrics?from=ayer`).expect(400);
    await request(server).get(`/api/v1/message/campaigns/forms/${form.id}/metrics?from=2026-02-01&to=2026-01-01`).expect(400);
  });

  it('la encuesta de instalación anuncia el beneficio, deja la observación una sola vez y manda el mensaje final', async () => {
    const server = app.getHttpServer();
    const forms = '/api/v1/message/campaigns/forms';
    const list = await request(server).get(`${forms}?limit=100`).expect(200);
    const form = list.body.data.items.find((item: any) => item.name === 'Encuesta de instalación');
    expect(form).toMatchObject({ status: 'LOCAL', target_type: 'installation', benefit_type: 'both' });
    const detail = await request(server).get(`${forms}/${form.id}`).expect(200);
    expect(detail.body.data.errors).toEqual([]);
    const texts = detail.body.data.flow_json.screens[0].layout.children.filter((child: any) => child.type === 'TextBody').map((child: any) => child.text);
    expect(texts[0]).toBe('🎁 Al responder recibes una promoción o descuento');
    expect(texts).toContain('¿Cómo calificarías la instalación realizada por el técnico?');

    await request(server).put(`${forms}/${form.id}`).set('X-User-Id', '7').send({ benefit_type: 'discount', benefit_text: '10% en tu próxima factura', send_text: 'Mensaje guardado', send_button: 'Responder' }).expect(200);
    await request(server).post(`${forms}/${form.id}/submit`).set('X-User-Id', '7').expect(200);
    const sent = await request(server)
      .post(`${forms}/${form.id}/send`)
      .set('X-User-Id', '7')
      .send({ phone: WA_ID, target_type: 'installation', target_id: 77, body_text: 'Hola' })
      .expect(200);
    const invitation = calls.filter((call) => /messages$/.test(call.path) && call.body?.interactive?.type === 'flow').pop()?.body;
    expect(invitation.interactive.body.text).toBe('Hola\n\n🎁 *Al responder recibes un descuento: 10% en tu próxima factura*');

    // Sin escribir mensaje sale el que quedó guardado en el formulario.
    await request(server).post(`${forms}/${form.id}/send`).set('X-User-Id', '7').send({ phone: WA_ID }).expect(200);
    const saved = calls.filter((call) => /messages$/.test(call.path) && call.body?.interactive?.type === 'flow').pop()?.body;
    expect(saved.interactive.body.text).toMatch(/^Mensaje guardado\n\n🎁/);
    expect(saved.interactive.action.parameters.flow_cta).toBe('Responder');

    const observations = () => calls.filter((call) => call.path === '/api/v1/installation/77/observations');
    const closings = () => calls.filter((call) => /messages$/.test(call.path) && String(call.body?.text?.body ?? '').includes('Gracias por responder'));
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const reply = (id: string, token: string, documento: string) =>
      webhook({
        contacts: [{ wa_id: WA_ID, profile: { name: 'Anita' } }],
        messages: [{ from: WA_ID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: JSON.stringify({ flow_token: token, documento, instalacion: '5' }) } } }],
      }).expect(200);

    await reply('wamid.survey.1', sent.body.data.flow_token, '1032456789');
    await until(() => closings().length === 1);
    expect(observations()).toHaveLength(1);
    expect(observations()[0].headers['x-user-id']).toBe('7');
    expect(String(observations()[0].body)).toContain('Aplica descuento por haber respondido la encuesta "Encuesta de instalación"');
    expect(closings()[0].body.text.body).toContain('te aplica un descuento: 10% en tu próxima factura');
    expect(closings()[0].body.text.body).toContain('Ya quedó registrado en tu instalación #77');
    expect(closings()[0].body.text.body).toContain('302-213-91-06');
    const rated = (await request(server).get(`${forms}?limit=100`).expect(200)).body.data.items.find((item: any) => item.id === form.id);
    expect(rated).toMatchObject({ sent_count: 2, answered_count: 1, average: 5, average_max: 5 });

    // Otra respuesta de la misma instalación: no se repite la observación.
    await reply('wamid.survey.2', `wf_${form.id}_desdeCampana2`, '1032456789');
    await until(() => closings().length === 2);
    expect(observations()).toHaveLength(1);

    // Sin instalación: no se registra ni se le dice que quedó registrado.
    await reply('wamid.survey.3', `wf_${form.id}_desdeCampana3`, '77665544');
    await until(() => closings().length === 3);
    expect(observations()).toHaveLength(1);
    expect(closings()[2].body.text.body).toContain('Un asesor validará tus datos');
  });

  it('envía sola la plantilla al finalizar la instalación, una vez, y la encuesta queda en esa instalación', async () => {
    const server = app.getHttpServer();
    const base = '/api/v1/message/campaigns/templates';
    const db = mongo.db(DATABASE);
    const actor = { 'X-User-Id': '7' };
    const finished = async (installation_id: number) => (await request(server).post(`${base}/events/installation-finished`).set(actor).send({ installation_id }).expect(200)).body.data;
    // Sin plantilla elegida no se envía nada.
    expect(await finished(90)).toMatchObject({ sent: false });
    expect(await db.collection('template_auto_sends').countDocuments()).toBe(0);

    const form = await db.collection('whatsapp_forms').findOne({ name: 'Encuesta de instalación' });
    await db.collection('whatsapp_forms').updateOne({ _id: form!._id }, { $set: { status: 'PUBLISHED' } });
    const variables = await Promise.all(['instalacion_nombre', 'instalacion_fecha', 'instalacion_tecnico', 'instalacion_numero'].map((name) => db.collection('campaign_variables').findOne({ name })));
    const created = await request(server).post(base).set(actor).send({
      name: 'encuesta_instalacion', category: 'MARKETING', body_text: 'Hola {{1}}, instalación del {{2}} por {{3}} (#{{4}})',
      buttons: [{ type: 'FLOW', text: 'Responder', form_id: form!._id.toHexString() }], variable_ids: variables.map((item) => item!._id.toHexString()),
    }).expect(201);
    const id = created.body.data.id;
    const choose = (event: string | null, template = id) => request(server).put(`${base}/${template}/auto-send`).set(actor).send({ event });
    expect((await choose('installation_finished')).status).toBe(400); // sin aprobar
    await db.collection('campaign_templates').updateOne({ _id: new ObjectId(id) }, { $set: { status: 'APPROVED' } });
    expect((await choose('otro')).status).toBe(400);
    expect((await choose('installation_finished').expect(200)).body.data.auto_send).toBe('installation_finished');

    // Dos avisos a la vez (el técnico reintenta con mala señal): sale un solo mensaje.
    const results = await Promise.all([finished(90), finished(90)]);
    expect(results.filter((item) => item.sent)).toHaveLength(1);
    const messages = calls.filter((call) => /messages$/.test(call.path) && call.body?.template?.name === 'encuesta_instalacion');
    expect(messages).toHaveLength(1);
    expect(messages[0].body.to).toBe('573112223344');
    const [text, button] = messages[0].body.template.components;
    expect(text.parameters.map((item: any) => item.text)).toEqual(['Rosa Gil', '22/12/2026', 'Laura Gómez', '90']);
    const token = button.parameters[0].action.flow_token;
    expect(await db.collection('whatsapp_form_responses').findOne({ flow_token: token })).toMatchObject({ status: 'SENT', target_type: 'installation', target_id: 90, target_label: 'Rosa Gil' });

    // A mano desde la instalación: al número elegido, aunque la automática ya haya salido, y sin contar como ella.
    const byHand = (body: Record<string, unknown>, template = id) => request(server).post(`${base}/${template}/send-installation`).set(actor).send(body);
    expect((await byHand({ installation_id: 90, phone: 'abc' })).status).toBe(400);
    const select = (await request(server).get(`${base}/select`).expect(200)).body.data.items;
    expect(select.find((item: any) => item.value === id)).toMatchObject({ has_form: true, auto_send: 'installation_finished' });
    expect((await byHand({ installation_id: 90, phone: '3009998877' }).expect(200)).body.data.to).toBe('573009998877');
    const manual = calls.filter((call) => /messages$/.test(call.path) && call.body?.template?.name === 'encuesta_instalacion').pop()!.body;
    expect(manual.template.components[0].parameters[0].text).toBe('Rosa Gil');
    const manualToken = manual.template.components[1].parameters[0].action.flow_token;
    expect(manualToken).not.toBe(token);
    expect(await db.collection('whatsapp_form_responses').findOne({ flow_token: manualToken })).toMatchObject({ target_type: 'installation', target_id: 90, phone: '573009998877' });
    expect(await db.collection('template_auto_sends').countDocuments({ target_id: 90 })).toBe(1);
    await db.collection('whatsapp_forms').updateOne({ _id: form!._id }, { $set: { status: 'DRAFT' } });
    expect((await byHand({ installation_id: 90, phone: '3009998877' })).status).toBe(400);
    await db.collection('whatsapp_forms').updateOne({ _id: form!._id }, { $set: { status: 'PUBLISHED' } });

    // Sin celular: queda la falla a la vista y se puede reintentar.
    expect(await finished(91)).toMatchObject({ sent: false, reason: 'La instalación no tiene un celular registrado' });
    expect(await finished(91)).toMatchObject({ sent: false, reason: 'La instalación no tiene un celular registrado' });
    const history = (await request(server).get(`${base}/${id}/auto-sends`).expect(200)).body.data.items;
    expect(history.map((item: any) => [item.target_id, item.status])).toEqual(expect.arrayContaining([[90, 'SENT'], [91, 'FAILED']]));

    // Otra plantilla toma ese momento: la primera deja de enviarse.
    const other = await db.collection('campaign_templates').findOne({ name: 'promo_internet' });
    await choose('installation_finished', other!._id.toHexString()).expect(200);
    expect(await db.collection('campaign_templates').countDocuments({ auto_send: 'installation_finished' })).toBe(1);
    await choose(null, other!._id.toHexString()).expect(200);
    expect(await db.collection('campaign_templates').countDocuments({ auto_send: 'installation_finished' })).toBe(0);
  });

  it('edita una plantilla aprobada: solo se guarda si Meta la acepta', async () => {
    const templates = mongo.db(DATABASE).collection('campaign_templates');
    const actor = { 'X-User-Id': '7' };
    const base = '/api/v1/message/campaigns/templates';
    const created = await request(app.getHttpServer()).post(base).set(actor).send({ name: 'editable', category: 'UTILITY', body_text: 'Hola', footer_text: 'Inttelgo' }).expect(201);
    const _id = new ObjectId(created.body.data.id as string);
    await templates.updateOne({ _id }, { $set: { status: 'APPROVED', meta_template_id: '888' } });
    const edit = (body: Record<string, unknown>) => request(app.getHttpServer()).put(`${base}/${_id.toHexString()}`).set(actor).send(body);
    const edits = () => calls.filter((call) => call.path === '/graph/888' && call.method === 'POST');

    // Mismo texto: no gasta la edición del día.
    await edit({ body_text: 'Hola', footer_text: 'Inttelgo', variable_ids: [] }).expect(200);
    expect(edits()).toHaveLength(0);
    // Categoría, imagen nueva o rechazo de Meta: no cambia nada aquí.
    expect((await edit({ category: 'MARKETING' })).status).toBe(409);
    expect((await edit({ header_type: 'IMAGE' })).status).toBe(400);
    expect((await edit({ body_text: 'prohibido' })).status).toBeGreaterThanOrEqual(400);
    expect(await templates.findOne({ _id })).toMatchObject({ body_text: 'Hola', status: 'APPROVED' });
    // Con partes que App no guarda no se edita: Meta las borraría.
    await templates.updateOne({ _id }, { $set: { meta_template_id: '889' } });
    expect((await edit({ body_text: 'Hola de nuevo' })).status).toBe(409);
    await templates.updateOne({ _id }, { $set: { meta_template_id: '888' } });

    const saved = await edit({ body_text: 'Hola de nuevo' }).expect(200);
    expect(saved.body.data).toMatchObject({ body_text: 'Hola de nuevo', footer_text: 'Inttelgo', status: 'PENDING' });
    expect(edits().pop()?.body).toEqual({ components: [{ type: 'BODY', text: 'Hola de nuevo' }, { type: 'FOOTER', text: 'Inttelgo' }] });

    // Rechazada: se corrige la misma en Meta, no se crea otra.
    await templates.updateOne({ _id }, { $set: { status: 'REJECTED' } });
    await edit({ body_text: 'Corregida' }).expect(200);
    await request(app.getHttpServer()).post(`${base}/${_id.toHexString()}/submit`).set(actor).expect(200);
    expect(edits().pop()?.body).toMatchObject({ category: 'UTILITY', components: [{ type: 'BODY', text: 'Corregida' }, { type: 'FOOTER' }] });
    expect(await templates.findOne({ _id })).toMatchObject({ status: 'PENDING', meta_template_id: '888' });
  });

  it('responde los errores con el sobre estándar', async () => {
    const notFound = await request(app.getHttpServer()).get('/api/v1/message/conversations/0123456789abcdef01234567');
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ success: false, error: { code: 'NOT_FOUND', message: 'Conversación no encontrada' } });
    const invalid = await request(app.getHttpServer()).get('/api/v1/message/conversations/abc');
    expect(invalid.status).toBe(400);
    const badFilter = await request(app.getHttpServer()).post('/api/v1/message/areas/search').send({ filters: [{ column: 'password', value: 'x' }] });
    expect(badFilter.status).toBe(400);
    expect(badFilter.body.error.message).toBe('Columna no permitida: password');
  });
});
