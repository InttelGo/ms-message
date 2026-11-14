import { Injectable } from '@nestjs/common';

export interface TypingUser {
  id: number | string;
  name: string | null;
}

interface Entry extends TypingUser {
  expires: number;
}

/** Sin un nuevo evento en este tiempo, el usuario deja de "estar escribiendo". */
export const TYPING_TTL_MS = 5000;

/**
 * Quién está escribiendo en cada conversación. Vive en memoria del proceso: con varias réplicas
 * de ms-message habría que moverlo a Redis (junto con el adapter de Socket.IO).
 */
@Injectable()
export class TypingRegistry {
  private readonly conversations = new Map<string, Map<string, Entry>>();

  /** Devuelve true si cambió el estado (empezó o dejó de escribir). */
  set(conversationId: string, user: TypingUser, typing: boolean, now = Date.now()): boolean {
    const key = String(user.id);
    let users = this.conversations.get(conversationId);
    if (typing) {
      if (!users) {
        users = new Map();
        this.conversations.set(conversationId, users);
      }
      const existed = users.has(key) && users.get(key)!.expires > now;
      users.set(key, { id: user.id, name: user.name, expires: now + TYPING_TTL_MS });
      return !existed;
    }
    const removed = users?.delete(key) ?? false;
    if (users && users.size === 0) this.conversations.delete(conversationId);
    return removed;
  }

  list(conversationId: string, now = Date.now()): TypingUser[] {
    const users = this.conversations.get(conversationId);
    if (!users) return [];
    const active: TypingUser[] = [];
    for (const [key, entry] of users) {
      if (entry.expires <= now) users.delete(key);
      else active.push({ id: entry.id, name: entry.name });
    }
    if (users.size === 0) this.conversations.delete(conversationId);
    return active;
  }

  /** Quita al usuario de todas las conversaciones (desconexión). Devuelve las conversaciones afectadas. */
  forget(userId: number | string): string[] {
    const affected: string[] = [];
    for (const [conversationId, users] of this.conversations) {
      if (users.delete(String(userId))) affected.push(conversationId);
      if (users.size === 0) this.conversations.delete(conversationId);
    }
    return affected;
  }

  /** Entradas vencidas: [conversación, usuario] para avisar que dejaron de escribir. */
  sweep(now = Date.now()): { conversation_id: string; user: TypingUser }[] {
    const expired: { conversation_id: string; user: TypingUser }[] = [];
    for (const [conversationId, users] of this.conversations) {
      for (const [key, entry] of users) {
        if (entry.expires <= now) {
          users.delete(key);
          expired.push({ conversation_id: conversationId, user: { id: entry.id, name: entry.name } });
        }
      }
      if (users.size === 0) this.conversations.delete(conversationId);
    }
    return expired;
  }
}
