# ms-message

Microservicio del chat de WhatsApp de Inttelgo en **NestJS** y **MongoDB**. Se queda con lo que era del chat en `backend_pipelines`: conversaciones y mensajes, áreas, mensajes automáticos, flujos del bot y el estado de cada cliente en el flujo, estados del mapa de nodos, el webhook de Meta y el módulo nuevo de **campañas** (plantillas, variables, audiencias y envíos masivos).

La autenticación no vive aquí. `proxy-meta` valida la sesión y reenvía `X-User-Id` en las escrituras; también es el **puente del socket** entre el App y este servicio. ms-message no debe quedar expuesto a Internet: confía en el `X-User-Id` que pone el proxy.

Todo va en inglés y en snake_case: rutas, campos, colecciones y eventos.

Lo que no es de este dominio se consulta por HTTP:

| Dato | Servicio | Variable |
| --- | --- | --- |
| Clientes registrados, al revisar el Excel de un grupo | `ms-client` | `MS_CLIENT_URL` |
| Servicio del cliente por teléfono (`number`), datos del servicio y su cliente, audiencias de campañas | `ms-service` | `MS_SERVICE_URL` |
| Usuario (asesor que escribe, `create_by`, `update_by`, quién está escribiendo) | `ms-user` | `MS_USER_URL` |
| Tickets del servicio: consultar y crear desde el chat | `ms-ticket` | `MS_TICKET_URL` |
| Tareas del servicio: consultar y crear desde el chat | `ms-work` | `MS_WORK_URL` |
| WhatsApp Cloud API: enviar, multimedia, confirmación de lectura, plantillas | Meta (Graph API) | `META_*` |

## Qué entra

- **Conversaciones**: llegan por el webhook; la primera vez que escribe un teléfono (o se le envía una plantilla) se crea la conversación en el área por defecto y se busca en ms-service el servicio que tiene ese teléfono (`service_id`, y todos en `service_ids`). Al consultarla por id se traen los datos del servicio (código de cuenta, dirección, plan, cliente…).
- **Mensajes**: paginados desde el más reciente, búsqueda, envío (texto, imagen, documento, video, audio, sticker, ubicación, plantilla), subida y descarga de multimedia, marcar leído (uno o todos). La consulta de mensajes trae `typing_users`: los asesores que están escribiendo en ese momento.
- **Redirección**: pasa la conversación a otra área; el mensaje guarda solo el área destino y el contenido.
- **Procesos del cliente**: tickets (ms-ticket) y tareas (ms-work) del servicio de la conversación.
- **Áreas**, **mensajes automáticos**, **estados del mapa de nodos**: catálogos con baja lógica.
- **Flujos** (React Flow) y **estado del cliente en el flujo**; el **bot** responde fuera de horario, arranca el flujo cuyo `regex_key` coincide, avanza por botones y condiciones, y en `link_pago_generado` busca las facturas de ComboPay por cédula y envía cada una con un botón "Paga tu factura aquí" que abre `COMBOPAY_BASE_URL/NO_FACTURA`.
- **Campañas**: plantillas (crear y enviar a revisión de Meta, o sincronizar desde Meta), variables, categorías (audiencias), campañas con programación y tope diario, destinatarios con su estado (sin confirmar, no le llegó con el motivo, le llegó, lo vio, respondió).
- **Socket.IO**: mensajes en tiempo real, presencia y "escribiendo".

## Qué queda afuera

- Estadísticas del chat (`/chat/statistic`, `conversation_stats_daily`): siguen en el monolito; se pueden calcular sobre esta base más adelante.
- Respuestas rápidas, contacto y configuración de credenciales desde el App (las credenciales de Meta van en variables de entorno y el horario en `CHAT_SCHEDULE_FILE`).

## Reglas

**Teléfono y servicio.** La conversación se identifica por `phone` (el `wa_id`, con indicativo; único). Al crearla se busca en ms-service con el filtro `number` en sus formas `573001112233`, `+573001112233` y `3001112233`. Si hay varios servicios, `service_id` es el más reciente y `service_ids` los trae todos; el asesor puede cambiarlo con `PUT /conversations/{id}`. Si ms-service no responde, la conversación se crea sin servicio y se vuelve a buscar cada vez que se consulta por id. `POST /conversations/{id}/service/refresh` fuerza la búsqueda.

**Nombre.** El nombre del cliente en ms-service; si no hay servicio, el nombre del perfil de WhatsApp; si no, el teléfono.

**No leídos.** `unread_count` cuenta los mensajes del cliente sin leer y se recalcula en cada cambio. `GET /conversations?read=unread` y `/conversations/status` lo usan.

**Redirección.** `POST /conversations/{id}/redirection` con `area_id` y `content`. Cambia `area_id` y agrega un mensaje `type: "redirection"` con `content` y `redirection: { area: { id, name, key } }`. Las redirecciones no salen en la línea de mensajes (vienen en `redirections` del detalle) salvo con `include_redirections=true`.

**Escribiendo.** El App avisa por socket (`conversation:typing`). Cada aviso dura 5 s; `GET /conversations/{id}/messages` devuelve `typing_users: [{ id, name }]` con los nombres de ms-user.

**Estados de entrega.** Los `statuses` del webhook actualizan `status` del mensaje (`sent`, `delivered`, `read`, `failed`) y, si el mensaje es de una campaña, el destinatario y los totales (cada destinatario cuenta una sola vez por estado).

**Bot.** Corre aparte del webhook (el webhook responde de inmediato). Fuera de horario manda `ausencia` una vez. Los mensajes de un cliente se atienden en orden, de a uno. En horario arranca el primer flujo activo de ese producto cuyo `regex_key` coincide (primero los propios del producto, luego los de todos y al final `flujo_principal`); si un mensaje está en varias ramas, cada cliente sigue en la suya (`current_node_id`) y sigue los botones (`action_id`) o la condición del nodo (`identification_valid`, `valid_number`, `plan_number_1_10`; salidas `si` / `no`). Un automessage sin salidas termina el flujo y el cliente queda `waiting_agent`. Variables: link de pago `{{nombre}}`, `{{cedula}}`, `{{telefono}}`, `{{titulo_links}}`, `{{links}}` (también los nombres viejos `{{name}}`, `{{identification}}`, `{{phone}}`, `{{links_title}}`); cobertura `{{plan}}` y `{{direccion}}`; `solicitud_asesor` `{{problema}}`. Una nota de voz llega al bot como el texto `Audio recibido` y la atiende el flujo `audio_no_soportado` (regex `^audio recibido$`). Un flujo de una sola respuesta (un mensaje terminal sin salidas) responde sin cambiar el paso en que iba el cliente y no se repite si fue lo último que mandó el bot.

**Métricas de campañas.** Cada destinatario queda en un solo estado, el más avanzado: `pending` (sin enviar) → `sent` (Meta lo aceptó pero WhatsApp no confirma la entrega) → `delivered` (le llegó, no lo ha visto) → `read` (lo vio y no respondió) → `replied` (respondió). `failed` es "no le llegó", con `error_code` de Meta y `error_reason` legible (131026 sin WhatsApp, 131049 límite de marketing de Meta, 131050 dejó de recibir marketing…). Los eventos repetidos o desordenados no bajan el estado ni cuentan dos veces; si Meta avisa antes de que se guarde el wamid del envío, el evento espera en `campaign_status_buffer` (1 h) y se aplica al guardarlo. **Respuesta**: un mensaje del cliente que cita la plantilla (o reacciona a ella) o que llega desde el mismo número de la empresa dentro de `CAMPAIGN_REPLY_WINDOW_HOURS` (72) tras el envío; responder implica recibido y leído (los clientes con las confirmaciones de lectura apagadas nunca mandan `read`, así que "solo lo vio" puede quedarse corto para ellos).

**Audiencia.** Los envíos masivos solo van a los teléfonos de los servicios (por `service_ids` o `filters` de ms-service). Las categorías ya no aceptan teléfonos sueltos; los que tengan categorías viejas se ignoran.

**Encabezados.** Solo plantillas sin encabezado, con texto o con imagen (`NONE`, `TEXT`, `IMAGE`). La imagen (JPG o PNG ≤ 5 MB) se guarda en `CAMPAIGN_MEDIA_DIRECTORY`: la de la plantilla sirve de ejemplo al enviarla a revisión (subida reanudable con `META_APP_ID`) y de imagen por defecto; cada campaña puede tener la suya. Al enviar, WhatsApp acepta la imagen como `link` (URL pública **HTTPS** que Meta descarga) o como `id` de un archivo subido a `/{phone_number_id}/media`: como nuestras imágenes no están en una URL pública, ms-message la sube a Meta una vez por número y reutiliza el `media_id` (vence a los 30 días; se renueva a los 25). Si la campaña trae `header_media_url` (link https público) se envía ese link.

**Campañas.** `draft` → `start` arma los destinatarios (únicos por teléfono) y la deja `scheduled` (si `program_at` es futuro) o `running`. Cada `CAMPAIGN_TICK_MS` el worker envía hasta `CAMPAIGN_BATCH_SIZE` por campaña respetando `daily_shipping_rate` (día de Bogotá). Sin pendientes queda `completed`. `pause`, `resume` y `cancel` (los pendientes pasan a `skipped`). La plantilla enviada queda en la conversación del cliente; si nunca ha escrito a ese producto, se crea.

**Variables de plantilla.** Cada variable llena un `{{n}}` (`position`) del `header`, `body` o el parámetro de un botón URL (`position` = índice del botón). El valor sale de `origin_type`: `static` (`default_value`), `service` (campo del servicio: `code`, `address`, `account_number`, `neighborhood`, `plan.megas`…), `client` (`full_name`, `identification`) o `recipient` (`name`, `phone`), `build` (última factura no anulada del servicio, de ms-build: `id`, `electronic_number`, `date`, `month`, `created`, `value`, `total`, `status`, `method`) o `transaction` (última transacción PSE del servicio, de ms-pse: `reference`, `cus`, `status`, `value`, `service_value`, `bank`, `date`, `response_date`, `build_id`, `id`), `installation` (última instalación con la cédula del cliente: `full_name`, `id`, `status`, `date`, `time`, `technician`, `assistant`, `address`, `address_complement`, `files_date`, `created`), `ticket` o `work` (último ticket o tarea del servicio: `id`, `type`, `status`, `date`, `time`, `technician`, `assistant`, `end_date`, `created`). Factura y transacción solo se consultan si la plantilla las usa (`MS_BUILD_URL`, `MS_PSE_URL`; vacías las desactivan); dinero sale como `$50.000` y fechas como `DD/MM/AAAA`. En campañas se toman al iniciar la campaña. Sin valor se usa `default_value` y si no hay, `-`.

## Ejecutar

```bash
cp .env.example .env
npm install
npm run start:dev
```

O el entorno completo (MongoDB incluido, publica el `27041`):

```bash
docker compose up --build
```

Puerto `8041`. Salud: `GET /health`. Necesita MongoDB 6 o superior.

Con `APP_SEED=true` se crean, si no existen, las 21 áreas de la base actual con sus ids fijos (`665f…0001` general a `665f…0021` no-cobertura), los mensajes automáticos que usa el bot, los flujos `flujo_principal`, `compania_torneo` y `audio_no_soportado`, los procesos `proceso_traslado`, `proceso_traslado_externo`, `proceso_venta` y `proceso_soporte` (**desactivados**: se revisan, se les elige producto y se activan desde la App) (`src/database/flows.seed.ts`) y las respuestas rápidas de los asesores (`src/database/quick-responses.seed.ts`).

Pruebas (la de punta a punta usa un MongoDB real en `MONGO_TEST_URL`, por defecto `mongodb://localhost:27099`):

```bash
docker run -d --name ms-message-mongo-test -p 27099:27017 mongo:7
npm test
```

## Esquemas (MongoDB)

| Colección | Documento |
| --- | --- |
| `areas` | `name`, `key` (único), auditoría |
| `auto_messages` | `key` (único), `title`, `icon`, `content`, `actions` (botones sincronizados desde el flujo), auditoría |
| `products` | `key` (único), `name`, `description`, `position` (orden del tab), `phone_number_id` (único, id del número en Meta), `waba_id`, `display_phone_number`, `verified_name`, `quality_rating`, `meta_status`, `name_status`, `code_verification_status`, `registered`, `registered_at`, `webhook_subscribed`, `subscribed_at`, `synced_at`, `last_error`, `bot_enabled`, `flow_key`, `area_id`, `is_default`, `active`, auditoría |
| `conversation` | `phone` + `product_id` (únicos juntos: una conversación por cliente y producto), `service_id`, `service_ids`, `name`, `area_id`, `pinned`, `bot_state`, `unread_count`, `last_message`, `last_message_at`, `messages[]`, `create_at`, `update_at` |
| `conversation.messages[]` | `message_id`, `content`, `type` (`text`, `image`, `document`, `video`, `audio`, `sticker`, `location`, `redirection`, `template`), `is_read`, `status`, `timestamp` (epoch ms), `sender { id, name, is_client }`, `redirection { area }`, `document_url` (id del archivo en Meta), `file_name`, `mime_type`, `location`, `bot_key`, `action_id`, `actions`, `campaign_id`, `reply_to`, `error` |
| `conversation_flows` | `key` (único), `name`, `description`, `active`, `entry_message_key`, `regex_key`, `product_ids` (números donde corre; vacío: todos), `graph { nodes, edges, viewport }`, auditoría |
| `flow_user_states` | `_id` = `wa_id:product_id`, `user_id` (wa_id), `product_id`, `flow_key`, `current_message_key`, `current_node_id` (cuadro exacto del grafo), `variables`, `status` (`active`, `waiting_agent`, `closed`), `conversation_id`, `last_interaction_at` |
| `map_node_statuses` | `description`, `color`, auditoría |
| `campaigns` | `name`, `description`, `status`, `program_at`, `header_media_url`, `daily_shipping_rate`, `template_id`, `product_id` (número que envía; vacío: el principal), `category_ids`, `total_recipients`, `total_sent`, `total_received`, `total_read`, `total_failed`, `init_at`, `end_at`, auditoría |
| `campaign_templates` | `meta_template_id`, `name`, `language`, `category`, `status`, `rejection_reason`, `header_type`, `header_text`, `body_text`, `footer_text`, `buttons`, `variable_ids`, auditoría |
| `campaign_variables` | `component`, `name`, `position`, `origin_type`, `origin_field`, `default_value`, `description`, auditoría |
| `campaign_categories` | `name`, `description`, `service_ids`, `client_ids` (teléfonos de todos los servicios del cliente), `phones`, `filters` (filtros de ms-service), auditoría |
| `campaign_recipients` | `campaign_id`, `phone`, `service_id`, `name`, `data`, `parameters`, `status`, `message_id`, `error`, `sent_at`, `delivered_at`, `read_at`, `failed_at` |

Auditoría: `create_at`, `create_by`, `update_at`, `update_by`, `delete_at` (baja lógica). Los validadores `$jsonSchema` y los índices se aplican al arrancar (`src/database/schemas.ts`).

**Grafo del flujo.** Es el JSON de React Flow (`@xyflow/react`): las claves estructurales son las de la librería (`id`, `type`, `position`, `source`, `target`, `sourceHandle`, `targetHandle`…) y lo que va en `data` en snake_case: `message_key`, `ends_flow`, `expects_user_input`, `input_key`, `content_preview` (automessage); `action_id`, `title`, `label` (button); `condition_type` (condition). Al guardar se aceptan las claves antiguas en camelCase (`messageKey`, `actionId`, `conditionType`…) y se convierten.

**Botón sin flecha.** Abre, en horario de atención, el flujo activo de ese número cuyo `regex_key` coincide con el título del botón (botón "Soporte" → `proceso_soporte`). Si el botón tiene flecha, manda la flecha.

**Condiciones** (`data.condition_type`; salidas `si` / `no`, que pueden llevar a un mensaje o a otra condición):

| Tipo | Cumple si el cliente escribe | Variables que deja |
| --- | --- | --- |
| `cedula_valida` (`es_numero`) | una cédula de 6 a 12 dígitos (solo formato) | `identification` |
| `cedula_base_datos` | la cédula de un cliente registrado en ms-client | `cedula`, `nombre` (solo el primero), `identification` |
| `cedula_combopay` | una cédula con facturas en el archivo de ComboPay | las mismas |
| `valid_number` | solo números | — |
| `numero_rango` | un entero entre `data.min` y `data.max`, incluidos (obligatorios) | `numero`, `minimo`, `maximo` |
| `plan_number_1_10` | un plan del 1 al 10 | `plan`, `plan_number` |

Si ms-client no responde o no hay archivo de ComboPay no se toma la salida `no`: se le avisa al cliente y sigue en el mismo paso. Lo que escribe queda además en la variable `input_key` del mensaje.

## API

Prefijo: `/api/v1/message`. Salud: `GET /health` (fuera del prefijo). Por `proxy-meta` se entra con `/v1/mensajes/...` (p. ej. `/v1/mensajes/conversations` → `/api/v1/message/conversations`).

### Convenciones

**Cabeceras**

| Cabecera | Cuándo | Valor |
| --- | --- | --- |
| `X-User-Id` | toda escritura de catálogos, envíos, redirección, procesos y campañas | id del usuario de ms-user. La pone `proxy-meta` |
| `Content-Type` | `application/json`; `multipart/form-data` en `POST /conversations/{id}/media` | |

**Respuesta.** Todo sale en `{ "success": true, "data": ... }`. Un error sale en `{ "success": false, "error": { "code": "...", "message": "..." } }`:

| Estado | `code` | Cuándo |
| --- | --- | --- |
| `400` | `BAD_REQUEST` | falta `X-User-Id`, campo obligatorio, id inválido, columna de filtro no permitida |
| `404` | `NOT_FOUND` | registro que no existe (o dado de baja) |
| `409` | `CONFLICT` | key o nombre repetido, registro en uso, transición de campaña no permitida |
| `410` | `MEDIA_EXPIRED` | Meta ya borró el archivo |
| `502` | `BAD_GATEWAY` | ms-service, ms-user, ms-ticket, ms-work o Meta no responden |
| `503` | `META_NOT_CONFIGURED`, `META_AUTH_ERROR` | faltan credenciales de Meta o el token no sirve |

Los 4xx de ms-ticket y ms-work se devuelven con su estado y mensaje. La verificación del webhook y la descarga de multimedia salen sin sobre.

**Paginación (query).** `skip` (≥ 0, por defecto `0`), `limit` (1–1000, por defecto `100`; conversaciones y mensajes 1–200, por defecto `20`), `sort_by`, `sort_order` (`asc` | `desc`). La página responde `{ items, total, skip, limit, has_more }`.

**Búsqueda (body de `POST …/search`).** El mismo formato de ms-ticket, ms-service y ms-user: `{ "filters": [{ "column", "operator", "value", "logic", "filters" }] }`. Operadores: `equals`, `notEquals`, `contains`, `notContains`, `like`, `startsWith`, `endsWith`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `in`, `notIn`, `day`, `month`, `year`. Una fecha `2026-11-10` en `equals` compara el día completo (Bogotá). Columna fuera de la lista → `400 Columna no permitida`.

**Usuarios.** Los catálogos traen `create_user` y `update_user` (`{ id, username, first_name, first_last_name, full_name, color }`) desde ms-user; `null` si no responde.

### Objetos de respuesta

**Conversación (resumen)** — listados y socket

```json
{
  "id": "6730e1c2a4b5c6d7e8f90123",
  "phone": "573001112233",
  "name": "Ana Pérez",
  "service_id": 50,
  "service_ids": [50],
  "area_id": "6730e0aaa4b5c6d7e8f90001",
  "pinned": false,
  "bot_state": null,
  "unread_count": 2,
  "last_message": { "...": "Mensaje" },
  "last_message_at": "2026-11-13T15:10:00.000Z",
  "create_at": "2026-11-10T13:00:00.000Z",
  "update_at": "2026-11-13T15:10:00.000Z"
}
```

**Conversación (detalle)** — `GET /conversations/{id}`: el resumen más

```json
{
  "area": { "id": "6730e0aaa4b5c6d7e8f90001", "name": "General", "key": "general" },
  "service": {
    "id": 50, "code": "1C0050", "account_number": 50, "address": "Calle 1 # 2-3", "complement": "Casa",
    "mac": "AA:BB:CC:DD:EE:FF", "installation_at": "2024-01-10",
    "status_id": 1, "status": { "id": 1, "description": "Activo" },
    "type_id": 1, "type": { "id": 1, "description": "Internet" },
    "plan": { "id": 4, "megas": 300, "type": "Hogar" },
    "client_id": 15, "client": { "id": 15, "identification": "1001", "full_name": "Ana Pérez" },
    "board": { "id": 3, "port": 1, "ip": "10.0.0.1", "neighborhood": { "id": 2, "description": "Centro", "prefijo": "C" } },
    "phones": [{ "id": 1, "number": "3001112233" }]
  },
  "services": [{ "...": "todos los servicios de service_ids" }],
  "total_messages": 34,
  "redirections": [{ "...": "Mensaje type redirection" }],
  "last_client_message": { "...": "Mensaje" }
}
```

`service` es `null` si la conversación no tiene servicio o ms-service no responde.

**Mensaje**

```json
{
  "message_id": "wamid.HBgMNTczMDAxMTEyMjMzFQIAEhgg",
  "content": "Buenas, no tengo internet",
  "type": "text",
  "is_read": false,
  "status": null,
  "timestamp": 1794603000000,
  "sender": { "id": "573001112233", "name": "Anita", "is_client": true }
}
```

`sender.id`: el teléfono (cliente), el id de ms-user (asesor), `"bot"` o `"campaign"`. Multimedia: `document_url` (id en Meta, se descarga con `GET /conversations/{id}/media/{document_url}`), `file_name`, `mime_type`. Redirección: `"type": "redirection"`, `content` y `redirection: { "area": { id, name, key } }`.

**Página de mensajes**: `{ items, total, skip, limit, has_more, typing_users: [{ "id": 7, "name": "Laura Gómez" }] }`. `items` va en orden cronológico; `skip` cuenta desde el mensaje más reciente.

---

### Conversaciones — `ConversationsController`

Ruta base: `/api/v1/message/conversations`.

| Método | Ruta | Resumen |
| --- | --- | --- |
| `GET` | `/` | listar por área |
| `GET` | `/status` | conversaciones no leídas y leídas |
| `GET` | `/{id}` | detalle con el servicio |
| `PUT` | `/{id}` | cambiar nombre, fijar, asignar servicio |
| `POST` | `/{id}/service/refresh` | volver a buscar el servicio por teléfono |
| `POST` | `/{id}/redirection` | redirigir a otra área |
| `GET` | `/{id}/messages` | mensajes paginados y quién está escribiendo |
| `GET` | `/{id}/messages/search` | buscar en los mensajes |
| `POST` | `/{id}/messages` | enviar |
| `GET` | `/{id}/templates/{template_id}` | plantilla aprobada lista para enviar aquí, con las variables llenas con los datos del cliente |
| `PUT` | `/{id}/messages/read` | marcar todo como leído |
| `PUT` | `/{id}/messages/{message_id}` | marcar un mensaje como leído o no leído |
| `POST` | `/{id}/media` | subir un archivo a Meta (**multipart**) |
| `GET` | `/{id}/media/{media_id}` | descargar un archivo de Meta |
| `GET` / `POST` | `/{id}/tickets`, `/{id}/tickets/search` | tickets del servicio (ms-ticket) |
| `POST` | `/{id}/tickets` | crear ticket |
| `GET` / `POST` | `/{id}/works`, `/{id}/works/search` | tareas del servicio (ms-work) |
| `POST` | `/{id}/works` | crear tarea |

#### `GET /` — listar

| Dónde | Campo | Tipo | Regla |
| --- | --- | --- | --- |
| query | `area_id` | id | opcional |
| query | `read` | `unread` \| `read` | `unread`: con mensajes del cliente sin leer. Acepta `1` / `2` |
| query | `search` | texto | nombre, teléfono, id de servicio o id de conversación |
| query | `skip`, `limit` | | `limit` por defecto `20` |

Orden: fijadas primero y luego por el último mensaje. Respuesta: página de [conversaciones](#objetos-de-respuesta) más `matched_messages` (con `search`: hasta 50 mensajes que contienen el texto, `{ conversation_id, phone, name, area_id, pinned, message }`).

#### `GET /status`

Query `area_id`, `search`. Respuesta: `[{ "key": "unread", "label": "No leídos", "total": 3 }, { "key": "read", "label": "Leídos", "total": 40 }]`.

#### `PUT /{id}`

| Dónde | Campo | Tipo | Regla |
| --- | --- | --- | --- |
| body | `name` | texto ≤ 150 | |
| body | `pinned` | booleano | |
| body | `service_id` | id \| `null` | debe existir en ms-service; si no llega `name`, toma el nombre de su cliente |

Respuesta: detalle. Emite `conversation:updated`.

#### `POST /{id}/redirection`

`X-User-Id` obligatorio.

| Dónde | Campo | Tipo | Regla |
| --- | --- | --- | --- |
| body | `area_id` | id | **obligatorio**, área destino |
| body | `content` | texto ≤ 1000 | **obligatorio**, motivo |

Respuesta: `{ conversation, message }`. Emite `conversation:redirected`.

#### `GET /{id}/messages`

Query `skip`, `limit` (por defecto `20`), `include_redirections` (`false`). Respuesta: [página de mensajes](#objetos-de-respuesta) con `typing_users`.

#### `GET /{id}/messages/search`

Query `query` (**obligatorio**), `skip`, `limit`. Respuesta: página de mensajes (más recientes primero).

#### `POST /{id}/messages` — enviar

`X-User-Id` obligatorio. Fuera de la ventana de 24 h de WhatsApp solo se puede enviar una plantilla; Meta responde el error y sale en `400 META_ERROR`.

| Dónde | Campo | Tipo | Regla |
| --- | --- | --- | --- |
| body | `type` | `text` \| `image` \| `document` \| `video` \| `audio` \| `sticker` \| `location` \| `template` | por defecto `text` |
| body | `content` | texto ≤ 4096 | texto, o pie de foto/video/documento. **Obligatorio** en `text` |
| body | `media_id` | texto | **obligatorio** en multimedia: el de `POST /{id}/media` |
| body | `file_name` | texto | nombre del documento |
| body | `location` | `{ latitude, longitude, name?, address? }` | en `location` |
| body | `template_id` + `parameters` | id + lista de texto | plantilla aprobada de campañas y sus `{{n}}` del cuerpo |
| body | `header_parameters` | lista de texto | `{{n}}` del encabezado de texto |
| body | `button_parameters` | `{ "<índice>": texto }` | `{{1}}` de cada botón URL dinámico |
| body | `template` | `{ name, language, components? }` | plantilla armada a mano |
| body | `reply_to` | wamid | responder citando |

```http
POST /api/v1/message/conversations/6730e1c2a4b5c6d7e8f90123/messages
X-User-Id: 7
Content-Type: application/json

{ "type": "text", "content": "Hola Ana, ya revisamos tu servicio" }
```

Respuesta: `201` con `{ conversation, message }`. Emite `message:created` con `origin: "agent"`.

**Plantillas.** Si con `template_id` falta alguno de `parameters`, `header_parameters` o `button_parameters`, se usan los valores de las variables de la plantilla con los datos del servicio de la conversación (lo mismo que devuelve `GET /{id}/templates/{template_id}`). Los valores vacíos van como `-` (Meta los rechaza). Una plantilla con imagen en el encabezado usa la imagen guardada en la plantilla. El mensaje guarda `template: { id, name, language, preview }`, con `preview` = `{ header, body, footer, buttons }` ya llenos, para mostrarlo en el chat como lo vio el cliente; las plantillas de campañas y del envío directo también lo guardan.

#### `GET /{id}/templates/{template_id}` — preparar una plantilla

Devuelve `{ template_id, name, language, header_type, header_text, body_text, footer_text, buttons, image_url, parameters: { header, body, buttons }, labels: { header, body, buttons } }`: los textos de la plantilla, los valores de cada `{{n}}` llenos con los datos del cliente (o el valor por defecto de la variable) y el nombre de la variable de cada hueco para rotular los campos. Plantilla no aprobada: `400`.

#### `POST /{id}/media` — subir archivo (multipart)

Campo `file` (máx. 100 MB; Meta limita imágenes a 5 MB y video/audio a 16 MB). Respuesta: `{ "media_id": "1234567890", "mime_type": "image/jpeg", "file_name": "foto.jpg", "size": 120394 }`.

#### `GET /{id}/media/{media_id}` — descargar

Query `download=true` para `attachment` (por defecto `inline`). Responde el archivo con su `Content-Type`. `410 MEDIA_EXPIRED` si Meta ya lo borró.

#### `PUT /{id}/messages/{message_id}` y `PUT /{id}/messages/read`

Body `{ "is_read": true }` (solo el primero). Responde `{ message_id, is_read, unread_count }` / `{ updated, unread_count }`. Con `META_SEND_READ_RECEIPTS=true` avisa a WhatsApp (doble check azul). Emite `message:read`.

#### Tickets y tareas del cliente

Usan el `service_id` de la conversación (`400` si no tiene). Si el teléfono tiene varios servicios, `?service_id=` elige uno de `service_ids`.

- `GET /{id}/tickets` y `GET /{id}/works`: query de paginación de ms-ticket / ms-work. Respuesta: la página del otro servicio más `service_id`.
- `POST /{id}/tickets/search`, `POST /{id}/works/search`: body `{ filters }` con las columnas de ms-ticket / ms-work.
- `POST /{id}/tickets`: body igual al de `POST /api/v1/ticket/service/{serviceId}` (`observation`, `reserved_at`, `type_id`, `origin_id`, …). Si no llega `origin_id` y está `TICKET_ORIGIN_ID`, se usa ese (WhatsApp).
- `POST /{id}/works`: body igual al de `POST /api/v1/work/service/{serviceId}`.

Catálogos para esos formularios: `GET /api/v1/message/processes/{ticket|work}/{types|statuses|origins}/select`.

---

### Webhook — `WebhookController`

Ruta base: `/api/v1/message/webhook` (por `proxy-meta`: `/v1/mensajes/webhook`, `/webhook` o `/v1/webhook`, sin token).

| Método | Resumen |
| --- | --- |
| `GET` | verificación de Meta: con `hub.mode=subscribe` y `hub.verify_token = META_VERIFY_TOKEN` responde `hub.challenge` en texto plano; si no, `403` |
| `POST` | eventos de WhatsApp: `messages` (crea la conversación o agrega el mensaje; repetidos se ignoran por `message_id`) y `statuses` (estado de entrega). Con `META_APP_SECRET` valida `X-Hub-Signature-256` (`401` si no coincide). Responde `{ messages, statuses, failed }`; `500` solo si no se pudo guardar nada (Meta reintenta) |

---

### Áreas — `AreasController`

Ruta base: `/api/v1/message/areas`.

| Método | Ruta | Campos | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/` | paginación (`name` `asc`) | página de áreas |
| `GET` | `/select` | — | `{ items: [{ value, label, key }] }` |
| `GET` | `/unread` | `product_id` (opcional) | áreas con `unread_chats` (conversaciones con mensajes sin leer, solo del producto si viene) |
| `POST` | `/search` | paginación + `filters` (`id`, `name`, `key`, auditoría) | página |
| `GET` | `/{id}` | — | área |
| `POST` | `/` | `name` (2–100, **obligatorio**), `key` (minúsculas, `_`, `-`; por defecto sale del nombre; única) | `201` área |
| `PUT` | `/{id}` | `name`, `key` (la del área por defecto no cambia) | área |
| `DELETE` | `/{id}` | — | `{ message }`. `409` si es el área por defecto o tiene conversaciones |

### Mensajes automáticos — `AutoMessagesController`

Ruta base: `/api/v1/message/auto-messages`.

| Método | Ruta | Campos | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/` | paginación (`title` `asc`) | página |
| `POST` | `/search` | `filters` (`key`, `title`, `icon`, `content`, auditoría) | página |
| `GET` | `/key/{key}` | — | mensaje |
| `GET` | `/{id}` | — | mensaje |
| `POST` | `/` | `key` (**obligatorio**, única), `title` (**obligatorio**), `icon`, `content` (**obligatorio**, ≤ 4096, admite `{{variable}}`) | `201` |
| `PUT` | `/{id}` | `title`, `icon`, `content` | mensaje |
| `DELETE` | `/{id}` | — | `409` si un flujo lo usa |

### Estados del mapa de nodos — `MapNodeStatusesController`

Ruta base: `/api/v1/message/map-node-statuses`. `GET /`, `GET /select` (`{ value, label, color }`), `POST /search`, `GET /{id}`, `POST /` (`description` **obligatorio**, único; `color` hexadecimal o nombre), `PUT /{id}`, `DELETE /{id}`.

### Flujos — `FlowsController`

Ruta base: `/api/v1/message/flows`.

| Método | Ruta | Resumen |
| --- | --- | --- |
| `GET` | `/` | listar (paginación, `name` `asc`) |
| `POST` | `/search` | buscar (`key`, `name`, `active`, `entry_message_key`, `regex_key`, auditoría) |
| `GET` | `/key/{key}` | flujo |
| `GET` | `/key/{key}/graph` | grafo listo para `<ReactFlow />`, con título, ícono, vista previa y botones de cada mensaje |
| `POST` | `/` | crear |
| `PUT` | `/key/{key}` | reemplazar (mismo body sin `key`) |
| `PUT` | `/{id}/active` | `{ "active": true }` |
| `DELETE` | `/{id}` | baja lógica |

Body: `key` (**obligatorio** al crear, único), `name`, `description`, `active` (por defecto `true`), `entry_message_key` (**obligatorio**, debe ser un nodo automessage), `regex_key` (**obligatorio**, expresión regular válida), `product_ids` (lista de productos donde corre; vacía: todos; al editar, sin el campo se conserva), `graph` (`{ nodes, edges, viewport }`; también `nodes`/`edges`/`viewport` sueltos), `sync_actions` (por defecto `true`: copia los botones a `auto_messages.actions`). Validación: cada automessage necesita `message_key` existente, cada botón `action_id` y título, cada condición `condition_type` y sus salidas `sourceHandle` (`si` / `no`). Las relaciones huérfanas o repetidas se quitan y salen en `removed_edges`. Respuesta: `{ flow, synced_message_keys, graph_warnings, removed_edges }`; si no es válido, `400` con `details.errors`.

### Estado del cliente en el flujo — `FlowUserStatesController`

Ruta base: `/api/v1/message/flow-user-states`. `GET /{user_id}`, `PUT /{user_id}` (`flow_key`, `current_message_key` **obligatorio**, `variables`, `status`, `conversation_id`), `DELETE /{user_id}`. `user_id` es el `wa_id`; `?product_id=` elige el número (sin él, el producto principal).

### Productos — `ProductsController`

Ruta base: `/api/v1/message/products`. Cada producto es un número de WhatsApp de la empresa (Ventas, Soporte…): sus conversaciones van aparte, el App las muestra en un tab y las respuestas (asesor, bot, confirmaciones de lectura, archivos) salen por ese número. El webhook elige el producto por `metadata.phone_number_id`; un número que no esté en ningún producto cae en el principal. Todos usan `META_TOKEN`.

Al arrancar sin productos, si existe `META_NUMBER_ID` se crea el producto `principal` (la línea principal) con ese número, y las conversaciones y estados del bot sin producto quedan en él. Con `APP_SEED=true` también se siembran los productos de `src/products/products.seed.ts` que no existan (por `key` o `phone_number_id`): hoy `soporte`, el número de respaldo para los clientes que aún escriben ahí, con `META_SUPPORT_NUMBER_ID`, posición 2 y área General. Las conversaciones no se pasan de un producto a otro. Al crearlo se sincroniza con Meta; lo que ya existe no se toca.

| Método | Ruta | Campos | Respuesta |
| --- | --- | --- | --- |
| `GET` | `/` | paginación (`position` `asc`) | página de productos |
| `POST` | `/search` | paginación + `filters` (`name`, `key`, `phone_number_id`, `display_phone_number`, `active`, `bot_enabled`, auditoría) | página |
| `GET` | `/select` | — | activos: `{ items: [{ value, label, key, display_phone_number, is_default }] }` |
| `GET` | `/unread` | — | activos con `unread_chats` (para los tabs del chat) |
| `GET` | `/meta/phone-numbers` | `waba_id` (opcional) | números de la WABA en Meta, con `product_id` si ya están en un producto |
| `GET` | `/{id}` | — | producto |
| `POST` | `/` | `name` (**obligatorio**), `key`, `description`, `phone_number_id` (**obligatorio**, único), `waba_id`, `position`, `bot_enabled` (por defecto `false`), `flow_key` (único flujo que arranca en ese número), `area_id` (área de las conversaciones nuevas), `is_default`, `active` | `201` producto, ya sincronizado con Meta (si Meta falla queda en `last_error`) |
| `PUT` | `/{id}` | los mismos | producto. `409` al desmarcar o desactivar el principal |
| `DELETE` | `/{id}` | — | `{ message }`. `409` si es el principal o tiene conversaciones |
| `POST` | `/{id}/sync` | — | trae de Meta teléfono, nombre verificado, calidad, estado y si la app está suscrita |
| `POST` | `/{id}/request-code` | `method` (`SMS` \| `VOICE`), `language` | pide a Meta el código de verificación del número |
| `POST` | `/{id}/verify-code` | `code` (6 dígitos) | producto |
| `POST` | `/{id}/register` | `pin` (6 dígitos, verificación en dos pasos; no se guarda) | registra el número en la Cloud API y suscribe la app a los webhooks de la WABA |
| `POST` | `/{id}/deregister` | — | producto |
| `POST` | `/{id}/subscribe` | — | suscribe la app a los webhooks de la WABA del número |

Conversaciones: `GET /conversations` y `GET /conversations/status` aceptan `product_id`; el detalle trae `product { id, key, name, display_phone_number }`. Los eventos `message:read` llevan `product_id`. Campañas: `product_id` al crear o editar en borrador.

---

### Campañas

#### Plantillas — `/api/v1/message/campaigns/templates`

| Método | Ruta | Resumen |
| --- | --- | --- |
| `GET` | `/`, `POST /search` | listar / buscar (`name`, `language`, `category`, `status`, `header_type`, `body_text`, `meta_template_id`) |
| `GET` | `/select` | aprobadas con encabezado `NONE`, `TEXT` o `IMAGE`: `{ value, label, language, parameters, header_type, has_image, has_form, auto_send }` |
| `GET` | `/{id}/preview` | cómo se verá: `{ header: { type, text? , image_url?, source? }, body, footer, buttons }` con los valores por defecto de las variables |
| `POST` | `/{id}/header-image` | guarda la imagen del encabezado (multipart `file`, JPG/PNG ≤ 5 MB; solo `header_type: IMAGE`) |
| `GET` / `DELETE` | `/{id}/header-image` | ver (binario) / quitar la imagen guardada |
| `POST` | `/sync` | trae de Meta todas las plantillas de `META_TEMPLATES_WABA_ID` (vacío: la WABA del producto principal o `META_WABA_ID`) → `{ created, updated, total }` |
| `GET` | `/{id}` | plantilla con sus `variables` |
| `POST` | `/` | crear local (`status: "LOCAL"`) |
| `POST` | `/{id}/submit` | enviar a revisión de Meta (`PENDING`). Con encabezado de imagen exige la imagen guardada y `META_APP_ID`. Los botones URL con `{{1}}` llevan su `example` (Meta lo exige) |
| `POST` | `/send` | envía una plantilla `APPROVED` a **un solo número** con los valores que llegan (sin grupos ni variables). Body: `template` (id o nombre), `language?`, `phone`, `header?: string[]`, `body?: string[]`, `buttons?: { "<índice del botón>": "valor" }`, `product_id?`. `X-User-Id` obligatorio. Faltan valores, sin aprobar o teléfono inválido: `400`; Meta lo rechaza: `502`. Un valor vacío va como `-`. Queda en el chat del cliente; si nunca ha escrito, se crea la conversación. Responde `{ message_id, to, template }`. Lo usa ms-verification para mandar el enlace de verificación |
| `POST` | `/{id}/send-installation` | envía la plantilla aprobada a `phone` con los datos de `installation_id`; si lleva botón de formulario, la respuesta queda en esa instalación. No cuenta como el envío automático |
| `PUT` | `/{id}` | aprobada o pendiente: solo `variable_ids` |
| `DELETE` | `/{id}` | `409` si una campaña en curso la usa |

Body: `name` (`^[a-z0-9_]+$`, **obligatorio**), `language` (`es`), `category` (`MARKETING`, `UTILITY`, `AUTHENTICATION`, **obligatorio**), `header_type` (`NONE`, `TEXT`, `IMAGE`; las sincronizadas de Meta con `VIDEO`, `DOCUMENT` o `LOCATION` no se pueden usar en campañas), `header_text`, `body_text` (**obligatorio**, con `{{1}}`, `{{2}}`…), `footer_text`, `buttons` (`[{ type: QUICK_REPLY | URL | PHONE_NUMBER, text, url?, phone_number? }]`), `variable_ids`.

`GET /api/v1/message/campaigns/forms` y `POST …/forms/search` traen en cada formulario `sent_count` (envíos registrados; los de campañas no) y `answered_count` (respondidos, con o sin envío registrado), `average` (promedio general, el mismo de las métricas) y `average_max` (nota máxima de su escala); los dos `null` si no tiene preguntas de calificación.

#### Métricas de un formulario — `GET /api/v1/message/campaigns/forms/{id}/metrics`

`from` y `to` opcionales (`AAAA-MM-DD`, días de Colombia incluidos los dos; sin fechas, todo). Responde envíos y cuántos respondieron (`sent`; los de campañas no quedan registrados como enviados), promedio general (`average` en la `scale` más usada del formulario), `satisfied` (calificaciones altas, 0 a 1), `low_responses`, `fields` por pregunta (`scale` con promedio, `options` con conteo, `number`), `series` por día, semana o mes, y `comments`: los textos largos agrupados por `topics` (temas fijos en `form-metrics.ts`) y `words` (sin tildes, plurales ni género, y sin palabras vacías). Una pregunta cuenta como calificación si sus opciones empiezan por números seguidos ("1 - Muy malo").

#### Variables — `/api/v1/message/campaigns/variables`

`GET /`, `GET /select`, `POST /search`, `GET /{id}`, `POST /`, `PUT /{id}`, `DELETE /{id}` (`409` si una plantilla la usa). Body: `name` (único), `origin_type` (`static`, `service`, `client`, `recipient`, `request`), `origin_field` (obligatorio salvo `static`), `default_value` (obligatorio en `static`), `description`; `component` y `position` son opcionales y solo los usan plantillas viejas.

Una variable sirve en cualquier `{{n}}` y en cualquier plantilla: la plantilla guarda `variable_ids` en el orden de sus huecos (los `{{n}}` del encabezado de texto, los del cuerpo y luego los botones URL con `{{1}}`). Si el número de variables no coincide con los huecos se usa el `component` y la `position` de cada variable.

Con `APP_SEED=true` se siembran (si no existe otra con el mismo nombre) las variables del servicio, con `origin_type: service`: `cliente_nombre` (`client.full_name`, el nombre del cliente desde el servicio), `cliente_identificacion`, `servicio_id`, `servicio_codigo` (1C0050), `servicio_numero`, `servicio_direccion`, `servicio_complemento`, `servicio_barrio`, `servicio_mac`, `servicio_fecha_instalacion`, `servicio_estado`, `servicio_tipo`, `servicio_plan_megas` y `servicio_plan_tipo`. Un dato vacío usa `default_value` o `-`.

También se siembran `verificacion_nombre` (`name`), `verificacion_titulo` (`title`) y `verificacion_token` (`token`), las tres con `origin_type: request`. `request` significa que el valor lo manda quien llama a `POST /templates/send`; aquí es ms-verification, con el nombre de quien firma, qué firma (título del formato o "Venta #N") y el token del enlace en el botón URL. Su `default_value` es solo el ejemplo que ve Meta al revisar la plantilla. Una campaña no puede iniciar con una plantilla que use variables `request` (`400`), porque no tendría el valor.

Con `APP_SEED=true` también se siembran las plantillas que hay hoy (`src/database/campaign-templates.seed.ts`), por nombre e idioma, si no existen:
- `verificacion_identidad` (`es`): queda `LOCAL`, con sus tres variables y el botón URL de `SEED_VERIFICATION_URL` (`https://<dominio de proxy-meta>/v1/verificacion/public/{{1}}`). En una cuenta nueva se manda a revisión con **Enviar a Meta**.
- `hello_world` (`en_US`): queda `APPROVED`. Es la plantilla de ejemplo que Meta crea en todas las cuentas.

No se siembra `meta_template_id`, porque cada cuenta (WABA) tiene sus propios ids: **Sincronizar** los trae sin borrar las variables asociadas.

#### Categorías (audiencias) — `/api/v1/message/campaigns/categories`

`GET /`, `GET /select`, `POST /search`, `GET /{id}`, `GET /{id}/audience?limit=50` (destinatarios que saldrían hoy y el total), `POST /`, `PUT /{id}`, `DELETE /{id}`. Body: `name` (único), `description`, `service_ids` (se usan los teléfonos de esos servicios), `client_ids` (los de todos los servicios de esos clientes), `filters` (filtros de `POST /api/v1/service/search` de ms-service, p. ej. `[{ "column": "status_id", "value": 1 }]`). Al menos uno de los tres. Los servicios eliminados nunca entran, y un filtro admite hasta 50.000 servicios. `POST /import?type=client|service` (multipart, campo `file`, .xlsx) revisa un Excel con ids sin guardar nada: `items` registrados (con cuántos teléfonos) y `missing` con fila y motivo. `phones` ya no se acepta (`400`).

#### Campañas — `/api/v1/message/campaigns`

| Método | Ruta | Resumen |
| --- | --- | --- |
| `GET` | `/`, `POST /search` | listar / buscar (`name`, `status`, `program_at`, `template_id`, `category_ids`, `init_at`, `end_at`, auditoría) |
| `GET` | `/{id}` | campaña con `template`, `categories` y `total_pending` |
| `GET` | `/{id}/stats` | por estado + `summary { not_delivered, unconfirmed, delivered, read, replied, pending, skipped }`, `rates { delivered, read, replied }` (%) y `failure_reasons [{ code, reason, total }]` |
| `GET` | `/{id}/recipients`, `POST /{id}/recipients/search` | destinatarios (`phone`, `name`, `service_id`, `status`, `message_id`, `error`, `error_code`, `error_reason`, `reply`, `sent_at`, `delivered_at`, `read_at`, `replied_at`, `failed_at`); filtra por cualquiera, p. ej. `status = failed` (no le llegó), `read` (solo lo vio), `replied` |
| `GET` | `/{id}/preview?recipient=` | cómo le llega a un destinatario (id o teléfono; vacío: el primero o, en borrador, el primer servicio de las categorías), con sus datos reales y `recipient { phone, name, service_id }` |
| `POST` | `/{id}/header-image` | imagen propia de la campaña (multipart `file`); sin ella se usa la de la plantilla |
| `GET` / `DELETE` | `/{id}/header-image` | la imagen que se enviará / quitar la propia |
| `POST` | `/` | crear en `draft` |
| `PUT` | `/{id}` | `draft`: todo; `scheduled`/`paused`: nombre, descripción, `program_at`, `daily_shipping_rate`, `header_media_url` |
| `DELETE` | `/{id}` | no se puede si está `running` |
| `POST` | `/{id}/start` | arma destinatarios y queda `scheduled` o `running`. La plantilla debe estar `APPROVED` |
| `POST` | `/{id}/pause`, `/{id}/resume`, `/{id}/cancel` | |

Body: `name`, `description`, `template_id`, `category_ids`, `program_at` (ISO), `daily_shipping_rate`, `header_media_url` (opcional, link público `https://` de la imagen). Para iniciar una plantilla con imagen hace falta el link, la imagen de la campaña o la de la plantilla. La campaña devuelve `total_replied` además de los demás totales. Emite `campaign:updated`.

---

### Socket.IO

El App se conecta por `proxy-meta` (`/socket.io/`, solo WebSocket, token en la query). El proxy manda `X-User-Id` en el handshake. Sin proxy (desarrollo) se puede mandar `user: { id, name }` en los eventos.

**Del App al servidor**

| Evento | Payload | Efecto |
| --- | --- | --- |
| `area:join` / `area:leave` | `{ area_id }` | entra o sale de la sala del área (recibe `area:typing`) |
| `conversation:join` / `conversation:leave` | `{ conversation_id }` | entra o sale de la conversación; recibe `conversation:presence` |
| `conversation:typing` | `{ conversation_id, area_id?, is_typing }` | avisa que escribe (vence a los 5 s) |

**Del servidor al App**

| Evento | A quién | Payload |
| --- | --- | --- |
| `conversation:created` | todos | `{ conversation, message, area_id }` |
| `message:created` | todos | `{ conversation, message, area_id, origin: client \| agent \| bot \| campaign }` |
| `message:read` | todos | `{ conversation_id, area_id, message_id, is_read, unread_count, all? }` |
| `message:status` | todos | `{ conversation_id, area_id, message_id, status, error }` |
| `conversation:redirected` | todos | `{ conversation_id, from_area_id, area, conversation, message }` |
| `conversation:updated` | todos | `{ conversation, area_id }` |
| `conversation:typing` | sala de la conversación | `{ conversation_id, area_id, user, is_typing, typing_users }` |
| `area:typing` | sala del área | igual que `conversation:typing` |
| `conversation:presence` | sala de la conversación | `{ conversation_id, action: joined \| left \| snapshot, user?, participants, typing_users? }` |
| `campaign:updated` | todos | `{ campaign }` |

La presencia y "escribiendo" viven en memoria: con varias réplicas de ms-message hay que pasar a Redis (adapter de Socket.IO) y dejar el worker de campañas en una sola (`CAMPAIGN_WORKER_ENABLED=false` en las demás).

## Del monolito a este servicio

| Monolito | ms-message (`/api/v1/message`) |
| --- | --- |
| `POST /webhook`, `GET /webhook` | `POST`/`GET /webhook` |
| `GET /chat?area=&filter[read]=&filter[search]=&page=` | `GET /conversations?area_id=&read=&search=&skip=` |
| `GET /chat/status` | `GET /conversations/status` |
| `GET /chat/areas` | `GET /areas/unread` (o `/areas/select`) |
| `GET /chat/:id` | `GET /conversations/{id}` (con `service`) |
| `GET /chat/:id/message/more` | `GET /conversations/{id}/messages` (con `typing_users`) |
| `GET /chat/:id/message/search` | `GET /conversations/{id}/messages/search` |
| `POST /chat/:id/message` (payload de Meta) | `POST /conversations/{id}/messages` (`type`, `content`, `media_id`…) |
| `POST /chat/:id/message/others` | `POST /conversations/{id}/media` |
| `GET /chat/:id/image/:mediaId/preview` | `GET /conversations/{id}/media/{media_id}` |
| `PUT /chat/:id/message/:id_message` | `PUT /conversations/{id}/messages/{message_id}` |
| `POST /chat/:id/redirection` (`usuario_destino`, `area`, `razon`) | `POST /conversations/{id}/redirection` (`area_id`, `content`) |
| `PUT /chat/:id` (`nombreCliente`, `pinned`) | `PUT /conversations/{id}` (`name`, `pinned`, `service_id`) |
| `/automessage/*` | `/auto-messages/*` |
| flujos (`FlowMessage`, sin rutas en el monolito) | `/flows/*`, `/flow-user-states/*` |
| `/campaign/*` (`Camping`, `Template`, `Category`, `Variable`) | `/campaigns/*`, `/campaigns/templates/*`, `/campaigns/categories/*`, `/campaigns/variables/*` |

Campos: `idCliente` → `phone`, `nombreCliente` → `name`, `area` → `area_id`, `mensajes` → `messages`, `messageId` → `message_id`, `isRead` → `is_read`, `timestand` → `timestamp` (ahora en milisegundos UTC), `sender.isClient` → `sender.is_client`, `documentUrl` → `document_url`, `fileName` → `file_name`, `botKey` → `bot_key`, `actionId` → `action_id`, `redireccion` → `redirection`, tipo `redireccionamiento` → `redirection`, `entryMessageKey` → `entry_message_key`, `regexKey` → `regex_key`, `flowKey` → `flow_key`, `conversationId` → `conversation_id`, `total_send` → `total_sent`, `dafault_value` → `default_value`.

Eventos: `nuevaConversacion` → `conversation:created`, `nuevoMensaje` → `message:created`, `mensajeLeido` → `message:read`, `redireccionamiento` → `conversation:redirected`.

## Migrar las conversaciones del monolito

`scripts/normalize-conversations.mjs` lee el export de la colección `conversation` de backend_pipelines y genera un JSON con el formato de ms-message (`ConversationDoc` en `src/database/documents.ts`). No hay que decirle qué campos normalizar: convierte cada conversación completa, con todos sus mensajes.

### 1. Exportar desde la base vieja

```bash
mongoexport --uri "mongodb://usuario:clave@host:27017/base_vieja" --collection conversation --out conversation.json
mongoexport --uri "mongodb://usuario:clave@host:27017/base_vieja" --collection areas --out areas.json
```

También sirve el JSON exportado desde Compass. El script acepta un documento por línea o un arreglo.

### 2. Normalizar

Desde la carpeta `ms-message`:

```bash
node scripts/normalize-conversations.mjs <archivo_entrada> [archivo_salida] [--areas <archivo_areas>] [--pretty] [--jsonl]
```

Ejemplo:

```bash
node scripts/normalize-conversations.mjs \
  ../exports/conversation.json \
  ../exports/conversation.normalized.json \
  --areas ../exports/areas.json
```

| Parámetro | Qué es | ¿Obligatorio? |
|---|---|---|
| 1.º argumento | Archivo que **lee**: las conversaciones viejas | Sí |
| 2.º argumento | Archivo que **genera**. Si se omite, crea `<entrada>.normalized.json` junto al de entrada | No |
| `--areas <archivo>` | Áreas viejas, para traducir sus ids a los ids fijos de ms-message (`665f…0001` = `general`, etc.) | Recomendado |
| `--pretty` | JSON indentado, para revisarlo a ojo | No |
| `--jsonl` | Un documento por línea en vez de un arreglo | No |

Sin `--areas` solo se resuelven las áreas guardadas como objeto con `key`. Las demás quedan en `general` y cada una deja una advertencia.

Al terminar, el script imprime un resumen: conversaciones leídas y escritas, fusionadas por teléfono, mensajes duplicados y campos descartados. Si hubo casos raros, los anota en `<salida>.warnings.log`.

### 3. Importar en la base de ms-message

```bash
mongoimport --uri "mongodb://usuario:clave@host:27017/base_nueva" --collection conversation --jsonArray --file ../exports/conversation.normalized.json
```

Si la salida se generó con `--jsonl`, quita `--jsonArray`.

### Qué hace la normalización

- **Campos:** los renombra con la misma equivalencia de la sección anterior (`idCliente` → `phone`, `mensajes` → `messages`, etc.). `phone` queda solo con dígitos y las fechas pasan a `Date`.
- **Timestamps:** `timestand` venía en segundos; `timestamp` queda en milisegundos.
- **Tipos de mensaje:** `redireccionamiento` pasa a `redirection`, e `interactive` y los tipos desconocidos pasan a `text`.
- **Remitentes:** el id del agente queda como número. El cliente queda identificado por su `wa_id`. Los mensajes del bot sin remitente quedan con id `bot`.
- **Redirecciones:** el motivo (`reason`) pasa a `content` y el área destino a `redirection.area`. Los campos `from`/`to` se descartan, porque el agente ya queda en `sender`.
- **Campos calculados:** recalcula `unread_count`, `last_message`, `last_message_at` y `update_at`. Ordena los mensajes por fecha y quita los repetidos por `message_id`.
- **Teléfonos repetidos:** ms-message tiene índice único por `phone`, así que las conversaciones con el mismo número se fusionan. Queda el `_id` de la más antigua; el área, el nombre y el estado del bot salen de la que tuvo actividad más reciente.
- **Datos del código viejo:** aplana el `mensajes: [[msg]]` que dejaba `create()`. A los mensajes sin `messageId` les asigna `legacy-<conversación>-<n>`.
- **Lo que no se migra:**
  - `service_id` queda en `null` y `service_ids` vacío. ms-message los busca en ms-service la primera vez que se abre la conversación.
  - `usuario` se descarta y queda contado en el resumen.

El script usa `bson`, que llega como dependencia de `mongodb`.

### Calificación del cliente por proceso

`POST /api/v1/message/campaigns/forms/responses/target/{installation|ticket|work}/ratings` con `{"target_ids":[...]}` (máximo 1000) devuelve por cada uno `average` (sobre 5), `scores` (pregunta, nota y escala), `comment` y `answered_at`. Solo respuestas asociadas (`LINKED`); si respondió el mismo formulario más de una vez vale la última. Lo usa ms-installation.
