import { Inject, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { parseUserId } from '../common/actor';
import { APP_CONFIG, AppConfig } from '../config/env';
import { UserClient } from '../integrations/user.client';
import { CLIENT_EVENTS, SERVER_EVENTS, areaRoom, conversationRoom } from './events';
import { RealtimeService } from './realtime.service';
import { TypingRegistry, TypingUser } from './typing.registry';

interface SocketUser {
  id: number | string;
  name: string | null;
}

interface SocketState {
  user: SocketUser | null;
  area_id: string | null;
  conversation_id: string | null;
}

const id = (value: unknown): string | null => {
  const text = value === undefined || value === null ? '' : String(value).trim();
  return text ? text : null;
};

/**
 * Socket.IO de ms-message. El App entra por el puente de proxy-meta, que valida el token y manda
 * `X-User-Id` en el handshake; con eso se sabe quién escribe sin confiar en lo que mande el navegador.
 */
@WebSocketGateway({ cors: { origin: true, credentials: true }, transports: ['websocket', 'polling'] })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  private readonly log = new Logger(ChatGateway.name);
  /** conversación → usuario → sockets abiertos de ese usuario en la conversación. */
  private readonly presence = new Map<string, Map<string, { user: SocketUser; sockets: Set<string> }>>();
  private sweeper: NodeJS.Timeout | null = null;

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly realtime: RealtimeService,
    private readonly typing: TypingRegistry,
    private readonly users: UserClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** En producción solo vale el X-User-Id que pone proxy-meta; en desarrollo se acepta el que mande el App. */
  private get trustClientIdentity(): boolean {
    return this.config.app_env !== 'production';
  }

  afterInit(server: Server): void {
    this.realtime.attach(server);
    this.sweeper = setInterval(() => this.sweepTyping(), 1000);
    this.sweeper.unref();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  async handleConnection(socket: Socket): Promise<void> {
    const state: SocketState = { user: null, area_id: null, conversation_id: null };
    socket.data = state;
    const userId =
      parseUserId(socket.handshake.headers['x-user-id']) ??
      (this.trustClientIdentity ? parseUserId(socket.handshake.auth?.user_id) ?? parseUserId(socket.handshake.query?.user_id) : null);
    if (userId !== null) {
      const user = await this.users.findById(userId);
      state.user = { id: userId, name: user?.full_name ?? null };
    }
  }

  handleDisconnect(socket: Socket): void {
    const state = socket.data as SocketState;
    if (state?.conversation_id) this.leavePresence(socket, state.conversation_id);
    if (state?.user && !this.hasOtherSockets(socket, state.user)) {
      for (const conversationId of this.typing.forget(state.user.id)) {
        this.emitTyping(socket, conversationId, null, state.user, false);
      }
    }
  }

  @SubscribeMessage(CLIENT_EVENTS.AREA_JOIN)
  joinArea(@ConnectedSocket() socket: Socket, @MessageBody() body: any): void {
    const state = socket.data as SocketState;
    this.adoptUser(state, body?.user);
    const areaId = id(body?.area_id ?? body?.areaId);
    if (!areaId) return;
    if (state.area_id && state.area_id !== areaId) socket.leave(areaRoom(state.area_id));
    socket.join(areaRoom(areaId));
    state.area_id = areaId;
  }

  @SubscribeMessage(CLIENT_EVENTS.AREA_LEAVE)
  leaveArea(@ConnectedSocket() socket: Socket, @MessageBody() body: any): void {
    const state = socket.data as SocketState;
    const areaId = id(body?.area_id ?? body?.areaId) ?? state.area_id;
    if (!areaId) return;
    socket.leave(areaRoom(areaId));
    if (state.area_id === areaId) state.area_id = null;
  }

  @SubscribeMessage(CLIENT_EVENTS.CONVERSATION_JOIN)
  joinConversation(@ConnectedSocket() socket: Socket, @MessageBody() body: any): void {
    const state = socket.data as SocketState;
    this.adoptUser(state, body?.user);
    const conversationId = id(body?.conversation_id ?? body?.id);
    if (!conversationId) return;
    if (state.conversation_id && state.conversation_id !== conversationId) {
      this.leavePresence(socket, state.conversation_id);
    }
    socket.join(conversationRoom(conversationId));
    state.conversation_id = conversationId;
    if (state.user) {
      let users = this.presence.get(conversationId);
      if (!users) {
        users = new Map();
        this.presence.set(conversationId, users);
      }
      const key = String(state.user.id);
      const entry = users.get(key) ?? { user: state.user, sockets: new Set<string>() };
      entry.sockets.add(socket.id);
      users.set(key, entry);
      socket.to(conversationRoom(conversationId)).emit(SERVER_EVENTS.CONVERSATION_PRESENCE, {
        conversation_id: conversationId,
        action: 'joined',
        user: state.user,
        participants: this.participants(conversationId),
      });
    }
    socket.emit(SERVER_EVENTS.CONVERSATION_PRESENCE, {
      conversation_id: conversationId,
      action: 'snapshot',
      participants: this.participants(conversationId),
      typing_users: this.typing.list(conversationId),
    });
  }

  @SubscribeMessage(CLIENT_EVENTS.CONVERSATION_LEAVE)
  leaveConversation(@ConnectedSocket() socket: Socket, @MessageBody() body: any): void {
    const state = socket.data as SocketState;
    const conversationId = id(body?.conversation_id ?? body?.id) ?? state.conversation_id;
    if (!conversationId) return;
    this.leavePresence(socket, conversationId);
    if (state.conversation_id === conversationId) state.conversation_id = null;
  }

  @SubscribeMessage(CLIENT_EVENTS.CONVERSATION_TYPING)
  onTyping(@ConnectedSocket() socket: Socket, @MessageBody() body: any): void {
    const state = socket.data as SocketState;
    this.adoptUser(state, body?.user);
    const conversationId = id(body?.conversation_id ?? body?.id);
    if (!conversationId || !state.user) return;
    const typing = Boolean(body?.is_typing ?? body?.isTyping);
    const areaId = id(body?.area_id ?? body?.areaId ?? body?.area) ?? state.area_id;
    this.typing.set(conversationId, state.user, typing);
    this.emitTyping(socket, conversationId, areaId, state.user, typing);
  }

  /** Sin proxy (desarrollo) el App puede mandar `{ user: { id, name } }`; con proxy manda el handshake. */
  private adoptUser(state: SocketState, user: any): void {
    if (state.user || !user || !this.trustClientIdentity) return;
    const userId = parseUserId(user?.id);
    if (userId !== null) state.user = { id: userId, name: id(user?.name) };
  }

  private emitTyping(socket: Socket | null, conversationId: string, areaId: string | null, user: TypingUser, typing: boolean): void {
    const payload = {
      conversation_id: conversationId,
      area_id: areaId,
      user,
      is_typing: typing,
      typing_users: this.typing.list(conversationId),
    };
    const room = conversationRoom(conversationId);
    if (socket) socket.to(room).emit(SERVER_EVENTS.CONVERSATION_TYPING, payload);
    else this.server.to(room).emit(SERVER_EVENTS.CONVERSATION_TYPING, payload);
    if (areaId) {
      if (socket) socket.to(areaRoom(areaId)).emit(SERVER_EVENTS.AREA_TYPING, payload);
      else this.server.to(areaRoom(areaId)).emit(SERVER_EVENTS.AREA_TYPING, payload);
    }
  }

  private sweepTyping(): void {
    if (!this.server) return;
    for (const expired of this.typing.sweep()) {
      this.emitTyping(null, expired.conversation_id, null, expired.user, false);
    }
  }

  private leavePresence(socket: Socket, conversationId: string): void {
    socket.leave(conversationRoom(conversationId));
    const state = socket.data as SocketState;
    const users = this.presence.get(conversationId);
    if (!users || !state?.user) return;
    const key = String(state.user.id);
    const entry = users.get(key);
    if (!entry) return;
    entry.sockets.delete(socket.id);
    if (entry.sockets.size > 0) return;
    users.delete(key);
    if (users.size === 0) this.presence.delete(conversationId);
    if (this.typing.set(conversationId, state.user, false)) {
      this.emitTyping(socket, conversationId, state.area_id, state.user, false);
    }
    socket.to(conversationRoom(conversationId)).emit(SERVER_EVENTS.CONVERSATION_PRESENCE, {
      conversation_id: conversationId,
      action: 'left',
      user: state.user,
      participants: this.participants(conversationId),
    });
  }

  private hasOtherSockets(socket: Socket, user: SocketUser): boolean {
    for (const [, other] of this.server.sockets.sockets) {
      if (other.id !== socket.id && String((other.data as SocketState)?.user?.id) === String(user.id)) return true;
    }
    return false;
  }

  private participants(conversationId: string): SocketUser[] {
    return [...(this.presence.get(conversationId)?.values() ?? [])].map((entry) => entry.user);
  }
}
