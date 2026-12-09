import { Inject, Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { APP_CONFIG, AppConfig } from '../config/env';
import { BadRequest, NotFound } from '../common/exceptions';
import type { StoredFile } from '../database/documents';

/** WhatsApp acepta en el encabezado imágenes JPEG o PNG de hasta 5 MB. */
export const MAX_HEADER_IMAGE = 5 * 1024 * 1024;

const SIGNATURES: { mime: string; ext: string; test: (bytes: Buffer) => boolean }[] = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
];

/** Imágenes de encabezado guardadas en disco (CAMPAIGN_MEDIA_DIRECTORY). */
@Injectable()
export class MediaStorage {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private get root(): string {
    return resolve(process.cwd(), this.config.campaigns.media_directory);
  }

  /** Valida (JPEG/PNG por contenido, ≤ 5 MB) y guarda la imagen en `folder`. */
  async saveImage(folder: string, file: Express.Multer.File | undefined): Promise<StoredFile> {
    if (!file?.buffer?.length) throw new BadRequest('Selecciona una imagen (campo file)');
    if (file.size > MAX_HEADER_IMAGE || file.buffer.length > MAX_HEADER_IMAGE) {
      throw new BadRequest('La imagen del encabezado no puede pasar de 5 MB');
    }
    const kind = SIGNATURES.find((signature) => signature.test(file.buffer));
    if (!kind) throw new BadRequest('WhatsApp solo acepta imágenes JPG o PNG en el encabezado');
    const relative = `${folder}/${Date.now()}-${randomUUID().slice(0, 8)}.${kind.ext}`;
    const target = this.path(relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.buffer);
    return { file: relative, name: file.originalname?.slice(0, 200) || null, mime_type: kind.mime, size: file.buffer.length, uploaded_at: new Date() };
  }

  async read(stored: StoredFile): Promise<Buffer> {
    try {
      return await readFile(this.path(stored.file));
    } catch {
      throw new NotFound('La imagen ya no existe en el servidor');
    }
  }

  async stream(stored: StoredFile | null | undefined): Promise<{ stream: Readable; size: number; mime_type: string; name: string }> {
    if (!stored) throw new NotFound('No hay imagen guardada');
    const path = this.path(stored.file);
    const info = await stat(path).catch(() => null);
    if (!info) throw new NotFound('La imagen ya no existe en el servidor');
    return { stream: createReadStream(path), size: info.size, mime_type: stored.mime_type, name: stored.name || stored.file.split('/').pop()! };
  }

  async remove(stored: StoredFile | null | undefined): Promise<void> {
    if (!stored) return;
    await rm(this.path(stored.file), { force: true }).catch(() => undefined);
  }

  /** Ruta absoluta sin salir de la carpeta raíz. */
  private path(relative: string): string {
    const full = resolve(join(this.root, relative));
    if (!full.startsWith(this.root + sep)) throw new BadRequest('Ruta de archivo no válida');
    return full;
  }
}
