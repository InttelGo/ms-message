import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import { serialize } from '../common/serialize';
import { conversationRoom } from './events';

/** Emisor de eventos para los servicios. Todo sale serializado (ids como texto, snake_case). */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger(RealtimeService.name);
  private server: Server | null = null;

  attach(server: Server): void {
    this.server = server;
  }

  /** A todos los conectados (el App filtra por área y lleva los contadores de no leídos). */
  broadcast(event: string, payload: unknown): void {
    this.emit(() => this.server!.emit(event, serialize(payload)));
  }

  toConversation(conversationId: string, event: string, payload: unknown): void {
    this.emit(() => this.server!.to(conversationRoom(conversationId)).emit(event, serialize(payload)));
  }

  private emit(send: () => void): void {
    if (!this.server) return;
    try {
      send();
    } catch (error) {
      this.log.warn(`No se pudo emitir el evento: ${error.message}`);
    }
  }
}
