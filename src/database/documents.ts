import type { ObjectId } from 'mongodb';
import type { CampaignStatus, MessageType, RecipientStatus } from './schemas';

export interface Audit {
  create_at: Date;
  create_by: number | null;
  update_at: Date | null;
  update_by: number | null;
  delete_at: Date | null;
}

export interface AreaDoc extends Audit {
  _id: ObjectId;
  name: string;
  key: string;
}

export interface MessageAction {
  type: string;
  id: string;
  title: string;
  target_message_key?: string | null;
  /** Solo en botones de tipo `url` (link que abre el cliente). */
  url?: string;
}

export interface AutoMessageDoc extends Audit {
  _id: ObjectId;
  key: string;
  title: string;
  icon: string | null;
  content: string;
  actions?: MessageAction[] | null;
}

/** Respuesta rápida de un asesor: `key` es el atajo que escribe en el chat (único por usuario). */
export interface QuickResponseDoc extends Audit {
  _id: ObjectId;
  user_id: number;
  key: string;
  content: string;
  active: boolean;
}

export interface Sender {
  id: string | number;
  name: string | null;
  is_client: boolean;
}

export interface AreaRef {
  id: ObjectId;
  name: string;
  key: string;
}

export interface MessageDoc {
  message_id: string;
  content: string | null;
  type: MessageType;
  is_read?: boolean | null;
  status?: 'sent' | 'delivered' | 'read' | 'failed' | null;
  timestamp: number;
  sender: Sender | null;
  redirection?: { area: AreaRef | null } | null;
  document_url?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  location?: { latitude?: number; longitude?: number; name?: string | null; address?: string | null } | null;
  bot_key?: string | null;
  action_id?: string | null;
  actions?: MessageAction[] | null;
  campaign_id?: ObjectId | null;
  reply_to?: string | null;
  error?: string | null;
  update_at?: Date | null;
  /** Plantilla tal como le llegó al cliente (encabezado, cuerpo, pie y botones con las variables ya puestas). */
  template?: SentTemplate | null;
}

export interface SentTemplate {
  id: string | null;
  name: string;
  language: string | null;
  preview: {
    header: { type: string; text?: string; image_url?: string | null; source?: string | null };
    body: string;
    footer: string | null;
    buttons: { type: string; text: string; url: string | null; phone_number: string | null }[];
  };
}

export interface ConversationDoc {
  _id: ObjectId;
  phone: string;
  service_id: number | null;
  service_ids: number[];
  name: string;
  product_id: ObjectId | null;
  area_id: ObjectId;
  pinned: boolean;
  bot_state: Record<string, unknown> | null;
  unread_count: number;
  last_message: MessageDoc | null;
  last_message_at: Date | null;
  messages: MessageDoc[];
  create_at: Date;
  update_at: Date | null;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport?: { x: number; y: number; zoom: number } | null;
}

export interface FlowNode {
  id: string;
  type?: string | null;
  position: { x: number; y: number };
  data: Record<string, any>;
  [key: string]: any;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string | null;
  label?: string | null;
  data?: Record<string, any>;
  [key: string]: any;
}

export interface FlowDoc extends Audit {
  _id: ObjectId;
  key: string;
  name: string;
  description: string | null;
  active: boolean;
  entry_message_key: string;
  regex_key: string;
  /** Productos donde corre; vacío (o sin el campo): todos. */
  product_ids?: ObjectId[] | null;
  graph: FlowGraph;
}

export type FlowUserStatus = 'active' | 'waiting_agent' | 'closed';

export interface FlowUserStateDoc {
  _id: string;
  user_id: string;
  product_id?: ObjectId | null;
  flow_key: string | null;
  current_message_key: string;
  /** Cuadro exacto: el mismo mensaje puede estar en varias ramas. */
  current_node_id?: string | null;
  variables: Record<string, unknown>;
  status: FlowUserStatus;
  conversation_id: ObjectId | null;
  last_interaction_at: Date;
  create_at: Date | null;
  update_at: Date | null;
}

export interface MapNodeStatusDoc extends Audit {
  _id: ObjectId;
  description: string;
  color: string | null;
}

/** Archivo guardado en disco por ms-message. */
export interface StoredFile {
  /** Ruta relativa dentro de CAMPAIGN_MEDIA_DIRECTORY. */
  file: string;
  name: string | null;
  mime_type: string;
  size: number;
  uploaded_at: Date;
}

/** Imagen ya subida a Meta (los media_id duran 30 días) para un número que envía. */
export interface UploadedMedia {
  phone_number_id: string;
  media_id: string;
  /** Archivo que se subió: si cambia la imagen, se vuelve a subir. */
  file: string;
  uploaded_at: Date;
}

export interface CampaignDoc extends Audit {
  _id: ObjectId;
  name: string;
  description: string | null;
  status: CampaignStatus;
  program_at: Date | null;
  header_media_url: string | null;
  header_image?: StoredFile | null;
  header_media?: UploadedMedia[] | null;
  daily_shipping_rate: number | null;
  template_id: ObjectId;
  product_id?: ObjectId | null;
  category_ids: ObjectId[];
  total_recipients: number;
  total_sent: number;
  total_received: number;
  total_read: number;
  total_failed: number;
  total_replied?: number;
  init_at: Date | null;
  end_at: Date | null;
}

export interface TemplateButton {
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | string;
  text: string;
  url?: string | null;
  phone_number?: string | null;
}

export interface CampaignTemplateDoc extends Audit {
  _id: ObjectId;
  meta_template_id: string | null;
  name: string;
  language: string;
  category: string;
  status: string;
  rejection_reason: string | null;
  header_type: string;
  header_text: string | null;
  header_image?: StoredFile | null;
  body_text: string;
  footer_text: string | null;
  buttons: TemplateButton[];
  variable_ids: ObjectId[];
}

export interface CampaignVariableDoc extends Audit {
  _id: ObjectId;
  component: 'header' | 'body' | 'button';
  name: string;
  position: number;
  /** build: última factura del servicio (ms-build); transaction: su última transacción (ms-pse). */
  origin_type: 'static' | 'service' | 'client' | 'recipient' | 'request' | 'build' | 'transaction';
  origin_field: string | null;
  default_value: string | null;
  description: string | null;
}

export interface CampaignCategoryDoc extends Audit {
  _id: ObjectId;
  name: string;
  description: string | null;
  service_ids: number[];
  /** Clientes de ms-client: se usan los teléfonos de todos sus servicios. Falta en las categorías viejas. */
  client_ids?: number[];
  phones: string[];
  filters: unknown[];
}

export interface CampaignRecipientDoc {
  _id: ObjectId;
  campaign_id: ObjectId;
  phone: string;
  service_id: number | null;
  name: string | null;
  data: Record<string, unknown> | null;
  parameters: unknown[] | null;
  status: RecipientStatus;
  message_id: string | null;
  error: string | null;
  error_code?: number | null;
  error_reason?: string | null;
  sent_at: Date | null;
  delivered_at: Date | null;
  read_at: Date | null;
  replied_at?: Date | null;
  reply?: string | null;
  reply_message_id?: string | null;
  failed_at: Date | null;
  create_at: Date;
  update_at: Date | null;
}

export interface CampaignStatusBufferDoc {
  _id?: ObjectId;
  message_id: string;
  status: string;
  error: { code: number | null; title: string | null; details: string | null } | null;
  timestamp: Date | null;
  create_at: Date;
}

/** Número de WhatsApp de la empresa (ventas, soporte…) conectado a la Cloud API. */
export interface ProductDoc extends Audit {
  _id: ObjectId;
  key: string;
  name: string;
  description: string | null;
  position: number | null;
  phone_number_id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  quality_rating: string | null;
  meta_status: string | null;
  name_status: string | null;
  code_verification_status: string | null;
  registered: boolean | null;
  registered_at: Date | null;
  webhook_subscribed: boolean | null;
  subscribed_at: Date | null;
  synced_at: Date | null;
  last_error: string | null;
  bot_enabled: boolean;
  flow_key: string | null;
  area_id: ObjectId | null;
  is_default: boolean;
  active: boolean;
}
