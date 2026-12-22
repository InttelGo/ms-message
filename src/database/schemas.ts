import type { CreateIndexesOptions, IndexSpecification } from 'mongodb';

export interface CollectionSchema {
  collection: string;
  validator: Record<string, unknown>;
  indexes: { keys: IndexSpecification; options: CreateIndexesOptions }[];
  /** Índices viejos que se eliminan al arrancar (si existen). */
  drop_indexes?: string[];
}

export const COLLECTIONS = {
  areas: 'areas',
  auto_messages: 'auto_messages',
  conversations: 'conversation',
  flows: 'conversation_flows',
  flow_user_states: 'flow_user_states',
  map_node_statuses: 'map_node_statuses',
  campaigns: 'campaigns',
  campaign_templates: 'campaign_templates',
  campaign_variables: 'campaign_variables',
  campaign_categories: 'campaign_categories',
  campaign_recipients: 'campaign_recipients',
  campaign_status_buffer: 'campaign_status_buffer',
  quick_responses: 'quick_responses',
  products: 'products',
  whatsapp_forms: 'whatsapp_forms',
  whatsapp_form_responses: 'whatsapp_form_responses',
  template_auto_sends: 'template_auto_sends',
} as const;

const DATE_OR_NULL = { bsonType: ['date', 'null'] };
const USER_ID = { bsonType: ['int', 'long', 'null'] };

/** Auditoría común: create_at / create_by / update_at / update_by / delete_at. */
const AUDIT = {
  create_at: { bsonType: 'date' },
  create_by: USER_ID,
  update_at: DATE_OR_NULL,
  update_by: USER_ID,
  delete_at: DATE_OR_NULL,
};

export const MESSAGE_TYPES = [
  'text',
  'image',
  'document',
  'video',
  'audio',
  'sticker',
  'location',
  'redirection',
  'template',
] as const;

export type MessageType = (typeof MESSAGE_TYPES)[number];

export const areaSchema: CollectionSchema = {
  collection: COLLECTIONS.areas,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'key', 'create_at'],
      properties: {
        name: { bsonType: 'string', minLength: 2 },
        key: { bsonType: 'string', minLength: 1 },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { key: 1 }, options: { unique: true, name: 'uniq_area_key' } }],
};

export const autoMessageSchema: CollectionSchema = {
  collection: COLLECTIONS.auto_messages,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'title', 'content', 'create_at'],
      properties: {
        key: { bsonType: 'string', minLength: 1 },
        title: { bsonType: 'string', minLength: 1 },
        icon: { bsonType: ['string', 'null'] },
        content: { bsonType: 'string', minLength: 1 },
        actions: {
          bsonType: ['array', 'null'],
          description: 'Botones sincronizados desde el grafo del flujo (máximo 3)',
          items: {
            bsonType: 'object',
            required: ['id', 'title'],
            properties: {
              type: { bsonType: 'string' },
              id: { bsonType: 'string' },
              title: { bsonType: 'string' },
              target_message_key: { bsonType: ['string', 'null'] },
            },
          },
        },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { key: 1 }, options: { unique: true, name: 'uniq_auto_message_key' } }],
};

export const conversationSchema: CollectionSchema = {
  collection: COLLECTIONS.conversations,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['phone', 'name', 'messages', 'area_id', 'create_at'],
      properties: {
        phone: { bsonType: 'string', minLength: 1, description: 'wa_id del cliente (con indicativo)' },
        service_id: { bsonType: ['int', 'long', 'null'], description: 'Servicio de ms-service con ese teléfono' },
        service_ids: {
          bsonType: ['array', 'null'],
          items: { bsonType: ['int', 'long'] },
          description: 'Todos los servicios de ms-service que tienen ese teléfono',
        },
        name: { bsonType: 'string' },
        product_id: { bsonType: ['objectId', 'null'], description: 'Producto (número de WhatsApp) por el que escribe el cliente' },
        area_id: { bsonType: 'objectId' },
        pinned: { bsonType: ['bool', 'null'] },
        bot_state: { bsonType: ['object', 'null'], description: 'Estado del semi-agente de respuestas automáticas' },
        unread_count: { bsonType: ['int', 'long', 'null'] },
        last_message: { bsonType: ['object', 'null'] },
        last_message_at: DATE_OR_NULL,
        create_at: { bsonType: 'date' },
        update_at: DATE_OR_NULL,
        messages: {
          bsonType: 'array',
          items: {
            bsonType: 'object',
            required: ['message_id', 'type', 'timestamp'],
            properties: {
              message_id: { bsonType: 'string' },
              content: { bsonType: ['string', 'null'] },
              type: { bsonType: 'string', enum: [...MESSAGE_TYPES] },
              is_read: { bsonType: ['bool', 'null'], description: 'Opcional: la redirección no se marca como leída' },
              status: {
                bsonType: ['string', 'null'],
                enum: ['sent', 'delivered', 'read', 'failed', null],
                description: 'Estado de entrega en WhatsApp de los mensajes que salen',
              },
              timestamp: { bsonType: ['long', 'int', 'double'], description: 'Epoch en milisegundos' },
              sender: {
                bsonType: ['object', 'null'],
                properties: {
                  id: { bsonType: ['string', 'int', 'long'] },
                  name: { bsonType: ['string', 'null'] },
                  is_client: { bsonType: 'bool' },
                },
              },
              redirection: {
                bsonType: ['object', 'null'],
                properties: {
                  area: { bsonType: ['object', 'null'], description: 'Área destino del redireccionamiento' },
                },
              },
              document_url: { bsonType: ['string', 'null'], description: 'Id del archivo en Meta' },
              file_name: { bsonType: ['string', 'null'] },
              mime_type: { bsonType: ['string', 'null'] },
              location: { bsonType: ['object', 'null'] },
              bot_key: { bsonType: ['string', 'null'], description: 'Llave del semi-agente que generó el mensaje' },
              action_id: { bsonType: ['string', 'null'], description: 'Botón/lista interactiva elegida por el cliente' },
              payload: { bsonType: ['object', 'null'], description: 'Payload enviado a la Cloud API (sin to): para reintentar' },
              retried_by: { bsonType: ['string', 'null'], description: 'Id del reenvío de este mensaje fallido' },
              retry_of: { bsonType: ['string', 'null'], description: 'Id del mensaje fallido que este reenvía' },
              actions: { bsonType: ['array', 'null'] },
              campaign_id: { bsonType: ['objectId', 'null'] },
              reply_to: { bsonType: ['string', 'null'], description: 'wamid del mensaje citado' },
              error: { bsonType: ['string', 'null'] },
              update_at: DATE_OR_NULL,
            },
          },
        },
      },
    },
  },
  indexes: [
    // Una conversación por cliente y producto: el mismo cliente puede escribir a ventas y a soporte.
    { keys: { phone: 1, product_id: 1 }, options: { unique: true, name: 'uniq_conversation_phone_product' } },
    { keys: { product_id: 1, area_id: 1, pinned: -1, last_message_at: -1 }, options: { name: 'idx_conversation_product_area_order' } },
    { keys: { service_id: 1 }, options: { name: 'idx_conversation_service_id' } },
    { keys: { area_id: 1, pinned: -1, last_message_at: -1 }, options: { name: 'idx_conversation_area_order' } },
    { keys: { area_id: 1, unread_count: 1 }, options: { name: 'idx_conversation_area_unread' } },
    { keys: { 'messages.message_id': 1 }, options: { sparse: true, name: 'idx_conversation_message_id' } },
  ],
  drop_indexes: ['uniq_conversation_phone'],
};

export const flowSchema: CollectionSchema = {
  collection: COLLECTIONS.flows,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'name', 'entry_message_key', 'regex_key', 'graph', 'active', 'create_at'],
      properties: {
        key: { bsonType: 'string', minLength: 1 },
        name: { bsonType: 'string', minLength: 1 },
        description: { bsonType: ['string', 'null'] },
        active: { bsonType: 'bool' },
        entry_message_key: { bsonType: 'string', minLength: 1 },
        regex_key: {
          bsonType: 'string',
          minLength: 1,
          description: 'Expresión regular que inicia el flujo (ej. hola|buenos días)',
        },
        product_ids: { bsonType: ['array', 'null'], items: { bsonType: 'objectId' }, description: 'Productos donde corre el flujo; vacío: todos' },
        graph: {
          bsonType: 'object',
          required: ['nodes', 'edges'],
          properties: {
            nodes: {
              bsonType: 'array',
              items: {
                bsonType: 'object',
                required: ['id', 'position', 'data'],
                properties: {
                  id: { bsonType: 'string', minLength: 1 },
                  type: { bsonType: ['string', 'null'] },
                  position: { bsonType: 'object' },
                  data: { bsonType: 'object' },
                },
              },
            },
            edges: {
              bsonType: 'array',
              items: {
                bsonType: 'object',
                required: ['id', 'source', 'target'],
                properties: {
                  id: { bsonType: 'string', minLength: 1 },
                  source: { bsonType: 'string', minLength: 1 },
                  target: { bsonType: 'string', minLength: 1 },
                },
              },
            },
            viewport: { bsonType: ['object', 'null'] },
          },
        },
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { key: 1 }, options: { unique: true, name: 'uniq_conversation_flow_key' } },
    { keys: { active: 1 }, options: { name: 'idx_conversation_flow_active' } },
  ],
};

export const FLOW_USER_STATUSES = ['active', 'waiting_agent', 'closed'] as const;

export const flowUserStateSchema: CollectionSchema = {
  collection: COLLECTIONS.flow_user_states,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['user_id', 'current_message_key', 'variables', 'status', 'last_interaction_at'],
      properties: {
        _id: { bsonType: 'string', description: 'wa_id:product_id' },
        user_id: { bsonType: 'string', minLength: 1, description: 'wa_id del cliente' },
        product_id: { bsonType: ['objectId', 'null'] },
        flow_key: { bsonType: ['string', 'null'] },
        current_message_key: { bsonType: 'string', minLength: 1 },
        current_node_id: { bsonType: ['string', 'null'], description: 'Cuadro del grafo en que va el cliente' },
        variables: { bsonType: 'object' },
        status: { bsonType: 'string', enum: [...FLOW_USER_STATUSES] },
        conversation_id: { bsonType: ['objectId', 'null'] },
        last_interaction_at: { bsonType: 'date' },
        create_at: DATE_OR_NULL,
        update_at: DATE_OR_NULL,
      },
    },
  },
  indexes: [
    { keys: { status: 1 }, options: { name: 'idx_flow_user_state_status' } },
    { keys: { flow_key: 1 }, options: { name: 'idx_flow_user_state_flow_key' } },
    { keys: { last_interaction_at: -1 }, options: { name: 'idx_flow_user_state_last_interaction' } },
  ],
};

export const mapNodeStatusSchema: CollectionSchema = {
  collection: COLLECTIONS.map_node_statuses,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['description', 'create_at'],
      properties: {
        description: { bsonType: 'string', minLength: 1 },
        color: { bsonType: ['string', 'null'] },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { description: 1 }, options: { name: 'idx_map_node_status_description' } }],
};

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled', 'failed'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/**
 * Estado de cada destinatario (uno solo, el más avanzado):
 * pending (sin enviar) → sent (Meta lo aceptó, sin confirmar entrega) → delivered (le llegó, no lo ha visto)
 * → read (lo vio, no respondió) → replied (respondió). failed: no le llegó (ver error_code). skipped: no se envió.
 */
export const RECIPIENT_STATUSES = ['pending', 'sent', 'delivered', 'read', 'replied', 'failed', 'skipped'] as const;

/** Archivo guardado por ms-message (imagen del encabezado). */
const STORED_FILE = {
  bsonType: ['object', 'null'],
  properties: {
    file: { bsonType: 'string' },
    name: { bsonType: ['string', 'null'] },
    mime_type: { bsonType: 'string' },
    size: { bsonType: ['int', 'long'] },
    uploaded_at: { bsonType: 'date' },
  },
};
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];

export const campaignSchema: CollectionSchema = {
  collection: COLLECTIONS.campaigns,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'status', 'template_id', 'category_ids', 'create_at'],
      properties: {
        name: { bsonType: 'string', minLength: 1 },
        description: { bsonType: ['string', 'null'] },
        status: { bsonType: 'string', enum: [...CAMPAIGN_STATUSES] },
        program_at: DATE_OR_NULL,
        header_media_url: { bsonType: ['string', 'null'], description: 'Link público (HTTPS) de la imagen; si falta se usa la imagen guardada' },
        header_image: { ...STORED_FILE, description: 'Imagen del encabezado de esta campaña (si falta, la de la plantilla)' },
        header_media: { bsonType: ['array', 'null'], description: 'Imagen ya subida a Meta por número: { phone_number_id, media_id, uploaded_at }' },
        daily_shipping_rate: { bsonType: ['int', 'long', 'null'], description: 'Máximo de envíos por día' },
        template_id: { bsonType: 'objectId' },
        product_id: { bsonType: ['objectId', 'null'], description: 'Número que envía la campaña (null: el producto principal)' },
        category_ids: { bsonType: 'array', items: { bsonType: 'objectId' } },
        total_recipients: { bsonType: ['int', 'long'] },
        total_sent: { bsonType: ['int', 'long'] },
        total_received: { bsonType: ['int', 'long'] },
        total_read: { bsonType: ['int', 'long'] },
        total_failed: { bsonType: ['int', 'long'] },
        total_replied: { bsonType: ['int', 'long'] },
        init_at: DATE_OR_NULL,
        end_at: DATE_OR_NULL,
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { status: 1, program_at: 1 }, options: { name: 'idx_campaign_status_program' } },
    { keys: { create_at: -1 }, options: { name: 'idx_campaign_create_at' } },
  ],
};

/** Lo que puede traer una plantilla sincronizada de Meta. */
export const TEMPLATE_HEADER_TYPES = ['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'] as const;
/** Encabezados que se crean y se envían desde aquí: sin encabezado, texto o imagen. */
export const SENDABLE_HEADER_TYPES = ['NONE', 'TEXT', 'IMAGE'] as const;
/**
 * Encabezados con los que se puede crear una plantilla: los de campañas más DOCUMENT, que solo se envía directo
 * (POST /templates/send con el archivo), p. ej. el contrato firmado de una venta.
 */
export const EDITABLE_HEADER_TYPES = ['NONE', 'TEXT', 'IMAGE', 'DOCUMENT'] as const;
export const TEMPLATE_CATEGORIES = ['MARKETING', 'UTILITY', 'AUTHENTICATION'] as const;

/** Momentos en que una plantilla se puede enviar sola. */
export const TEMPLATE_EVENTS = ['installation_finished'] as const;

export const campaignTemplateSchema: CollectionSchema = {
  collection: COLLECTIONS.campaign_templates,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'language', 'category', 'status', 'body_text', 'create_at'],
      properties: {
        meta_template_id: { bsonType: ['string', 'null'] },
        name: { bsonType: 'string', pattern: '^[a-z0-9_]+$' },
        language: { bsonType: 'string', minLength: 2 },
        category: { bsonType: 'string', enum: [...TEMPLATE_CATEGORIES] },
        status: { bsonType: 'string', description: 'Estado en Meta: APPROVED, PENDING, REJECTED, PAUSED, DISABLED o LOCAL' },
        rejection_reason: { bsonType: ['string', 'null'] },
        header_type: { bsonType: 'string', enum: [...TEMPLATE_HEADER_TYPES] },
        header_text: { bsonType: ['string', 'null'] },
        header_image: { ...STORED_FILE, description: 'Imagen del encabezado: ejemplo para Meta e imagen por defecto de las campañas' },
        body_text: { bsonType: 'string', minLength: 1 },
        footer_text: { bsonType: ['string', 'null'] },
        buttons: { bsonType: ['array', 'null'] },
        variable_ids: { bsonType: ['array', 'null'], items: { bsonType: 'objectId' } },
        auto_send: { bsonType: ['string', 'null'], enum: [...TEMPLATE_EVENTS, null] },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { name: 1, language: 1 }, options: { unique: true, name: 'uniq_campaign_template_name_language' } }],
};

export const VARIABLE_COMPONENTS = ['header', 'body', 'button'] as const;
/** `request`: el valor lo manda quien llama a POST /campaigns/templates/send (p. ej. el token de ms-verification). */
export const VARIABLE_ORIGINS = ['static', 'service', 'client', 'recipient', 'request', 'build', 'transaction', 'installation', 'ticket', 'work'] as const;

export const campaignVariableSchema: CollectionSchema = {
  collection: COLLECTIONS.campaign_variables,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['component', 'name', 'position', 'origin_type', 'create_at'],
      properties: {
        component: { bsonType: 'string', enum: [...VARIABLE_COMPONENTS] },
        name: { bsonType: 'string', minLength: 1 },
        position: { bsonType: ['int', 'long'], description: 'Número del parámetro: {{1}}, {{2}}… (en botones, índice del botón)' },
        origin_type: { bsonType: 'string', enum: [...VARIABLE_ORIGINS] },
        origin_field: { bsonType: ['string', 'null'], description: 'Campo del servicio/cliente, p. ej. client.full_name o code' },
        default_value: { bsonType: ['string', 'null'] },
        description: { bsonType: ['string', 'null'] },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { name: 1 }, options: { name: 'idx_campaign_variable_name' } }],
};

export const campaignCategorySchema: CollectionSchema = {
  collection: COLLECTIONS.campaign_categories,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'create_at'],
      properties: {
        name: { bsonType: 'string', minLength: 1 },
        description: { bsonType: ['string', 'null'] },
        service_ids: { bsonType: ['array', 'null'], items: { bsonType: ['int', 'long'] } },
        client_ids: { bsonType: ['array', 'null'], items: { bsonType: ['int', 'long'] }, description: 'Clientes: los teléfonos de todos sus servicios' },
        phones: { bsonType: ['array', 'null'], items: { bsonType: 'string' } },
        filters: { bsonType: ['array', 'null'], description: 'Filtros de búsqueda de ms-service' },
        ...AUDIT,
      },
    },
  },
  indexes: [{ keys: { name: 1 }, options: { name: 'idx_campaign_category_name' } }],
};

export const campaignRecipientSchema: CollectionSchema = {
  collection: COLLECTIONS.campaign_recipients,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['campaign_id', 'phone', 'status', 'create_at'],
      properties: {
        campaign_id: { bsonType: 'objectId' },
        phone: { bsonType: 'string' },
        service_id: { bsonType: ['int', 'long', 'null'] },
        name: { bsonType: ['string', 'null'] },
        data: { bsonType: ['object', 'null'], description: 'Datos del servicio/cliente para las variables' },
        parameters: { bsonType: ['array', 'null'] },
        status: { bsonType: 'string', enum: [...RECIPIENT_STATUSES] },
        message_id: { bsonType: ['string', 'null'] },
        error: { bsonType: ['string', 'null'] },
        error_code: { bsonType: ['int', 'long', 'null'], description: 'Código de error de Meta (131026, 131049…)' },
        error_reason: { bsonType: ['string', 'null'], description: 'Motivo legible de por qué no le llegó' },
        sent_at: DATE_OR_NULL,
        delivered_at: DATE_OR_NULL,
        read_at: DATE_OR_NULL,
        replied_at: DATE_OR_NULL,
        reply: { bsonType: ['string', 'null'], description: 'Primera respuesta del cliente' },
        reply_message_id: { bsonType: ['string', 'null'] },
        failed_at: DATE_OR_NULL,
        create_at: { bsonType: 'date' },
        update_at: DATE_OR_NULL,
      },
    },
  },
  indexes: [
    { keys: { campaign_id: 1, phone: 1 }, options: { unique: true, name: 'uniq_campaign_recipient_phone' } },
    { keys: { campaign_id: 1, status: 1 }, options: { name: 'idx_campaign_recipient_status' } },
    { keys: { message_id: 1 }, options: { sparse: true, name: 'idx_campaign_recipient_message_id' } },
    { keys: { campaign_id: 1, sent_at: 1 }, options: { name: 'idx_campaign_recipient_sent_at' } },
    { keys: { phone: 1, sent_at: -1 }, options: { name: 'idx_campaign_recipient_phone_sent_at' } },
  ],
};

/**
 * Estados de Meta que llegaron antes de guardar el wamid del destinatario (el webhook puede ganarle a la
 * escritura). Se reaplican al guardar el envío y se borran solos a la hora.
 */
export const campaignStatusBufferSchema: CollectionSchema = {
  collection: COLLECTIONS.campaign_status_buffer,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['message_id', 'status', 'create_at'],
      properties: {
        message_id: { bsonType: 'string' },
        status: { bsonType: 'string' },
        error: { bsonType: ['object', 'null'] },
        timestamp: DATE_OR_NULL,
        create_at: { bsonType: 'date' },
      },
    },
  },
  indexes: [
    { keys: { message_id: 1 }, options: { name: 'idx_campaign_status_buffer_message_id' } },
    { keys: { create_at: 1 }, options: { expireAfterSeconds: 3600, name: 'ttl_campaign_status_buffer' } },
  ],
};

export const quickResponseSchema: CollectionSchema = {
  collection: COLLECTIONS.quick_responses,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['user_id', 'key', 'content', 'active', 'create_at'],
      properties: {
        user_id: { bsonType: ['int', 'long'], description: 'Usuario (ms-user) dueño de la respuesta' },
        key: { bsonType: 'string', minLength: 1, description: 'Atajo, p. ej. /saludo' },
        content: { bsonType: 'string', minLength: 1 },
        active: { bsonType: 'bool' },
        ...AUDIT,
      },
    },
  },
  indexes: [
    {
      keys: { user_id: 1, key: 1 },
      // Solo entre las no eliminadas: se puede volver a crear un atajo que se borró.
      options: { unique: true, name: 'uniq_quick_response_user_key', partialFilterExpression: { delete_at: { $type: 'null' } } },
    },
    { keys: { user_id: 1, active: 1 }, options: { name: 'idx_quick_response_user_active' } },
  ],
};

export const productSchema: CollectionSchema = {
  collection: COLLECTIONS.products,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'name', 'phone_number_id', 'bot_enabled', 'is_default', 'active', 'create_at'],
      properties: {
        key: { bsonType: 'string', minLength: 1, description: 'Identificador corto: ventas, soporte…' },
        name: { bsonType: 'string', minLength: 1 },
        description: { bsonType: ['string', 'null'] },
        position: { bsonType: ['int', 'long', 'null'], description: 'Orden del tab en el chat' },
        phone_number_id: { bsonType: 'string', minLength: 1, description: 'Id del número en la Cloud API de Meta' },
        waba_id: { bsonType: ['string', 'null'], description: 'Cuenta de WhatsApp Business; null usa META_WABA_ID' },
        display_phone_number: { bsonType: ['string', 'null'] },
        verified_name: { bsonType: ['string', 'null'] },
        quality_rating: { bsonType: ['string', 'null'] },
        meta_status: { bsonType: ['string', 'null'], description: 'Estado del número en Meta (CONNECTED, PENDING…)' },
        name_status: { bsonType: ['string', 'null'] },
        code_verification_status: { bsonType: ['string', 'null'] },
        registered: { bsonType: ['bool', 'null'], description: 'Número registrado en la Cloud API (POST /register)' },
        registered_at: DATE_OR_NULL,
        webhook_subscribed: { bsonType: ['bool', 'null'], description: 'La app de Meta está suscrita a los webhooks de la WABA' },
        subscribed_at: DATE_OR_NULL,
        synced_at: DATE_OR_NULL,
        last_error: { bsonType: ['string', 'null'] },
        bot_enabled: { bsonType: 'bool' },
        flow_key: { bsonType: ['string', 'null'], description: 'Único flujo que arranca en este número; null: todos los activos' },
        area_id: { bsonType: ['objectId', 'null'], description: 'Área de las conversaciones nuevas; null: DEFAULT_AREA_KEY' },
        is_default: { bsonType: 'bool', description: 'Recibe lo que llegue de números no registrados y envía las campañas sin producto' },
        active: { bsonType: 'bool' },
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { key: 1 }, options: { unique: true, name: 'uniq_product_key', partialFilterExpression: { delete_at: { $type: 'null' } } } },
    {
      keys: { phone_number_id: 1 },
      options: { unique: true, name: 'uniq_product_phone_number_id', partialFilterExpression: { delete_at: { $type: 'null' } } },
    },
  ],
};

export const FORM_TARGET_TYPES = ['none', 'installation', 'ticket', 'work', 'service', 'client'] as const;
export const FORM_FIELD_TYPES = ['text', 'textarea', 'number', 'email', 'phone', 'date', 'dropdown', 'radio', 'checkbox'] as const;
export const FORM_BENEFIT_TYPES = ['none', 'promotion', 'discount', 'both'] as const;
/** Categorías de Flows en Meta. */
export const FLOW_CATEGORIES = ['SIGN_UP', 'SIGN_IN', 'APPOINTMENT_BOOKING', 'LEAD_GENERATION', 'CONTACT_US', 'CUSTOMER_SUPPORT', 'SURVEY', 'OTHER'] as const;
export const FORM_RESPONSE_STATUSES = ['SENT', 'ANSWERED', 'LINKED', 'UNLINKED', 'MISMATCH'] as const;

export const whatsappFormSchema: CollectionSchema = {
  collection: COLLECTIONS.whatsapp_forms,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'categories', 'target_type', 'require_document', 'title', 'submit_label', 'fields', 'status', 'create_at'],
      properties: {
        name: { bsonType: 'string', minLength: 1 },
        description: { bsonType: ['string', 'null'] },
        categories: { bsonType: 'array', items: { bsonType: 'string', enum: [...FLOW_CATEGORIES] } },
        target_type: { bsonType: 'string', enum: [...FORM_TARGET_TYPES] },
        require_document: { bsonType: 'bool' },
        title: { bsonType: 'string', minLength: 1 },
        intro_text: { bsonType: ['string', 'null'] },
        submit_label: { bsonType: 'string', minLength: 1 },
        benefit_type: { bsonType: 'string', enum: [...FORM_BENEFIT_TYPES] },
        benefit_text: { bsonType: ['string', 'null'] },
        closing_text: { bsonType: ['string', 'null'] },
        send_text: { bsonType: ['string', 'null'] },
        send_button: { bsonType: ['string', 'null'] },
        fields: { bsonType: 'array' },
        meta_flow_id: { bsonType: ['string', 'null'] },
        status: { bsonType: 'string' },
        validation_errors: { bsonType: ['array', 'null'] },
        preview_url: { bsonType: ['string', 'null'] },
        published_at: DATE_OR_NULL,
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { name: 1 }, options: { unique: true, name: 'uniq_whatsapp_form_name', partialFilterExpression: { delete_at: { $type: 'null' } } } },
    { keys: { meta_flow_id: 1 }, options: { name: 'idx_whatsapp_form_meta_flow' } },
  ],
};

export const whatsappFormResponseSchema: CollectionSchema = {
  collection: COLLECTIONS.whatsapp_form_responses,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['flow_token', 'phone', 'target_type', 'status', 'create_at'],
      properties: {
        form_id: { bsonType: ['objectId', 'null'] },
        flow_token: { bsonType: 'string', minLength: 1 },
        phone: { bsonType: 'string' },
        product_id: { bsonType: ['objectId', 'null'] },
        target_type: { bsonType: 'string', enum: [...FORM_TARGET_TYPES] },
        target_id: { bsonType: ['int', 'long', 'null'] },
        target_label: { bsonType: ['string', 'null'] },
        document: { bsonType: ['string', 'null'] },
        status: { bsonType: 'string', enum: [...FORM_RESPONSE_STATUSES] },
        match: { bsonType: ['string', 'null'] },
        note: { bsonType: ['string', 'null'] },
        answers: { bsonType: ['object', 'null'] },
        message_id: { bsonType: ['string', 'null'] },
        response_message_id: { bsonType: ['string', 'null'] },
        benefit_noted_at: DATE_OR_NULL,
        benefit_error: { bsonType: ['string', 'null'] },
        sent_at: DATE_OR_NULL,
        answered_at: DATE_OR_NULL,
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { flow_token: 1 }, options: { unique: true, name: 'uniq_whatsapp_form_response_token' } },
    { keys: { target_type: 1, target_id: 1 }, options: { name: 'idx_whatsapp_form_response_target' } },
    { keys: { document: 1 }, options: { name: 'idx_whatsapp_form_response_document' } },
    { keys: { form_id: 1, create_at: -1 }, options: { name: 'idx_whatsapp_form_response_form' } },
  ],
};

export const templateAutoSendSchema: CollectionSchema = {
  collection: COLLECTIONS.template_auto_sends,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['event', 'target_id', 'template_id', 'status', 'create_at'],
      properties: {
        event: { bsonType: 'string', enum: [...TEMPLATE_EVENTS] },
        target_id: { bsonType: ['int', 'long'] },
        template_id: { bsonType: 'objectId' },
        phone: { bsonType: ['string', 'null'] },
        name: { bsonType: ['string', 'null'] },
        status: { bsonType: 'string', enum: ['SENDING', 'SENT', 'FAILED'] },
        message_id: { bsonType: ['string', 'null'] },
        error: { bsonType: ['string', 'null'] },
        ...AUDIT,
      },
    },
  },
  indexes: [
    { keys: { event: 1, target_id: 1 }, options: { unique: true, name: 'uniq_template_auto_send' } },
    { keys: { template_id: 1, create_at: -1 }, options: { name: 'idx_template_auto_send_template' } },
  ],
};

export const ALL_SCHEMAS: CollectionSchema[] = [
  productSchema,
  areaSchema,
  autoMessageSchema,
  conversationSchema,
  flowSchema,
  flowUserStateSchema,
  mapNodeStatusSchema,
  campaignSchema,
  campaignTemplateSchema,
  campaignVariableSchema,
  campaignCategorySchema,
  campaignRecipientSchema,
  campaignStatusBufferSchema,
  quickResponseSchema,
  whatsappFormSchema,
  whatsappFormResponseSchema,
  templateAutoSendSchema,
];
