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
const condition = (id: string, x: number, y: number, conditionType: string, label: string, inputKey: string) => ({
  id,
  type: 'condition',
  position: { x, y },
  data: { conditionType, label, inputKey, expectsUserInput: false },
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
];
