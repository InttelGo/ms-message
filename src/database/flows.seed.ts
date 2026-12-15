import { AUTO_MESSAGE_KEYS } from '../bot/auto-message-keys';

/**
 * Flujos del bot tomados de la base actual, más el de audio. El grafo va como lo guarda el editor (claves en
 * camelCase); al sembrar se normaliza igual que al guardar desde el App (`prepareGraphForSave`).
 */
export interface FlowSeed {
  key: string;
  name: string;
  entry_message_key: string;
  regex_key: string;
  /** Por defecto queda activo; los que se deben revisar antes de atender clientes van en false. */
  active?: boolean;
  description?: string;
  graph: { nodes: any[]; edges: any[]; viewport: { x: number; y: number; zoom: number } };
}

const message = (id: string, x: number, y: number, messageKey: string, label: string, icon: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'automessage',
  position: { x, y },
  data: { messageKey, label, icon, contentPreview: null, endsFlow: false, ...extra },
});
const button = (id: string, x: number, y: number, actionId: string, title: string) => ({
  id,
  type: 'button',
  position: { x, y },
  data: { actionId, title, label: title },
});
const condition = (id: string, x: number, y: number, conditionType: string, label: string, inputKey: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'condition',
  position: { x, y },
  data: { conditionType, label, inputKey, expectsUserInput: false, ...extra },
});
const edge = (id: string, source: string, target: string, targetMessageKey: string | null, handle?: 'si' | 'no', label: string | null = null) => ({
  id,
  source,
  target,
  type: 'smoothstep',
  label,
  data: { actionId: null, targetMessageKey, targetNodeId: target },
  ...(handle ? { sourceHandle: handle } : {}),
});

const PLAN_INPUT = { inputKey: 'plan', expectsUserInput: true };
const ADDRESS_INPUT = { inputKey: 'direccion', expectsUserInput: true };

const input = (inputKey: string) => ({ inputKey, expectsUserInput: true });
const ENDS = { endsFlow: true, expectsUserInput: false };
/** Flecha entre dos cuadros; el destino lo completa `prepareGraphForSave`. */
const link = (source: string, target: string, handle?: 'si' | 'no') =>
  edge(`edge_${source}_${target}${handle ? `_${handle}` : ''}`, source, target, null, handle, handle === 'si' ? 'Sí' : handle === 'no' ? 'No' : null);

/**
 * Pide la cédula, revisa el formato y después que el titular esté registrado (ms-client). Cada error espera ahí mismo la
 * cédula corregida. Termina en `next`.
 */
const identify = (next: string) => ({
  nodes: [
    message('pedir_cedula', 0, 0, 'proceso_pedir_cedula', 'Pedir cédula', 'id-card', input('cedula')),
    condition('cedula_formato', 40, 180, 'cedula_valida', '¿Es una cédula?', 'cedula'),
    message('cedula_mal_escrita', -340, 200, 'error_proceso_cedula_formato', 'Cédula mal escrita', 'alert-triangle', input('cedula')),
    condition('cedula_registrada', 40, 360, 'cedula_base_datos', '¿Está registrada?', 'cedula'),
    message('cedula_no_registrada', -340, 400, 'error_proceso_cedula_no_registrada', 'Cédula no registrada', 'alert-triangle', input('cedula')),
    button('pedir_asesor', -340, 600, 'proceso_asesor_button', 'Hablar con asesor'),
    message('pasa_a_asesor', -340, 700, 'proceso_pasa_a_asesor', 'Pasa a un asesor', 'user', ENDS),
  ],
  edges: [
    link('pedir_cedula', 'cedula_formato'),
    link('cedula_formato', 'cedula_registrada', 'si'),
    link('cedula_formato', 'cedula_mal_escrita', 'no'),
    link('cedula_mal_escrita', 'cedula_formato'),
    link('cedula_registrada', next, 'si'),
    link('cedula_registrada', 'cedula_no_registrada', 'no'),
    link('cedula_no_registrada', 'cedula_formato'),
    link('cedula_no_registrada', 'pedir_asesor'),
    link('pedir_asesor', 'pasa_a_asesor'),
  ],
});

/** Datos del traslado a otra vivienda. */
const externalMove = (x: number, y: number) => ({
  nodes: [
    message('externo_direccion', x, y, 'proceso_traslado_externo_direccion', 'Dirección nueva', 'map-pin', input('direccion_nueva')),
    message('externo_fecha', x, y + 180, 'proceso_traslado_externo_fecha', 'Fecha del traslado', 'calendar', input('fecha_traslado')),
    message('externo_fin', x, y + 360, 'proceso_traslado_externo_recibido', 'Traslado externo recibido', 'user-check', ENDS),
  ],
  edges: [link('externo_direccion', 'externo_fecha'), link('externo_fecha', 'externo_fin')],
});

const VIEWPORT = { x: 360, y: 40, zoom: 0.6 };
const SERVICE_WORDS = '(internet|servicio|senal|wifi|television|tv)';

const transferIdentify = identify('tipo_traslado');
const transferExternal = externalMove(320, 800);
const externalIdentify = identify('externo_direccion');
const externalOnly = externalMove(40, 560);
const supportIdentify = identify('tipo_falla');

/**
 * Procesos que atiende el bot antes de pasar al asesor. Se crean desactivados: se revisan los textos, se les elige el
 * producto y se activan desde la App. Las palabras clave van sin tildes (así se compara el mensaje del cliente).
 */
const PROCESS_FLOWS: FlowSeed[] = [
  {
    key: 'proceso_traslado',
    name: 'Traslado',
    description: 'Valida la cédula, pregunta si es interno o externo y recoge los datos.',
    active: false,
    entry_message_key: 'proceso_pedir_cedula',
    // Si ya dijo que es externo o que se muda, arranca el de traslado externo.
    regex_key: '^(?!.*(extern|mudanza|trasteo|mudar)).*(traslad|(mover|reubicar|correr|cambiar de (lugar|sitio)).{0,30}(modem|router|punto|cable))',
    graph: {
      nodes: [
        ...transferIdentify.nodes,
        message('tipo_traslado', 40, 560, 'proceso_tipo_traslado', 'Tipo de traslado', 'truck'),
        button('boton_interno', -20, 700, 'traslado_interno_button', 'Dentro de la casa'),
        button('boton_externo', 320, 700, 'traslado_externo_button', 'A otra dirección'),
        message('interno_detalle', -20, 800, 'proceso_traslado_interno_detalle', 'Qué se va a mover', 'home', input('detalle_traslado')),
        message('interno_fin', -20, 980, 'proceso_traslado_interno_recibido', 'Traslado interno recibido', 'user-check', ENDS),
        ...transferExternal.nodes,
      ],
      edges: [
        ...transferIdentify.edges,
        link('tipo_traslado', 'boton_interno'),
        link('tipo_traslado', 'boton_externo'),
        link('boton_interno', 'interno_detalle'),
        link('interno_detalle', 'interno_fin'),
        link('boton_externo', 'externo_direccion'),
        ...transferExternal.edges,
      ],
      viewport: VIEWPORT,
    },
  },
  {
    key: 'proceso_traslado_externo',
    name: 'Traslado externo',
    description: 'Valida la cédula y pide la dirección nueva y la fecha.',
    active: false,
    entry_message_key: 'proceso_pedir_cedula',
    regex_key: 'traslad.{0,40}extern|mudanza|trasteo|\\bme\\s+(voy\\s+a\\s+)?mud|cambi\\w*.{0,20}(direccion|casa|domicilio|vivienda)',
    graph: { nodes: [...externalIdentify.nodes, ...externalOnly.nodes], edges: [...externalIdentify.edges, ...externalOnly.edges], viewport: VIEWPORT },
  },
  {
    key: 'proceso_venta',
    name: 'Venta',
    description: 'Muestra los planes y recoge el plan, el nombre y la dirección.',
    active: false,
    entry_message_key: AUTO_MESSAGE_KEYS.PLAN_LIST,
    regex_key:
      '\\bcontratar\\b|(adquirir|comprar|instalar).{0,25}(internet|plan|servicio|television)|(nuevo\\s+servicio|servicio\\s+nuevo)|quiero\\s+(tener\\s+|poner\\s+)?internet|\\bcobertura\\b',
    graph: {
      nodes: [
        message('planes', 0, 0, AUTO_MESSAGE_KEYS.PLAN_LIST, 'Listado de planes', 'wifi', PLAN_INPUT),
        condition('plan_valido', 40, 180, 'plan_number_1_10', '¿Plan del 1 al 10?', 'plan'),
        message('plan_error', -340, 200, AUTO_MESSAGE_KEYS.PLAN_NUMBER_ERROR, 'Error número de plan', 'alert-triangle', PLAN_INPUT),
        message('venta_nombre', 0, 360, 'proceso_venta_nombre', 'Nombre completo', 'user', input('nombre')),
        message('venta_direccion', 0, 540, 'proceso_venta_direccion', 'Dirección de instalación', 'map-pin', ADDRESS_INPUT),
        message('venta_fin', 0, 720, 'proceso_venta_recibida', 'Venta recibida', 'user-check', ENDS),
      ],
      edges: [
        link('planes', 'plan_valido'),
        link('plan_valido', 'venta_nombre', 'si'),
        link('plan_valido', 'plan_error', 'no'),
        link('plan_error', 'plan_valido'),
        link('venta_nombre', 'venta_direccion'),
        link('venta_direccion', 'venta_fin'),
      ],
      viewport: VIEWPORT,
    },
  },
  {
    key: 'proceso_soporte',
    name: 'Soporte',
    description: 'Valida la cédula, clasifica la falla (1 a 4) y pide el detalle.',
    active: false,
    entry_message_key: 'proceso_pedir_cedula',
    regex_key:
      `\\bsoporte\\b|no\\s+(tengo|hay|funciona|sirve|carga|llega).{0,25}${SERVICE_WORDS}|${SERVICE_WORDS}.{0,25}(lent[oa]|caid[oa]|intermitente|falla|no\\s+(funciona|sirve|carga|prende|llega))|sin\\s+${SERVICE_WORDS}|se\\s+(cayo|fue).{0,15}${SERVICE_WORDS}|(falla|dano|problema).{0,25}${SERVICE_WORDS}`,
    graph: {
      nodes: [
        ...supportIdentify.nodes,
        message('tipo_falla', 40, 560, 'proceso_soporte_tipo', 'Tipo de falla', 'wrench', input('tipo_falla')),
        condition('falla_valida', 80, 740, 'numero_rango', '¿Número del 1 al 4?', 'tipo_falla', { min: 1, max: 4 }),
        message('falla_error', 440, 760, 'error_proceso_opcion', 'Opción no válida', 'alert-triangle', input('tipo_falla')),
        message('detalle_falla', 40, 920, 'proceso_soporte_detalle', 'Detalle de la falla', 'message-square', input('detalle_falla')),
        message('soporte_fin', 40, 1100, 'proceso_soporte_recibido', 'Soporte recibido', 'user-check', ENDS),
      ],
      edges: [
        ...supportIdentify.edges,
        link('tipo_falla', 'falla_valida'),
        link('falla_valida', 'detalle_falla', 'si'),
        link('falla_valida', 'falla_error', 'no'),
        link('falla_error', 'falla_valida'),
        link('detalle_falla', 'soporte_fin'),
      ],
      viewport: VIEWPORT,
    },
  },
];

export const FLOWS: FlowSeed[] = [
  {
    key: 'flujo_principal',
    name: 'Flujo principal de atención',
    entry_message_key: 'atencion_horario',
    // En la base el patrón tenía `\\s` (barra doble), que busca una barra literal: "buenos dias" no arrancaba el flujo.
    regex_key: 'hola|buen[oa]s?\\s*dias?|buena?s?\\s*tardes?|buena?s?\\s*noches?',
    graph: {
      nodes: [
        message('node_atencion', 400, 0, 'atencion_horario', 'Bienvenida temporal (pruebas)', 'sun', { expectsUserInput: false }),
        message('node_soporte', 80.15208822838872, 270.12920588248323, 'soporte_tecnico', 'Soporte técnico', 'wrench', { endsFlow: true, expectsUserInput: false }),
        message('node_solicitar_cedula', 939.8923235454375, 256.25841176496647, 'solicitar_identificacion', 'Solicitud de cédula', 'id-card', { expectsUserInput: false }),
        message('node_link_generado', 1272.2715587428793, 463.33252188501154, 'link_pago_generado', 'Link generado', 'link', { endsFlow: true, expectsUserInput: false }),
        message('node_error_cedula', 891.6601428989408, 533.0335818907045, 'error_identificacion_formato', 'Error de formato', 'alert-triangle', { expectsUserInput: false }),
        button('button_1783631187071_3uveu', 112.09784460437649, 127.64983296420772, 'support_button', 'Soporte'),
        button('button_1783631187316_v2dks', 557.3333740234375, 142.16665649414062, 'plans_button', 'Consultar Planes'),
        button('button_1783631188254_hvntd', 957.0803446154513, 124.74539178682508, 'link_button', 'Link de Pago'),
        condition('condition_1783631264197_ns30j', 1028.3777857972636, 371.07109767152326, 'cedula_valida', '¿Es cedula?', 'cedula'),
        button('button_1783631300706_j251g', 1194.4482433903677, 598.2249524226747, 'refresh_button', 'Reintentar'),
        button('button_1783691612512_jei3w', -12.594806356832407, 834.7231379088419, 'initial_button', 'Menu principal'),
        message('automessage_1788967062072_bzru7', 515.202460943508, 260.4012299645235, 'listado_planes', 'Listado de planes', 'wifi', PLAN_INPUT),
        condition('condition_1788967116043_tfe9t', 680.452460943508, 365.4012299645235, 'plan_number_1_10', '¿Condicion?', 'Numero'),
        message('automessage_1788967139693_i0lbb', 314.45246094350796, 406.4012299645235, 'error_numero_plan', 'Error número de plan', 'alert-triangle'),
        message('automessage_1788967213891_aixil', 586.452460943508, 512.4012299645235, 'solicitar_direccion_plan', 'Solicitud de dirección para plan', 'map-pin', ADDRESS_INPUT),
        message('automessage_1788967230764_ycyhh', 592.452460943508, 692.4012299645235, 'cobertura_asesor_contacto', 'Confirmación cobertura', 'user-check'),
      ],
      edges: [
        edge('edge_1783631211855_g7flk', 'node_atencion', 'button_1783631187071_3uveu', 'soporte_tecnico'),
        edge('edge_1783631213904_kl273', 'button_1783631187071_3uveu', 'node_soporte', 'soporte_tecnico'),
        edge('edge_1783631220938_cjdst', 'node_atencion', 'button_1783631187316_v2dks', 'listado_planes'),
        edge('edge_1783631230785_bojov', 'node_atencion', 'button_1783631188254_hvntd', 'solicitar_identificacion'),
        edge('edge_1783631260288_5rcjq', 'button_1783631188254_hvntd', 'node_solicitar_cedula', 'solicitar_identificacion'),
        edge('edge_1783631293118_tctzp', 'condition_1783631264197_ns30j', 'node_link_generado', 'link_pago_generado', 'si'),
        edge('edge_1783631299395_4ctp2', 'condition_1783631264197_ns30j', 'node_error_cedula', 'error_identificacion_formato', 'no'),
        edge('edge_1783631326925_4rsh7', 'node_error_cedula', 'button_1783631300706_j251g', null),
        edge('edge_1783631331587_f808m', 'node_solicitar_cedula', 'condition_1783631264197_ns30j', 'link_pago_generado'),
        edge('edge_1783691647477_j0spm', 'node_soporte', 'button_1783691612512_jei3w', 'atencion_horario'),
        edge('edge_1783691653442_mnf2t', 'node_link_generado', 'button_1783691612512_jei3w', 'atencion_horario'),
        edge('edge_1783691672248_2bfvh', 'button_1783691612512_jei3w', 'node_atencion', 'atencion_horario'),
        edge('edge_1788967068043_haami', 'button_1783631187316_v2dks', 'automessage_1788967062072_bzru7', 'listado_planes'),
        edge('edge_1788967132915_qi5p3', 'automessage_1788967062072_bzru7', 'condition_1788967116043_tfe9t', 'error_numero_plan'),
        edge('edge_1788967149394_x6pgz', 'condition_1788967116043_tfe9t', 'automessage_1788967139693_i0lbb', 'error_numero_plan', 'no', 'No'),
        edge('edge_1788967186786_gyaq3', 'automessage_1788967139693_i0lbb', 'automessage_1788967062072_bzru7', 'listado_planes'),
        edge('edge_1788967219705_sl7b9', 'condition_1788967116043_tfe9t', 'automessage_1788967213891_aixil', 'solicitar_direccion_plan', 'si', 'Sí'),
        edge('edge_1788967234761_xvxhm', 'automessage_1788967213891_aixil', 'automessage_1788967230764_ycyhh', 'cobertura_asesor_contacto'),
        edge('edge_1788967241576_5r1m0', 'automessage_1788967230764_ycyhh', 'button_1783691612512_jei3w', 'atencion_horario'),
      ],
      viewport: { x: 45.77376952824602, y: 125.79938501773825, zoom: 0.5 },
    },
  },
  {
    key: 'compania_torneo',
    name: 'CAMPAÑA TORNEO',
    entry_message_key: 'listado_planes',
    regex_key:
      '(quiero|deseo|me\\s+gustaria|necesito).{0,40}(conocer|ver|saber|info|informacion).{0,40}planes|conocer\\s+los\\s+planes|ver\\s+los\\s+planes|planes\\s+(de\\s+)?(inttelgo|internet)',
    graph: {
      nodes: [
        message('automessage_1788961986902_4bkot', 280.11387790421617, -4.952529743580378, 'listado_planes', 'Listado de planes', 'wifi', PLAN_INPUT),
        condition('condition_1788961992764_5k8bj', 337.878371109404, 161.36049704060343, 'plan_number_1_10', '¿Condicion?', 'numero'),
        message('automessage_1788962095738_vy6mt', 503.3036863301386, 298.747925469895, 'solicitar_direccion_plan', 'Solicitud de dirección para plan', 'map-pin', ADDRESS_INPUT),
        message('automessage_1788962132140_947yu', 481.751018939967, 513.4477433892413, 'cobertura_asesor_contacto', 'Confirmación cobertura', 'user-check', { endsFlow: true, expectsUserInput: false }),
        message('automessage_1788964230355_r1uzy', -10.992844436433359, 252.7717750430271, 'error_numero_plan', 'Error número de plan', 'alert-triangle'),
      ],
      edges: [
        edge('edge_1788962017603_0rqfb', 'automessage_1788961986902_4bkot', 'condition_1788961992764_5k8bj', 'solicitar_direccion_plan'),
        edge('edge_1788962099722_zmti8', 'condition_1788961992764_5k8bj', 'automessage_1788962095738_vy6mt', 'solicitar_direccion_plan', 'si'),
        edge('edge_1788962135627_qs67w', 'automessage_1788962095738_vy6mt', 'automessage_1788962132140_947yu', 'cobertura_asesor_contacto'),
        edge('edge_1788964234371_kxwzf', 'condition_1788961992764_5k8bj', 'automessage_1788964230355_r1uzy', 'error_numero_plan', 'no', 'No'),
        edge('edge_1788964236692_iksos', 'automessage_1788964230355_r1uzy', 'automessage_1788961986902_4bkot', 'listado_planes'),
      ],
      viewport: { x: -594.0793843973102, y: 28.66155009401467, zoom: 2 },
    },
  },
  {
    // El webhook guarda una nota de voz como "Audio recibido" y se la pasa al bot con ese texto.
    key: 'audio_no_soportado',
    name: 'Audio no soportado',
    entry_message_key: AUTO_MESSAGE_KEYS.AUDIO_NOT_SUPPORTED,
    regex_key: '^audio recibido$',
    graph: {
      nodes: [
        message('node_audio_no_soportado', 0, 0, AUTO_MESSAGE_KEYS.AUDIO_NOT_SUPPORTED, 'Audio no soportado', 'mic-off', { endsFlow: true, expectsUserInput: false }),
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    },
  },
  ...PROCESS_FLOWS,
];
