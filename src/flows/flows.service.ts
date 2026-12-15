import { Injectable } from '@nestjs/common';
import type { Filter, ObjectId } from 'mongodb';
import { BadRequest, Conflict, NotFound } from '../common/exceptions';
import { toObjectId } from '../common/object-id';
import { Page, PageQuery, paginate } from '../common/pagination';
import { AUDIT_COLUMNS, buildFilter, SearchFilter } from '../common/search';
import type { FlowDoc, FlowGraph } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { UserClient } from '../integrations/user.client';
import { CreateFlowDto, FlowBodyDto } from './flow.dto';
import { actionsByMessageKey, ambiguousConditions, enrichEdges, prepareGraphForSave, RemovedEdge, toReactFlow, validateGraph } from './flow-graph';

export const DEFAULT_FLOW_KEY = 'flujo_principal';

const COLUMNS = {
  ...AUDIT_COLUMNS,
  key: { type: 'string' as const },
  name: { type: 'string' as const },
  description: { type: 'string' as const },
  active: { type: 'bool' as const },
  entry_message_key: { type: 'string' as const },
  regex_key: { type: 'string' as const },
  product_ids: { type: 'object_id' as const },
};
const PAGE = { sortable: ['id', 'key', 'name', 'active', 'entry_message_key', 'regex_key', 'product_ids', 'create_at', 'update_at'], default_sort: 'name', default_order: 'asc' as const };
const ALIVE: Filter<FlowDoc> = { delete_at: null };
/** Flujos que pueden correr en ese número: los suyos y los que son para todos. */
const runsIn = (productId: ObjectId): Filter<FlowDoc> => ({ $or: [{ product_ids: productId }, { product_ids: { $in: [null, []] } }] });

/** Productos del flujo para la lista; vacío: todos. */
type WithProducts<T> = T & { products: { id: ObjectId; key: string; name: string }[] };

export interface FlowSaveResult {
  flow: FlowDoc;
  synced_message_keys: string[];
  graph_warnings: string[];
  removed_edges: RemovedEdge[];
}

/** Valida que regex_key sea una expresión regular. */
export function compileRegexKey(pattern: string): RegExp {
  try {
    return new RegExp(pattern.trim(), 'i');
  } catch (error) {
    throw new BadRequest(`regex_key no es una expresión regular válida: ${error.message}`);
  }
}

@Injectable()
export class FlowsService {
  constructor(
    private readonly mongo: MongoService,
    private readonly users: UserClient,
  ) {}

  async list(query: PageQuery, filters?: SearchFilter[]): Promise<Page<WithProducts<FlowDoc>>> {
    const filter = { $and: [ALIVE, buildFilter(filters, COLUMNS)] } as Filter<FlowDoc>;
    const page = await paginate(this.mongo.flows, filter, query, PAGE);
    return { ...page, items: await this.attachProducts(await this.users.attach(page.items)) };
  }

  async getByKey(key: string): Promise<FlowDoc> {
    const flow = await this.mongo.flows.findOne({ key: key.trim(), delete_at: null });
    if (!flow) throw new NotFound('Flujo no encontrado');
    return (await this.users.attach([flow]))[0];
  }

  /** Grafo listo para `<ReactFlow />`, con título, ícono y vista previa de cada mensaje automático. */
  async graphByKey(key: string): Promise<Record<string, unknown>> {
    const flow = await this.getByKey(key);
    const keys = flow.graph.nodes.map((node) => node.data?.message_key).filter(Boolean);
    const messages = await this.mongo.autoMessages.find({ key: { $in: keys }, delete_at: null }).toArray();
    const preview = toReactFlow(flow.graph, new Map(messages.map((message) => [message.key, message])));
    return { key: flow.key, name: flow.name, entry_message_key: flow.entry_message_key, regex_key: flow.regex_key, active: flow.active, product_ids: flow.product_ids ?? [], ...preview };
  }

  async create(body: CreateFlowDto, actorId: number): Promise<FlowSaveResult> {
    if (await this.mongo.flows.findOne({ key: body.key })) {
      throw new Conflict('Ya existe un flujo con esa key');
    }
    const prepared = await this.prepare(body);
    const productIds = await this.requireProducts(body.product_ids);
    const now = new Date();
    const doc = {
      key: body.key,
      name: body.name.trim(),
      description: body.description?.trim() || null,
      active: body.active !== false,
      entry_message_key: body.entry_message_key.trim(),
      regex_key: body.regex_key.trim(),
      product_ids: productIds,
      graph: prepared.graph,
      create_at: now,
      create_by: actorId,
      update_at: null,
      update_by: null,
      delete_at: null,
    };
    const { insertedId } = await this.mongo.flows.insertOne(doc as FlowDoc);
    const synced = body.sync_actions === false ? [] : await this.syncActions(prepared.graph, actorId);
    return {
      flow: { ...(doc as FlowDoc), _id: insertedId },
      synced_message_keys: synced,
      graph_warnings: prepared.warnings,
      removed_edges: prepared.removed_edges,
    };
  }

  async update(key: string, body: FlowBodyDto, actorId: number): Promise<FlowSaveResult> {
    const current = await this.getByKey(key);
    const prepared = await this.prepare(body);
    await this.mongo.flows.updateOne(
      { _id: current._id },
      {
        $set: {
          name: body.name.trim(),
          // Sin el campo se conserva (el editor de la App no la muestra).
          ...(body.description !== undefined ? { description: body.description?.trim() || null } : {}),
          active: body.active !== false,
          entry_message_key: body.entry_message_key.trim(),
          regex_key: body.regex_key.trim(),
          // Sin el campo se conservan los productos que ya tenía.
          ...(body.product_ids !== undefined ? { product_ids: await this.requireProducts(body.product_ids) } : {}),
          graph: prepared.graph,
          update_at: new Date(),
          update_by: actorId,
        },
      },
    );
    const synced = body.sync_actions === false ? [] : await this.syncActions(prepared.graph, actorId);
    return {
      flow: await this.getByKey(key),
      synced_message_keys: synced,
      graph_warnings: prepared.warnings,
      removed_edges: prepared.removed_edges,
    };
  }

  async toggleActive(id: string, active: boolean, actorId: number): Promise<FlowDoc> {
    const flow = await this.mongo.flows.findOneAndUpdate(
      { _id: toObjectId(id), delete_at: null },
      { $set: { active, update_at: new Date(), update_by: actorId } },
      { returnDocument: 'after' },
    );
    if (!flow) throw new NotFound('Flujo no encontrado');
    return flow;
  }

  async remove(id: string, actorId: number): Promise<{ message: string }> {
    const flow = await this.mongo.flows.findOneAndUpdate(
      { _id: toObjectId(id), delete_at: null },
      { $set: { active: false, delete_at: new Date(), update_at: new Date(), update_by: actorId } },
    );
    if (!flow) throw new NotFound('Flujo no encontrado');
    return { message: `Flujo ${flow.key} eliminado` };
  }

  /** Flujos activos de ese número: primero los propios del producto, después los de todos, y al final el principal. */
  async activeFlows(productId: ObjectId): Promise<FlowDoc[]> {
    const flows = await this.mongo.flows.find({ $and: [{ active: true, delete_at: null }, runsIn(productId)] }).toArray();
    const order = (flow: FlowDoc) => (flow.product_ids?.length ? 0 : 2) + (flow.key === DEFAULT_FLOW_KEY ? 1 : 0);
    return flows.sort((a, b) => order(a) - order(b));
  }

  /** El flujo (sin key, el principal) si está activo y puede correr en ese número. */
  async activeByKey(key: string | null | undefined, productId: ObjectId): Promise<FlowDoc | null> {
    return this.mongo.flows.findOne({ $and: [{ key: key?.trim() || DEFAULT_FLOW_KEY, active: true, delete_at: null }, runsIn(productId)] });
  }

  private async attachProducts<T extends FlowDoc>(flows: T[]): Promise<WithProducts<T>[]> {
    const ids = flows.flatMap((flow) => flow.product_ids ?? []);
    const products = ids.length ? await this.mongo.products.find({ _id: { $in: ids } }, { projection: { key: 1, name: 1 } }).toArray() : [];
    const byId = new Map(products.map((product) => [product._id.toHexString(), { id: product._id, key: product.key, name: product.name }]));
    return flows.map((flow) => ({ ...flow, products: (flow.product_ids ?? []).flatMap((id) => byId.get(id.toHexString()) ?? []) }));
  }

  private async requireProducts(values: string[] | null | undefined): Promise<ObjectId[]> {
    const ids = [...new Set(values ?? [])].map((value) => toObjectId(value, 'product_ids'));
    if (ids.length === 0) return [];
    const found = await this.mongo.products.countDocuments({ _id: { $in: ids }, delete_at: null });
    if (found !== ids.length) throw new NotFound('Uno de los productos del flujo ya no existe; quítalo y guarda de nuevo');
    return ids;
  }

  private async prepare(body: FlowBodyDto): Promise<{ graph: FlowGraph; warnings: string[]; removed_edges: RemovedEdge[] }> {
    compileRegexKey(body.regex_key);
    const raw = body.graph && (Array.isArray((body.graph as any).nodes) || Array.isArray((body.graph as any).edges))
      ? body.graph
      : { nodes: body.nodes ?? [], edges: body.edges ?? [], viewport: body.viewport ?? { x: 0, y: 0, zoom: 1 } };
    const prepared = prepareGraphForSave(raw);
    const validation = validateGraph(prepared.graph, body.entry_message_key.trim());
    const errors = [...validation.errors];
    if (validation.message_keys.length > 0) {
      const existing = await this.mongo.autoMessages
        .find({ key: { $in: validation.message_keys }, delete_at: null }, { projection: { key: 1 } })
        .toArray();
      const found = new Set(existing.map((message) => message.key));
      for (const key of validation.message_keys) {
        if (!found.has(key)) errors.push(`No existe el mensaje automático "${key}"`);
      }
    }
    if (errors.length > 0) {
      throw new BadRequest('El grafo del flujo no es válido', {
        errors,
        graph_warnings: prepared.warnings,
        removed_edges: prepared.removed_edges,
      });
    }
    prepared.warnings.push(...ambiguousConditions(prepared.graph));
    return { ...prepared, graph: enrichEdges(prepared.graph) };
  }

  /** Guarda en cada mensaje automático los botones que le cuelgan en el grafo. */
  private async syncActions(graph: FlowGraph, actorId: number): Promise<string[]> {
    const synced: string[] = [];
    for (const [key, actions] of actionsByMessageKey(graph)) {
      const result = await this.mongo.autoMessages.updateOne(
        { key, delete_at: null },
        { $set: { actions, update_at: new Date(), update_by: actorId } },
      );
      if (result.matchedCount > 0) synced.push(key);
    }
    return synced;
  }
}
