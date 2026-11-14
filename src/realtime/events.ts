/** Eventos que el servidor emite por Socket.IO. */
export const SERVER_EVENTS = {
  CONVERSATION_CREATED: 'conversation:created',
  CONVERSATION_UPDATED: 'conversation:updated',
  CONVERSATION_REDIRECTED: 'conversation:redirected',
  MESSAGE_CREATED: 'message:created',
  MESSAGE_READ: 'message:read',
  MESSAGE_STATUS: 'message:status',
  CONVERSATION_TYPING: 'conversation:typing',
  AREA_TYPING: 'area:typing',
  CONVERSATION_PRESENCE: 'conversation:presence',
  CAMPAIGN_UPDATED: 'campaign:updated',
} as const;

/** Eventos que el App envía. */
export const CLIENT_EVENTS = {
  AREA_JOIN: 'area:join',
  AREA_LEAVE: 'area:leave',
  CONVERSATION_JOIN: 'conversation:join',
  CONVERSATION_LEAVE: 'conversation:leave',
  CONVERSATION_TYPING: 'conversation:typing',
} as const;

export const areaRoom = (areaId: string): string => `area:${areaId}`;
export const conversationRoom = (conversationId: string): string => `conversation:${conversationId}`;
