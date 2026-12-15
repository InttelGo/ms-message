import { Injectable } from '@nestjs/common';
import type { ObjectId } from 'mongodb';
import { NotFound } from '../common/exceptions';
import { maybeObjectId } from '../common/object-id';
import type { FlowUserStateDoc, FlowUserStatus } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { flowStateId, ProductsService } from '../products/products.service';

export interface SaveFlowState {
  user_id: string;
  product_id?: ObjectId | string | null;
  flow_key: string | null;
  current_message_key: string;
  /** Cuadro del grafo en que va; sin él se busca por el mensaje. */
  current_node_id?: string | null;
  variables?: Record<string, unknown>;
  status?: FlowUserStatus;
  conversation_id?: ObjectId | string | null;
}

/**
 * Dónde va cada cliente dentro del flujo y qué variables lleva capturadas. Hay un estado por cliente y producto
 * (`wa_id:product_id`): el flujo de ventas no se mezcla con el de soporte.
 */
@Injectable()
export class FlowUserStatesService {
  constructor(
    private readonly mongo: MongoService,
    private readonly products: ProductsService,
  ) {}

  /** Sin producto (y sin `wa_id:product_id` en el id) se usa el producto principal. */
  private async resolveId(userId: string, productId?: ObjectId | string | null): Promise<string> {
    if (productId || userId.includes(':')) return flowStateId(userId, productId);
    return flowStateId(userId, (await this.products.defaultProduct())?._id ?? null);
  }

  find(userId: string, productId?: ObjectId | string | null): Promise<FlowUserStateDoc | null> {
    return this.resolveId(userId, productId).then((_id) => this.mongo.flowUserStates.findOne({ _id }));
  }

  async get(userId: string, productId?: string | null): Promise<FlowUserStateDoc> {
    const state = await this.find(userId, productId);
    if (!state) throw new NotFound('Estado del usuario no encontrado');
    return state;
  }

  async save(input: SaveFlowState): Promise<FlowUserStateDoc> {
    const userId = input.user_id.trim();
    const now = new Date();
    const conversationId = input.conversation_id ? maybeObjectId(input.conversation_id) : null;
    const productId = input.product_id ? maybeObjectId(input.product_id) : (await this.products.defaultProduct())?._id ?? null;
    const state = await this.mongo.flowUserStates.findOneAndUpdate(
      { _id: flowStateId(userId, productId) },
      {
        $set: {
          user_id: userId,
          product_id: productId,
          flow_key: input.flow_key?.trim() || null,
          current_message_key: input.current_message_key.trim(),
          current_node_id: input.current_node_id ?? null,
          variables: input.variables && typeof input.variables === 'object' ? input.variables : {},
          status: input.status ?? 'active',
          conversation_id: conversationId,
          last_interaction_at: now,
          update_at: now,
        },
        $setOnInsert: { create_at: now },
      },
      { upsert: true, returnDocument: 'after' },
    );
    return state!;
  }

  async clear(userId: string, productId?: string | null): Promise<{ message: string }> {
    const result = await this.mongo.flowUserStates.deleteOne({ _id: await this.resolveId(userId, productId) });
    if (result.deletedCount === 0) throw new NotFound('Estado del usuario no encontrado');
    return { message: 'Estado del usuario eliminado' };
  }
}
