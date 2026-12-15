import type { FlowEdge, FlowGraph, FlowNode } from '../database/documents';

/**
 * Grafo de React Flow (`@xyflow/react`) que arma el editor del App.
 * Las claves estructurales son las de React Flow (`id`, `type`, `position`, `source`, `target`,
 * `sourceHandle`, `targetHandle`…); lo que va en `data` se guarda en snake_case
 * (`message_key`, `action_id`, `condition_type`, `ends_flow`…). Al leer se aceptan las claves
 * antiguas en camelCase (`messageKey`, `actionId`, `conditionType`…).
 *
 * Nodos: `automessage` (envía un mensaje automático), `button` (botón de respuesta; `action` es alias),
 * `condition` (evalúa el texto libre del cliente, salidas `si` / `no`).
 */
export const NODE_TYPES = {
  AUTOMESSAGE: 'automessage',
  BUTTON: 'button',
  CONDITION: 'condition',
  ACTION: 'action',
} as const;

const VALID_BUTTON_ID = /^[a-zA-Z0-9_-]{1,256}$/;
const STRUCTURAL_NODE_KEYS = ['sourcePosition', 'targetPosition', 'parentId', 'extent', 'hidden', 'draggable', 'selectable', 'connectable', 'deletable', 'zIndex'];
const STRUCTURAL_EDGE_KEYS = ['animated', 'hidden', 'deletable', 'selectable'];

const str = (value: unknown): string => (value === undefined || value === null ? '' : String(value).trim());
const first = (...values: unknown[]): string | null => {
  for (const value of values) {
    const text = str(value);
    if (text && text !== 'null' && text !== 'undefined') return text;
  }
  return null;
};

export const nodeType = (node: Partial<FlowNode> | undefined): string => {
  const type = node?.type || NODE_TYPES.AUTOMESSAGE;
  return type === NODE_TYPES.ACTION ? NODE_TYPES.BUTTON : type;
};

export const nodeMessageKey = (node: Partial<FlowNode> | undefined): string | null =>
  nodeType(node) === NODE_TYPES.AUTOMESSAGE
    ? first(node?.data?.message_key, node?.data?.messageKey, node?.data?.key, (node as any)?.messageKey)
    : null;

const slugButtonId = (value: unknown): string =>
  str(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 256);

const isGeneratedNodeId = (value: string): boolean => /^(node|button)_[a-z0-9_]+$/i.test(value);

export const buttonActionId = (node: Partial<FlowNode> | undefined): string | null => {
  if (nodeType(node) !== NODE_TYPES.BUTTON) return null;
  const candidates = [node?.data?.action_id, node?.data?.actionId, node?.data?.action, node?.data?.id].map(str).filter(Boolean);
  for (const candidate of candidates) {
    if (VALID_BUTTON_ID.test(candidate) && !isGeneratedNodeId(candidate)) return candidate;
  }
  return slugButtonId(candidates[0]) || null;
};

export const buttonTitle = (node: Partial<FlowNode> | undefined): string =>
  nodeType(node) === NODE_TYPES.BUTTON ? first(node?.data?.label, node?.data?.title) ?? '' : '';

export const conditionType = (node: Partial<FlowNode> | undefined): string | null =>
  nodeType(node) === NODE_TYPES.CONDITION
    ? first(node?.data?.condition_type, node?.data?.conditionType, node?.data?.condition, node?.data?.rule)
    : null;

/** Límite de `numero_rango`; null si no es un número. */
const limit = (value: unknown): number | null => (str(value) !== '' && Number.isFinite(Number(value)) ? Number(value) : null);

const edgeSource = (edge: any): string | null => first(edge?.source, edge?.sourceNodeId);
const edgeTarget = (edge: any): string | null => first(edge?.target, edge?.targetNodeId);
export const edgeActionId = (edge: any): string | null => first(edge?.data?.action_id, edge?.data?.actionId, edge?.actionId);
const edgeLabel = (edge: any): string | null => first(edge?.label, edge?.data?.label);
const edgeTargetMessageKey = (edge: any): string | null => first(edge?.data?.target_message_key, edge?.data?.targetMessageKey);

const bool = (value: unknown): boolean | undefined => (value === undefined || value === null ? undefined : Boolean(value));

function normalizeNodeData(node: any): Record<string, unknown> {
  const type = nodeType(node);
  const data = node?.data ?? {};
  const expects = bool(data.expects_user_input ?? data.expectsUserInput);
  const inputKey = first(data.input_key, data.inputKey);
  if (type === NODE_TYPES.AUTOMESSAGE) {
    const ends = bool(data.ends_flow ?? data.endsFlow);
    return {
      message_key: nodeMessageKey(node),
      label: data.label ?? node?.label ?? null,
      icon: data.icon ?? node?.icon ?? null,
      content_preview: data.content_preview ?? data.contentPreview ?? null,
      ...(ends !== undefined ? { ends_flow: ends } : {}),
      ...(inputKey ? { input_key: inputKey } : {}),
      ...(expects !== undefined ? { expects_user_input: expects } : {}),
    };
  }
  if (type === NODE_TYPES.BUTTON) {
    return { action_id: buttonActionId(node), title: buttonTitle(node), label: data.label ?? buttonTitle(node) };
  }
  if (type === NODE_TYPES.CONDITION) {
    return {
      condition_type: conditionType(node),
      ...(limit(data.min) !== null ? { min: limit(data.min) } : {}),
      ...(limit(data.max) !== null ? { max: limit(data.max) } : {}),
      label: data.label ?? node?.label ?? null,
      ...(inputKey ? { input_key: inputKey } : {}),
      ...(expects !== undefined ? { expects_user_input: expects } : {}),
    };
  }
  return { ...data };
}

export interface RemovedEdge {
  id: string | null;
  source: string | null;
  target: string | null;
  reason: 'orphan' | 'missing_id' | 'duplicate';
}

/** Quita nodos sin id, nodos repetidos y relaciones huérfanas o repetidas. */
export function sanitizeGraph(graph: any): { graph: FlowGraph; warnings: string[]; removed_edges: RemovedEdge[] } {
  const warnings: string[] = [];
  const removed: RemovedEdge[] = [];
  const nodes = new Map<string, any>();
  for (const node of Array.isArray(graph?.nodes) ? graph.nodes : []) {
    const id = str(node?.id);
    if (!id) {
      warnings.push('Se omitió un nodo sin id');
      continue;
    }
    if (nodes.has(id)) warnings.push(`Nodo duplicado reemplazado: ${id}`);
    nodes.set(id, { ...node, id });
  }
  const edgeIds = new Set<string>();
  const edges: any[] = [];
  for (const edge of Array.isArray(graph?.edges) ? graph.edges : []) {
    const id = str(edge?.id) || null;
    const source = edgeSource(edge);
    const target = edgeTarget(edge);
    if (!source || !target || !nodes.has(source) || !nodes.has(target)) {
      removed.push({ id, source, target, reason: 'orphan' });
      continue;
    }
    if (!id) {
      removed.push({ id, source, target, reason: 'missing_id' });
      continue;
    }
    if (edgeIds.has(id)) {
      removed.push({ id, source, target, reason: 'duplicate' });
      continue;
    }
    edgeIds.add(id);
    edges.push({ ...edge, id, source, target });
  }
  if (removed.length > 0) warnings.push(`Se eliminaron ${removed.length} relación(es) inválida(s) del flujo`);
  return {
    graph: { nodes: [...nodes.values()], edges, viewport: graph?.viewport ?? { x: 0, y: 0, zoom: 1 } },
    warnings,
    removed_edges: removed,
  };
}

/** Grafo limpio con `data` en snake_case. */
export function normalizeGraph(graph: any): FlowGraph {
  const { graph: clean } = sanitizeGraph(graph);
  const nodes: FlowNode[] = clean.nodes.map((node: any) => {
    const output: FlowNode = {
      id: node.id,
      type: nodeType(node),
      position: { x: Number(node.position?.x ?? 0), y: Number(node.position?.y ?? 0) },
      data: normalizeNodeData(node),
    };
    for (const key of STRUCTURAL_NODE_KEYS) if (node[key] !== undefined && node[key] !== null) output[key] = node[key];
    return output;
  });
  const edges: FlowEdge[] = clean.edges.map((edge: any) => {
    const output: FlowEdge = {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: edge.type || 'smoothstep',
      label: edgeLabel(edge),
      data: {
        action_id: edgeActionId(edge),
        target_message_key: edgeTargetMessageKey(edge),
        target_node_id: first(edge?.data?.target_node_id, edge?.data?.targetNodeId),
      },
    };
    if (str(edge.sourceHandle)) output.sourceHandle = edge.sourceHandle;
    if (str(edge.targetHandle)) output.targetHandle = edge.targetHandle;
    for (const key of STRUCTURAL_EDGE_KEYS) if (edge[key] !== undefined && edge[key] !== null) output[key] = edge[key];
    return output;
  });
  return { nodes, edges, viewport: clean.viewport ?? { x: 0, y: 0, zoom: 1 } };
}

/** Un automessage sin salidas termina el flujo (`ends_flow: true`) salvo que diga lo contrario. */
export function markTerminalNodes(graph: FlowGraph): FlowGraph {
  const outgoing = new Set(graph.edges.map((edge) => edge.source));
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (nodeType(node) !== NODE_TYPES.AUTOMESSAGE) return node;
      const ends = node.data?.ends_flow !== undefined ? Boolean(node.data.ends_flow) : !outgoing.has(node.id);
      return { ...node, data: { ...node.data, ends_flow: ends } };
    }),
  };
}

/** Lo que se guarda: limpio, normalizado y con los terminales marcados. */
export function prepareGraphForSave(graph: any): { graph: FlowGraph; warnings: string[]; removed_edges: RemovedEdge[] } {
  const { warnings, removed_edges } = sanitizeGraph(graph);
  return { graph: markTerminalNodes(normalizeGraph(graph)), warnings, removed_edges };
}

interface GraphIndex {
  graph: FlowGraph;
  byId: Map<string, FlowNode>;
  bySource: Map<string, FlowEdge[]>;
}

const indexCache = new WeakMap<object, GraphIndex>();

function indexOf(graph: FlowGraph): GraphIndex {
  const cached = indexCache.get(graph);
  if (cached) return cached;
  const normalized = normalizeGraph(graph);
  const byId = new Map(normalized.nodes.map((node) => [node.id, node]));
  const bySource = new Map<string, FlowEdge[]>();
  for (const edge of normalized.edges) {
    const list = bySource.get(edge.source) ?? [];
    list.push(edge);
    bySource.set(edge.source, list);
  }
  const index = { graph: normalized, byId, bySource };
  indexCache.set(graph, index);
  return index;
}

/** Primer automessage alcanzable desde un nodo (un botón o una rama de condición llevan a un mensaje). */
export function automessageNodeFrom(graph: FlowGraph, startId: string | null, visited = new Set<string>()): FlowNode | null {
  if (!startId || visited.has(startId)) return null;
  visited.add(startId);
  const { byId, bySource } = indexOf(graph);
  const node = byId.get(startId);
  if (!node) return null;
  if (nodeType(node) === NODE_TYPES.AUTOMESSAGE) return nodeMessageKey(node) ? node : null;
  for (const edge of bySource.get(startId) ?? []) {
    const found = automessageNodeFrom(graph, edge.target, visited);
    if (found) return found;
  }
  return null;
}

export function automessageKeyFrom(graph: FlowGraph, startId: string | null): string | null {
  return nodeMessageKey(automessageNodeFrom(graph, startId) ?? undefined);
}

/** Todos los cuadros que envían ese mensaje: el mismo mensaje puede estar en varias ramas (la cédula en pago y en soporte). */
export function automessageNodes(graph: FlowGraph, messageKey: string | null): FlowNode[] {
  if (!messageKey) return [];
  return indexOf(graph).graph.nodes.filter((node) => nodeType(node) === NODE_TYPES.AUTOMESSAGE && nodeMessageKey(node) === messageKey);
}

/**
 * Cuadro en que queda el cliente al llegar a `node`. Una copia sin salidas (la solicitud de cédula repetida para volver
 * después del error) equivale al cuadro con condición o botones del que viene: el más cercano en el grafo, para no
 * pasar de la rama de soporte a la de pago.
 */
export function stepNode(graph: FlowGraph, node: FlowNode): FlowNode {
  if (edgesFrom(graph, node.id).length > 0) return node;
  const copies = automessageNodes(graph, nodeMessageKey(node)).filter(
    (item) => item.id !== node.id && (conditionAfter(graph, item.id) || buttonsOf(graph, item.id).length > 0),
  );
  let best: FlowNode | null = null;
  let shortest = Infinity;
  for (const copy of copies) {
    const steps = distance(graph, copy.id, node.id);
    if (steps < shortest) {
      best = copy;
      shortest = steps;
    }
  }
  return best ?? copies[0] ?? node;
}

/** Pasos entre dos cuadros siguiendo las flechas; Infinity si no se llega. */
function distance(graph: FlowGraph, from: string, to: string): number {
  const seen = new Set([from]);
  let level = [from];
  for (let steps = 0; level.length > 0; steps++) {
    if (level.includes(to)) return steps;
    const next: string[] = [];
    for (const id of level) {
      for (const edge of edgesFrom(graph, id)) {
        if (seen.has(edge.target)) continue;
        seen.add(edge.target);
        next.push(edge.target);
      }
    }
    level = next;
  }
  return Infinity;
}

export interface FlowButton {
  node_id: string;
  action_id: string;
  title: string;
  target_message_key: string | null;
}

export function buttonsOf(graph: FlowGraph, automessageNodeId: string): FlowButton[] {
  const { byId, bySource } = indexOf(graph);
  return (bySource.get(automessageNodeId) ?? [])
    .map((edge) => byId.get(edge.target))
    .filter((node): node is FlowNode => Boolean(node) && nodeType(node) === NODE_TYPES.BUTTON)
    .map((node) => ({
      node_id: node.id,
      action_id: buttonActionId(node) ?? '',
      title: buttonTitle(node),
      target_message_key: automessageKeyFrom(graph, node.id),
    }))
    .filter((button) => button.action_id && button.title);
}

/** Botón del grafo con ese identificador que no lleva a ningún mensaje: abre otro flujo según su título. */
export function looseButton(graph: FlowGraph, actionId: string): string | null {
  const buttons = indexOf(graph).graph.nodes.filter((node) => nodeType(node) === NODE_TYPES.BUTTON && buttonActionId(node) === actionId);
  // Con que una copia del botón esté conectada, manda la flecha.
  if (buttons.length === 0 || buttons.some((node) => automessageKeyFrom(graph, node.id))) return null;
  return buttonTitle(buttons[0]) || null;
}

export interface ConditionRule {
  node_id: string;
  condition_type: string | null;
  min: number | null;
  max: number | null;
  input_key: string | null;
}

/** La condición de ese cuadro, o null si el cuadro no es una condición. */
export function conditionRule(graph: FlowGraph, nodeId: string): ConditionRule | null {
  const node = indexOf(graph).byId.get(nodeId);
  if (!node || nodeType(node) !== NODE_TYPES.CONDITION) return null;
  return {
    node_id: node.id,
    condition_type: conditionType(node),
    min: limit(node.data?.min),
    max: limit(node.data?.max),
    input_key: first(node.data?.input_key),
  };
}

export function conditionAfter(graph: FlowGraph, automessageNodeId: string): ConditionRule | null {
  const { byId, bySource } = indexOf(graph);
  for (const edge of bySource.get(automessageNodeId) ?? []) {
    const rule = byId.has(edge.target) ? conditionRule(graph, edge.target) : null;
    if (rule) return rule;
  }
  return null;
}

export function edgesFrom(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return indexOf(graph).bySource.get(nodeId) ?? [];
}

export function findAutomessageNode(graph: FlowGraph, messageKey: string | null): FlowNode | null {
  if (!messageKey) return null;
  return indexOf(graph).graph.nodes.find((node) => nodeType(node) === NODE_TYPES.AUTOMESSAGE && nodeMessageKey(node) === messageKey) ?? null;
}

/**
 * Si el automessage tiene una sola salida automática a otro automessage (sin botones, sin condición y
 * sin action_id) devuelve ese cuadro. Sirve para cadenas tipo error → volver al listado.
 * No aplica si el nodo espera respuesta del cliente (`expects_user_input`).
 */
export function autoContinueNode(graph: FlowGraph, automessageNodeId: string): FlowNode | null {
  const { byId, bySource } = indexOf(graph);
  const source = byId.get(automessageNodeId);
  if (!source || nodeType(source) !== NODE_TYPES.AUTOMESSAGE) return null;
  if (source.data?.expects_user_input === true) return null;
  if (buttonsOf(graph, automessageNodeId).length > 0) return null;
  if (conditionAfter(graph, automessageNodeId)) return null;
  const targets: FlowNode[] = [];
  for (const edge of bySource.get(automessageNodeId) ?? []) {
    if (edgeActionId(edge)) continue;
    const target = byId.get(edge.target);
    if (target && nodeMessageKey(target)) targets.push(target);
  }
  return targets.length === 1 ? targets[0] : null;
}

/**
 * Siguiente automessage unido directo (sin botón ni condición). El cliente escribe y después se envía ese
 * mensaje: bienvenida de soporte → problema → solicitud de cédula.
 */
export function textContinueNode(graph: FlowGraph, automessageNodeId: string): FlowNode | null {
  const { byId, bySource } = indexOf(graph);
  const source = byId.get(automessageNodeId);
  if (!source || nodeType(source) !== NODE_TYPES.AUTOMESSAGE) return null;
  if (conditionAfter(graph, automessageNodeId)) return null;
  const targets: FlowNode[] = [];
  for (const edge of bySource.get(automessageNodeId) ?? []) {
    if (edgeActionId(edge)) continue;
    const target = byId.get(edge.target);
    if (target && nodeMessageKey(target)) targets.push(target);
  }
  return targets.length === 1 ? targets[0] : null;
}

export interface GraphValidation {
  valid: boolean;
  errors: string[];
  message_keys: string[];
}

/** Valida estructura. Que existan los mensajes automáticos lo revisa el servicio contra Mongo. */
export function validateGraph(graph: FlowGraph, entryMessageKey: string): GraphValidation {
  const errors: string[] = [];
  const keys = new Set<string>();
  if (graph.nodes.length === 0) {
    return { valid: false, errors: ['El flujo debe tener al menos un nodo'], message_keys: [] };
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const node of graph.nodes) {
    const type = nodeType(node);
    if (type === NODE_TYPES.AUTOMESSAGE) {
      const key = nodeMessageKey(node);
      if (!key) errors.push(`El nodo ${node.id} (automessage) debe tener data.message_key`);
      else keys.add(key);
    } else if (type === NODE_TYPES.BUTTON) {
      if (!buttonActionId(node)) errors.push(`El nodo ${node.id} (button) debe tener data.action_id`);
      if (!buttonTitle(node)) errors.push(`El nodo ${node.id} (button) debe tener data.title o data.label`);
    } else if (type === NODE_TYPES.CONDITION) {
      if (!conditionType(node)) errors.push(`El nodo ${node.id} (condition) debe tener data.condition_type`);
      else if (['numero_rango', 'number_range'].includes(conditionType(node)!)) {
        const min = limit(node.data?.min);
        const max = limit(node.data?.max);
        if (min === null || max === null) errors.push(`La condición "${node.data?.label || node.id}" debe tener el número mínimo y el máximo`);
        else if (min > max) errors.push(`En la condición "${node.data?.label || node.id}" el mínimo no puede ser mayor que el máximo`);
      }
    }
  }
  if (!graph.nodes.some((node) => nodeType(node) === NODE_TYPES.AUTOMESSAGE && nodeMessageKey(node) === entryMessageKey)) {
    errors.push(`entry_message_key "${entryMessageKey}" no coincide con ningún nodo automessage del grafo`);
  }
  for (const edge of graph.edges) {
    const source = byId.get(edge.source);
    if (source && nodeType(source) === NODE_TYPES.CONDITION && !str(edge.sourceHandle)) {
      errors.push(`Arista ${edge.id}: las salidas de condition deben indicar sourceHandle ("si" / "no")`);
    }
  }
  return { valid: errors.length === 0, errors, message_keys: [...keys] };
}

/** Mensajes unidos a más de una condición: solo se evalúa la primera, así que la otra rama nunca se usa. */
export function ambiguousConditions(graph: FlowGraph): string[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  return graph.nodes
    .filter((node) => nodeType(node) === NODE_TYPES.AUTOMESSAGE)
    .filter((node) => graph.edges.filter((edge) => edge.source === node.id && nodeType(byId.get(edge.target)) === NODE_TYPES.CONDITION).length > 1)
    .map((node) => `"${node.data?.label || nodeMessageKey(node)}" está unido a dos condiciones y solo se usa la primera: pon una copia del mensaje en cada rama`);
}

/** Botones del grafo por message_key (lo que se guarda en `auto_messages.actions`, máximo 3). */
export function actionsByMessageKey(graph: FlowGraph): Map<string, { type: string; id: string; title: string; target_message_key: string | null }[]> {
  const normalized = normalizeGraph(graph);
  const byId = new Map(normalized.nodes.map((node) => [node.id, node]));
  const result = new Map<string, Map<string, { type: string; id: string; title: string; target_message_key: string | null }>>();
  const add = (key: string | null, action: { id: string; title: string; target_message_key: string | null }) => {
    if (!key || !action.id) return;
    const actions = result.get(key) ?? new Map();
    actions.set(action.id, { type: 'reply', ...action });
    result.set(key, actions);
  };
  for (const node of normalized.nodes) {
    if (nodeType(node) !== NODE_TYPES.AUTOMESSAGE) continue;
    for (const button of buttonsOf(normalized, node.id)) {
      add(nodeMessageKey(node), { id: button.action_id, title: button.title, target_message_key: button.target_message_key });
    }
  }
  // Compatibilidad: arista directa automessage → automessage con action_id.
  for (const edge of normalized.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const actionId = edgeActionId(edge);
    if (!source || !target || !actionId) continue;
    if (nodeType(source) !== NODE_TYPES.AUTOMESSAGE || nodeType(target) !== NODE_TYPES.AUTOMESSAGE) continue;
    add(nodeMessageKey(source), { id: actionId, title: edgeLabel(edge) ?? actionId, target_message_key: nodeMessageKey(target) });
  }
  return new Map([...result].map(([key, actions]) => [key, [...actions.values()].slice(0, 3)]));
}

/** Completa en cada arista el nodo y el message_key destino. */
export function enrichEdges(graph: FlowGraph): FlowGraph {
  return {
    ...graph,
    edges: graph.edges.map((edge) => ({
      ...edge,
      data: {
        action_id: edgeActionId(edge),
        target_node_id: edge.target,
        target_message_key: automessageKeyFrom(graph, edge.target),
      },
    })),
  };
}

/** Props directas para `<ReactFlow />` con vista previa de cada mensaje. */
export function toReactFlow(graph: FlowGraph, messages: Map<string, { title?: string; icon?: string | null; content?: string }>): FlowGraph {
  const normalized = normalizeGraph(graph);
  return {
    nodes: normalized.nodes.map((node) => {
      const type = nodeType(node);
      if (type === NODE_TYPES.BUTTON) {
        return { ...node, data: { ...node.data, target_message_key: automessageKeyFrom(normalized, node.id) } };
      }
      if (type === NODE_TYPES.CONDITION) {
        const branches = edgesFrom(normalized, node.id).map((edge) => ({
          handle: edge.sourceHandle || 'default',
          label: edge.label || edge.sourceHandle || '',
          target_message_key: automessageKeyFrom(normalized, edge.target),
        }));
        return { ...node, data: { ...node.data, branches } };
      }
      const message = messages.get(node.data.message_key);
      const buttons = buttonsOf(normalized, node.id);
      const ends = node.data?.ends_flow ?? false;
      return {
        ...node,
        data: {
          ...node.data,
          ends_flow: ends,
          is_terminal: ends,
          label: node.data.label || message?.title || node.data.message_key,
          icon: node.data.icon || message?.icon || null,
          content_preview: node.data.content_preview || message?.content?.slice(0, 120) || '',
          buttons,
        },
      };
    }),
    edges: normalized.edges.map((edge) => ({ ...edge, label: edge.label || edge.data?.action_id || edge.sourceHandle || '' })),
    viewport: normalized.viewport,
  };
}
