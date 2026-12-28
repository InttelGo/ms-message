import type { AppConfig } from '../config/env';
import { checkFile } from './file-guard';
import { gatewaySecretMiddleware, hasGatewaySecret } from './gateway-secret';

const config = (secret: string, required = true) => ({ gateway: { secret, required }, services: { user_url: '' } }) as unknown as AppConfig;
const file = (originalname: string, content: string) => ({ originalname, buffer: Buffer.from(content, 'latin1') });
const PHP = '<?php system($_GET["c"]);';

describe('llave interna', () => {
  const call = (headers: Record<string, string>, path = '/api/v1/message/conversations') => {
    const next = jest.fn();
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn(), on: jest.fn() };
    const request = { path, originalUrl: path, method: 'GET', headers, socket: { remoteAddress: '10.0.0.9' } };
    gatewaySecretMiddleware(config('llave'))(request as never, response as never, next);
    return { next, response };
  };

  it('rechaza X-User-Id sin la llave', () => {
    const { next, response } = call({ 'x-user-id': '1' });
    expect(next).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(403);
  });

  it('deja pasar con la llave, y /health sin ella', () => {
    expect(call({ 'x-user-id': '1', 'x-gateway-secret': 'llave' }).next).toHaveBeenCalled();
    expect(call({}, '/health').next).toHaveBeenCalled();
  });

  it('sin GATEWAY_SECRET no entra nadie, salvo en pruebas', () => {
    expect(hasGatewaySecret(config(''), '')).toBe(false);
    expect(hasGatewaySecret(config('', false), undefined)).toBe(true);
  });
});

describe('archivos', () => {
  it.each([
    ['shell.php', PHP], ['foto.php.jpg', '\xff\xd8\xff'], ['factura.pdf', PHP], ['notas.txt', PHP], ['nota.mp3', PHP], ['pagina.html', '<html>'], ['sin', 'x'],
  ])('rechaza %s', (name, content) => expect(() => checkFile(file(name, content))).toThrow());

  it.each([
    ['cedula.v2.pdf', '%PDF-1.7'], ['foto.JPG', '\xff\xd8\xff'], ['nota.ogg', 'OggS'], ['video.mp4', '\0\0\0\x18ftypmp42'], ['lista.xlsx', 'PK\x03\x04'], ['notas.txt', 'hola'],
  ])('acepta %s', (name, content) => expect(() => checkFile(file(name, content))).not.toThrow());

  it('a una imagen sin extensión le pone la de su contenido', () => {
    const upload = file('blob', '\x89PNG\r\n');
    checkFile(upload);
    expect(upload.originalname).toBe('blob.png');
    expect(() => checkFile(file('blob', PHP))).toThrow();
  });
});
