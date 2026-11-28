import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ObjectId } from 'mongodb';
import type { AnyBulkWriteOperation, Filter } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { ApiException, BadRequest, Conflict, NotFound } from '../common/exceptions';
import { maybeObjectId, toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import { slugify, trimOrNull } from '../common/text';
import type { FlowUserStateDoc, ProductDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { MetaClient, MetaPhoneNumber } from '../integrations/meta.client';
import { UserClient } from '../integrations/user.client';
import { CreateProductDto, RequestCodeDto, UpdateProductDto } from './product.dto';
import { productSeeds } from './products.seed';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  name: { type: 'string' as const },
  key: { type: 'string' as const },
  phone_number_id: { type: 'string' as const },
  display_phone_number: { type: 'string' as const },
  active: { type: 'bool' as const },
  bot_enabled: { type: 'bool' as const },
};
const PAGE = { sortable: ['id', 'name', 'key', 'position', 'create_at', 'update_at'], default_sort: 'position', default_order: 'asc' as const };
const ALIVE: Filter<ProductDoc> = { delete_at: null };
const BY_POSITION = { position: 1, name: 1, _id: 1 } as const;

/** Línea principal: se crea con META_NUMBER_ID la primera vez y recibe las conversaciones que ya existen. */
const BOOTSTRAP_PRODUCT = { key: 'principal', name: 'Principal', position: 1 };

export type ProductSummary = Pick<ProductDoc, '_id' | 'key' | 'name' | 'phone_number_id' | 'display_phone_number' | 'is_default'>;

@Injectable()
export class ProductsService implements OnApplicationBootstrap {
  private readonly log = new Logger(ProductsService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly meta: MetaClient,
    private readonly users: UserClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Al arrancar: si no hay productos y existe META_NUMBER_ID, crea el producto principal con ese número.
   * Las conversaciones y estados del bot que aún no tienen producto quedan en el principal.
   */
  async onApplicationBootstrap(): Promise<void> {
    if ((await this.mongo.products.countDocuments(ALIVE, { limit: 1 })) === 0 && this.config.meta.number_id) {
      const now = new Date();
      await this.mongo.products.insertOne({
        ...BOOTSTRAP_PRODUCT,
        description: null,
        phone_number_id: this.config.meta.number_id,
        waba_id: this.config.meta.waba_id || null,
        ...EMPTY_META,
        bot_enabled: true,
        flow_key: null,
        area_id: null,
        is_default: true,
        active: true,
        create_at: now,
        create_by: null,
        update_at: null,
        update_by: null,
        delete_at: null,
      } as ProductDoc);
      this.log.log(`Producto "${BOOTSTRAP_PRODUCT.name}" creado con META_NUMBER_ID ${this.config.meta.number_id}`);
    }
    if (this.config.seed) await this.seedProducts();
    const fallback = await this.defaultProduct();
    if (!fallback) return;
    const conversations = await this.mongo.conversations.updateMany(
      { $or: [{ product_id: { $exists: false } }, { product_id: null }] },
      { $set: { product_id: fallback._id } },
    );
    if (conversations.modifiedCount > 0) {
      this.log.log(`${conversations.modifiedCount} conversación(es) asignadas al producto ${fallback.key}`);
    }
    await this.migrateFlowStates(fallback._id);
  }

  // ─── Consultas ────────────────────────────────────────────────────────────

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<ProductDoc>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<ProductDoc>;
    const page = await paginate(this.mongo.products, filter, query, PAGE);
    return { ...page, items: await this.users.attach(page.items) };
  }

  async select(): Promise<{ items: { value: string; label: string; key: string; display_phone_number: string | null; is_default: boolean }[] }> {
    const products = await this.mongo.products.find({ ...ALIVE, active: true }).sort(BY_POSITION).toArray();
    return {
      items: products.map((product) => ({
        value: product._id.toHexString(),
        label: product.name,
        key: product.key,
        display_phone_number: product.display_phone_number,
        is_default: product.is_default,
      })),
    };
  }

  /** Productos activos con la cantidad de conversaciones que tienen mensajes del cliente sin leer. */
  async withUnread(): Promise<(ProductDoc & { unread_chats: number })[]> {
    const [products, counts] = await Promise.all([
      this.mongo.products.find({ ...ALIVE, active: true }).sort(BY_POSITION).toArray(),
      this.mongo.conversations
        .aggregate<{ _id: unknown; total: number }>([
          { $match: { unread_count: { $gt: 0 } } },
          { $group: { _id: '$product_id', total: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const byProduct = new Map(counts.map((row) => [String(row._id), row.total]));
    return products.map((product) => ({ ...product, unread_chats: byProduct.get(product._id.toHexString()) ?? 0 }));
  }

  async get(id: string): Promise<ProductDoc> {
    const product = await this.mongo.products.findOne({ _id: toObjectId(id), ...ALIVE });
    if (!product) throw new NotFound(`Producto ${id} no existe`);
    return (await this.users.attach([product]))[0];
  }

  async defaultProduct(): Promise<ProductDoc | null> {
    return (
      (await this.mongo.products.findOne({ ...ALIVE, is_default: true })) ??
      (await this.mongo.products.find(ALIVE).sort(BY_POSITION).limit(1).next())
    );
  }

  /** Producto del número que recibió el mensaje en Meta. Un número desconocido cae en el principal. */
  async byPhoneNumberId(phoneNumberId: string | null | undefined): Promise<ProductDoc | null> {
    const id = trimOrNull(phoneNumberId);
    if (id) {
      const product = await this.mongo.products.findOne({ ...ALIVE, phone_number_id: id });
      if (product) return product;
      this.log.warn(`Llegó un mensaje al número ${id}, que no es de ningún producto; se guarda en el principal`);
    }
    return this.defaultProduct();
  }

  /** Producto de una conversación (el principal si es vieja y no tiene). */
  async byId(id: ObjectId | string | null | undefined): Promise<ProductDoc | null> {
    const _id = id ? maybeObjectId(id) : null;
    if (_id) {
      const product = await this.mongo.products.findOne({ _id, ...ALIVE });
      if (product) return product;
    }
    return this.defaultProduct();
  }

  /** phone_number_id con el que se responde una conversación; null usa META_NUMBER_ID. */
  async numberFor(productId: ObjectId | string | null | undefined): Promise<string | null> {
    return (await this.byId(productId))?.phone_number_id ?? null;
  }

  // ─── Cambios ──────────────────────────────────────────────────────────────

  async create(body: CreateProductDto, actorId: number): Promise<ProductDoc> {
    const key = body.key?.trim() || slugify(body.name);
    if (!key) throw new BadRequest('No se pudo generar la key del producto');
    await this.ensureUnique(key, body.phone_number_id);
    const isFirst = (await this.mongo.products.countDocuments(ALIVE, { limit: 1 })) === 0;
    const isDefault = isFirst || body.is_default === true;
    const now = new Date();
    const doc = {
      key,
      name: body.name.trim(),
      description: trimOrNull(body.description),
      position: body.position ?? null,
      phone_number_id: body.phone_number_id.trim(),
      waba_id: trimOrNull(body.waba_id),
      ...EMPTY_META,
      bot_enabled: body.bot_enabled ?? false,
      flow_key: await this.flowKey(body.flow_key),
      area_id: await this.areaId(body.area_id),
      is_default: isDefault,
      active: isDefault ? true : body.active ?? true,
      create_at: now,
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    };
    if (isDefault) await this.mongo.products.updateMany({ ...ALIVE, is_default: true }, { $set: { is_default: false, update_at: now } });
    const { insertedId } = await this.mongo.products.insertOne(doc as ProductDoc);
    // Los datos del número en Meta se traen de una vez; si Meta falla el producto queda creado con el error.
    await this.refreshFromMeta(insertedId, actorId).catch(() => undefined);
    return this.get(insertedId.toHexString());
  }

  async update(id: string, body: UpdateProductDto, actorId: number): Promise<ProductDoc> {
    const current = await this.get(id);
    const changes: Partial<ProductDoc> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.description !== undefined) changes.description = trimOrNull(body.description);
    if (body.position !== undefined) changes.position = body.position;
    if (body.bot_enabled !== undefined) changes.bot_enabled = body.bot_enabled;
    if (body.flow_key !== undefined) changes.flow_key = await this.flowKey(body.flow_key);
    if (body.area_id !== undefined) changes.area_id = await this.areaId(body.area_id);
    if (body.waba_id !== undefined) changes.waba_id = trimOrNull(body.waba_id);
    if (body.key !== undefined && body.key !== current.key) {
      await this.ensureUnique(body.key, null, current._id);
      changes.key = body.key;
    }
    const numberChanged = body.phone_number_id !== undefined && body.phone_number_id.trim() !== current.phone_number_id;
    if (numberChanged) {
      await this.ensureUnique(null, body.phone_number_id!, current._id);
      Object.assign(changes, { phone_number_id: body.phone_number_id!.trim(), ...EMPTY_META });
    }
    if (body.is_default === false && current.is_default) {
      throw new Conflict('Siempre debe haber un producto principal: marca otro como principal');
    }
    if (body.active === false && (current.is_default || body.is_default)) {
      throw new Conflict('El producto principal no se puede desactivar');
    }
    if (body.active !== undefined) changes.active = body.active;
    if (body.is_default === true && !current.is_default) {
      changes.is_default = true;
      changes.active = true;
      await this.mongo.products.updateMany({ ...ALIVE, is_default: true }, { $set: { is_default: false, update_at: new Date(), update_by: actorId } });
    }
    if (Object.keys(changes).length === 0) throw new BadRequest('No hay campos por actualizar');
    await this.mongo.products.updateOne({ _id: current._id }, { $set: { ...changes, update_at: new Date(), update_by: actorId } });
    if (numberChanged || body.waba_id !== undefined) await this.refreshFromMeta(current._id, actorId).catch(() => undefined);
    return this.get(id);
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const product = await this.get(id);
    if (product.is_default) throw new Conflict('No se puede eliminar el producto principal');
    const inUse = await this.mongo.conversations.countDocuments({ product_id: product._id }, { limit: 1 });
    if (inUse > 0) throw new Conflict('El producto tiene conversaciones; desactívalo en lugar de eliminarlo');
    await this.mongo.products.updateOne({ _id: product._id }, { $set: { delete_at: new Date(), update_at: new Date(), update_by: actorId } });
    return { message: `Producto ${product.name} eliminado` };
  }

  // ─── Conexión con Meta ────────────────────────────────────────────────────

  async sync(id: string, actorId: number): Promise<ProductDoc> {
    const product = await this.get(id);
    await this.refreshFromMeta(product._id, actorId);
    return this.get(id);
  }

  async metaNumbers(wabaId?: string): Promise<(MetaPhoneNumber & { product_id: string | null })[]> {
    const fallback = wabaId || (await this.defaultProduct())?.waba_id || null;
    const numbers = await this.meta.phoneNumbers(fallback);
    const products = await this.mongo.products.find({ ...ALIVE, phone_number_id: { $in: numbers.map((item) => String(item.id)) } }).toArray();
    const byNumber = new Map(products.map((product) => [product.phone_number_id, product._id.toHexString()]));
    return numbers.map((item) => ({ ...item, product_id: byNumber.get(String(item.id)) ?? null }));
  }

  async requestCode(id: string, body: RequestCodeDto, actorId: number): Promise<{ message: string }> {
    const product = await this.get(id);
    await this.withMetaError(product._id, actorId, () => this.meta.requestCode(product.phone_number_id, body.method ?? 'SMS', body.language || 'es'));
    return { message: `Meta envió el código de verificación por ${body.method === 'VOICE' ? 'llamada' : 'SMS'}` };
  }

  async verifyCode(id: string, code: string, actorId: number): Promise<ProductDoc> {
    const product = await this.get(id);
    await this.withMetaError(product._id, actorId, () => this.meta.verifyCode(product.phone_number_id, code));
    await this.refreshFromMeta(product._id, actorId).catch(() => undefined);
    return this.get(id);
  }

  /** Registra el número en la Cloud API y, de una vez, suscribe la app a los webhooks de su cuenta. */
  async register(id: string, pin: string, actorId: number): Promise<ProductDoc> {
    const product = await this.get(id);
    await this.withMetaError(product._id, actorId, () => this.meta.register(product.phone_number_id, pin));
    await this.mongo.products.updateOne(
      { _id: product._id },
      { $set: { registered: true, registered_at: new Date(), last_error: null, update_at: new Date(), update_by: actorId } },
    );
    await this.subscribe(id, actorId).catch((error) => this.log.warn(`Producto ${product.key}: no se pudo suscribir a los webhooks: ${error.message}`));
    await this.refreshFromMeta(product._id, actorId).catch(() => undefined);
    return this.get(id);
  }

  async deregister(id: string, actorId: number): Promise<ProductDoc> {
    const product = await this.get(id);
    await this.withMetaError(product._id, actorId, () => this.meta.deregister(product.phone_number_id));
    await this.mongo.products.updateOne(
      { _id: product._id },
      { $set: { registered: false, registered_at: null, last_error: null, update_at: new Date(), update_by: actorId } },
    );
    await this.refreshFromMeta(product._id, actorId).catch(() => undefined);
    return this.get(id);
  }

  async subscribe(id: string, actorId: number): Promise<ProductDoc> {
    const product = await this.get(id);
    await this.withMetaError(product._id, actorId, () => this.meta.subscribeApp(product.waba_id));
    await this.mongo.products.updateOne(
      { _id: product._id },
      { $set: { webhook_subscribed: true, subscribed_at: new Date(), last_error: null, update_at: new Date(), update_by: actorId } },
    );
    return this.get(id);
  }

  // ─── Internos ─────────────────────────────────────────────────────────────

  /**
   * Crea los productos de `products.seed.ts` que no existan (por key o por número) y los sincroniza con Meta.
   * Lo que ya existe no se toca: el número pudo cambiarse desde el App.
   */
  private async seedProducts(): Promise<void> {
    for (const seed of productSeeds(this.config)) {
      const existing = await this.mongo.products.findOne({ ...ALIVE, $or: [{ key: seed.key }, { phone_number_id: seed.phone_number_id }] });
      if (existing) continue;
      const { insertedId } = await this.mongo.products.insertOne({
        key: seed.key,
        name: seed.name,
        description: seed.description,
        position: seed.position,
        phone_number_id: seed.phone_number_id,
        waba_id: this.config.meta.waba_id || null,
        ...EMPTY_META,
        bot_enabled: seed.bot_enabled,
        flow_key: null,
        area_id: seed.area_id ? new ObjectId(seed.area_id) : null,
        is_default: false,
        active: true,
        create_at: new Date(),
        create_by: null,
        update_at: null,
        update_by: null,
        delete_at: null,
      } as ProductDoc);
      this.log.log(`Siembra: producto "${seed.name}" creado con el número ${seed.phone_number_id}`);
      await this.refreshFromMeta(insertedId, null).catch((error) =>
        this.log.warn(`Siembra: no se pudo sincronizar "${seed.name}" con Meta: ${error?.message ?? error}`),
      );
    }
  }

  private async refreshFromMeta(id: ObjectId, actorId: number | null): Promise<void> {
    const product = await this.mongo.products.findOne({ _id: id });
    if (!product) return;
    const info = await this.withMetaError(id, actorId, () => this.meta.phoneNumber(product.phone_number_id));
    const subscribed = await this.meta
      .subscribedApps(product.waba_id)
      .then((apps) => apps.length > 0)
      .catch(() => product.webhook_subscribed ?? null);
    const status = info.status ?? null;
    await this.mongo.products.updateOne(
      { _id: id },
      {
        $set: {
          display_phone_number: info.display_phone_number ?? null,
          verified_name: info.verified_name ?? null,
          quality_rating: info.quality_rating ?? null,
          meta_status: status,
          name_status: info.name_status ?? null,
          code_verification_status: info.code_verification_status ?? null,
          // Meta marca CONNECTED a los números registrados en la Cloud API.
          registered: status === 'CONNECTED' ? true : product.registered ?? null,
          webhook_subscribed: subscribed,
          synced_at: new Date(),
          last_error: null,
          update_at: new Date(),
          update_by: actorId,
        },
      },
    );
  }

  /** Llama a Meta y guarda el error en el producto para mostrarlo en la configuración. */
  private async withMetaError<T>(id: ObjectId, actorId: number | null, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const message = error instanceof ApiException || error instanceof Error ? error.message : String(error);
      await this.mongo.products.updateOne({ _id: id }, { $set: { last_error: message.slice(0, 500), update_at: new Date(), update_by: actorId } });
      throw error;
    }
  }

  private async ensureUnique(key: string | null, phoneNumberId: string | null, exceptId?: ObjectId): Promise<void> {
    if (key) {
      const existing = await this.mongo.products.findOne({ ...ALIVE, key });
      if (existing && (!exceptId || !existing._id.equals(exceptId))) {
        throw new Conflict(`Ya existe un producto con la key ${key}`);
      }
    }
    if (phoneNumberId) {
      const existing = await this.mongo.products.findOne({ ...ALIVE, phone_number_id: phoneNumberId.trim() });
      if (existing && (!exceptId || !existing._id.equals(exceptId))) {
        throw new Conflict(`El número ${phoneNumberId} ya está en el producto ${existing.name}`);
      }
    }
  }

  private async flowKey(value: string | null | undefined): Promise<string | null> {
    const key = trimOrNull(value);
    if (!key) return null;
    const flow = await this.mongo.flows.findOne({ key, delete_at: null });
    if (!flow) throw new NotFound(`El flujo ${key} no existe`);
    return key;
  }

  private async areaId(value: string | null | undefined): Promise<ObjectId | null> {
    const raw = trimOrNull(value);
    if (!raw) return null;
    const area = await this.mongo.areas.findOne({ _id: toObjectId(raw, 'area_id'), delete_at: null });
    if (!area) throw new NotFound('El área no existe');
    return area._id;
  }

  /** Los estados del bot pasan de `wa_id` a `wa_id:product_id`, porque el cliente lleva un flujo por número. */
  private async migrateFlowStates(productId: ObjectId): Promise<void> {
    const legacy = await this.mongo.flowUserStates.find({ product_id: { $exists: false } }).toArray();
    if (legacy.length === 0) return;
    const operations: AnyBulkWriteOperation<FlowUserStateDoc>[] = [];
    for (const state of legacy) {
      const _id = flowStateId(state.user_id, productId);
      const { _id: _legacy, ...rest } = state;
      operations.push({ replaceOne: { filter: { _id }, replacement: { ...rest, product_id: productId }, upsert: true } });
      if (state._id !== _id) operations.push({ deleteOne: { filter: { _id: state._id } } });
    }
    await this.mongo.flowUserStates.bulkWrite(operations, { ordered: true });
    this.log.log(`${legacy.length} estado(s) del bot asignados al producto principal`);
  }
}

/** Id del estado del bot de un cliente en un producto. */
export function flowStateId(waId: string, productId: ObjectId | string | null | undefined): string {
  const phone = String(waId).trim();
  const product = productId ? String(productId) : '';
  return product ? `${phone}:${product}` : phone;
}

const EMPTY_META = {
  display_phone_number: null,
  verified_name: null,
  quality_rating: null,
  meta_status: null,
  name_status: null,
  code_verification_status: null,
  registered: null,
  registered_at: null,
  webhook_subscribed: null,
  subscribed_at: null,
  synced_at: null,
  last_error: null,
};
