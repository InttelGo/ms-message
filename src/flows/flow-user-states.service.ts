import { Injectable } from '@nestjs/common';
import type { ObjectId } from 'mongodb';
import { NotFound } from '../common/exceptions';
import { maybeObjectId } from '../common/object-id';
import type { FlowUserStateDoc, FlowUserStatus } from '../database/documents';
import { MongoService } from '../database/mongo.service';

export interface SaveFlowState {
  user_id: string;
  flow_key: string | null;
  current_message_key: string;
  variables?: Record<string, unknown>;
  status?: FlowUserStatus;
  conversation_id?: ObjectId | string | null;
}

/** Dónde va cada cliente (wa_id) dentro del flujo y qué variables lleva capturadas. */
@Injectable()
export class FlowUserStatesService {
  constructor(private readonly mongo: MongoService) {}

  find(userId: string): Promise<FlowUserStateDoc | null> {
    return this.mongo.flowUserStates.findOne({ _id: userId.trim() });
  }

  async get(userId: string): Promise<FlowUserStateDoc> {
    const state = await this.find(userId);
    if (!state) throw new NotFound('Estado del usuario no encontrado');
    return state;
  }

  async save(input: SaveFlowState): Promise<FlowUserStateDoc> {
    const userId = input.user_id.trim();
    const now = new Date();
    const conversationId = input.conversation_id ? maybeObjectId(input.conversation_id) : null;
    const state = await this.mongo.flowUserStates.findOneAndUpdate(
      { _id: userId },
      {
        $set: {
          user_id: userId,
          flow_key: input.flow_key?.trim() || null,
          current_message_key: input.current_message_key.trim(),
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

  async clear(userId: string): Promise<{ message: string }> {
    const result = await this.mongo.flowUserStates.deleteOne({ _id: userId.trim() });
    if (result.deletedCount === 0) throw new NotFound('Estado del usuario no encontrado');
    return { message: 'Estado del usuario eliminado' };
  }
}
