import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { fullName } from '../common/text';
import { callService } from './http-json';

export interface UserSummary {
  id: number;
  username: string | null;
  first_name: string | null;
  second_name: string | null;
  first_last_name: string | null;
  second_last_name: string | null;
  full_name: string | null;
  color: string | null;
}

const TTL_MS = 5 * 60 * 1000;

/** Usuarios administrativos de ms-user, con caché corta para el socket y los remitentes. */
@Injectable()
export class UserClient {
  private readonly log = new Logger(UserClient.name);
  private readonly cache = new Map<number, { user: UserSummary; expires: number }>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async findById(id: number | null | undefined): Promise<UserSummary | null> {
    if (!id) return null;
    return (await this.findByIds([id])).get(id) ?? null;
  }

  /** Si ms-user no responde, devuelve lo que haya en caché (o vacío). */
  async findByIds(ids: (number | null | undefined)[]): Promise<Map<number, UserSummary>> {
    const now = Date.now();
    const found = new Map<number, UserSummary>();
    const missing: number[] = [];
    for (const id of new Set(ids.filter((value): value is number => Number.isInteger(value) && (value as number) > 0))) {
      const cached = this.cache.get(id);
      if (cached && cached.expires > now) found.set(id, cached.user);
      else missing.push(id);
    }
    if (missing.length === 0) return found;
    try {
      const data = await callService('ms-user', `${this.config.services.user_url}/api/v1/user/search`, {
        method: 'POST',
        query: { skip: 0, limit: 1000, sort_by: 'id', sort_order: 'asc' },
        body: { filters: [{ column: 'id', operator: 'in', value: missing }] },
        timeout_ms: this.config.services.timeout_ms,
      });
      for (const node of data?.users ?? data?.items ?? []) {
        if (node?.id == null) continue;
        const user = toUser(node);
        this.cache.set(user.id, { user, expires: now + TTL_MS });
        found.set(user.id, user);
      }
    } catch (error) {
      this.log.warn(`No se pudo cargar la información del usuario: ${error.message}`);
      for (const id of missing) {
        const cached = this.cache.get(id);
        if (cached) found.set(id, cached.user);
      }
    }
    return found;
  }

  /** Agrega `create_user` / `update_user` (u otros) a cada registro según sus campos *_by. */
  async attach<T extends Record<string, any>>(items: T[], fields: string[] = ['create_by', 'update_by']): Promise<T[]> {
    const ids = items.flatMap((item) => fields.map((field) => item?.[field]));
    const users = await this.findByIds(ids);
    return items.map((item) => {
      const output: Record<string, any> = { ...item };
      for (const field of fields) {
        output[field.replace(/_by$/, '_user')] = users.get(item?.[field]) ?? null;
      }
      return output as T;
    });
  }
}

const pick = (node: any, ...names: string[]): string | null => {
  for (const name of names) {
    const value = node?.[name];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return null;
};

function toUser(node: any): UserSummary {
  const user = {
    id: Number(node.id),
    username: pick(node, 'username'),
    first_name: pick(node, 'first_name', 'firstName'),
    second_name: pick(node, 'second_name', 'secondName'),
    first_last_name: pick(node, 'first_last_name', 'firstLastName'),
    second_last_name: pick(node, 'second_last_name', 'secondLastName'),
    color: pick(node, 'color'),
  };
  return { ...user, full_name: fullName(user) };
}
