import { Inject, Injectable, Logger } from '@nestjs/common';
import { normalizeText } from '../common/text';
import { APP_CONFIG, AppConfig } from '../config/env';
import { AutoMessagesService } from '../auto-messages/auto-messages.service';
import { BOT_SENDER, ConversationsService, ConversationSummary } from '../conversations/conversations.service';
import type { FlowDoc, FlowGraph, FlowNode, FlowUserStateDoc, MessageDoc, ProductDoc } from '../database/documents';
import { MongoService } from '../database/mongo.service';
import { FlowUserStatesService } from '../flows/flow-user-states.service';
import { FlowsService } from '../flows/flows.service';
import {
  autoContinueKey,
  automessageKeyFrom,
  buttonsOf,
  conditionAfter,
  edgesFrom,
  findAutomessageNode,
  nodeMessageKey,
  nodeType,
  NODE_TYPES,
  normalizeGraph,
  textContinueKey,
} from '../flows/flow-graph';
import { buildReplyButtons, MetaClient } from '../integrations/meta.client';
import { ProductsService } from '../products/products.service';
import { AUTO_MESSAGE_KEYS } from './auto-message-keys';
import {
  evaluateCondition,
  extractIdentification,
  extractPlanNumber,
  isOnlyIdentification,
  matchesRegexKey,
  normalizeConditionType,
  planLabel,
} from './bot-helpers';
import { ChatScheduleService } from './chat-schedule.service';
import { ComboPayService } from './combopay.service';

const CLIENT_NOT_FOUND =
  'No encontramos facturas pendientes con esa cédula. Verifica el número e inténtalo de nuevo, o espera a un asesor.';
const GENERAL_ERROR = 'Ocurrió un error al procesar tu solicitud. Un asesor te atenderá en breve.';
const PAY_BUTTON_TITLE = 'Paga tu factura aquí';
/** WhatsApp puede descartar el segundo mensaje si va pegado al primero. */
const CHAIN_DELAY_MS = 600;

interface Transition {
  via: 'button' | 'condition' | 'text';
  target_message_key: string;
  action_id?: string;
  condition_type?: string | null;
  passed?: boolean;
  /** Clave del dato que escribió el cliente antes de pasar al siguiente mensaje. */
  input_key?: string | null;
}

export interface BotResult {
  handled: boolean;
  step?: string;
  steps: string[];
  via?: string;
  started?: boolean;
}

export interface BotInput {
  conversation: ConversationSummary;
  /** Número por el que escribió el cliente: el bot responde por ese mismo número. */
  product: ProductDoc;
  content: string;
  action_id: string | null;
}

/**
 * Semi-agente de respuestas automáticas: fuera de horario manda la ausencia; en horario arranca el flujo
 * cuyo regex_key coincide con el mensaje y avanza por botones o condiciones del grafo. El paso
 * `link_pago_generado` busca las facturas de ComboPay por cédula y responde con los links de pago.
 */
@Injectable()
export class BotService {
  private readonly log = new Logger(BotService.name);

  constructor(
    private readonly mongo: MongoService,
    private readonly conversations: ConversationsService,
    private readonly flows: FlowsService,
    private readonly states: FlowUserStatesService,
    private readonly messages: AutoMessagesService,
    private readonly schedule: ChatScheduleService,
    private readonly combopay: ComboPayService,
    private readonly meta: MetaClient,
    private readonly products: ProductsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get enabled(): boolean {
    return this.config.chat.bot_enabled && this.meta.configured;
  }

  /** BOT_ENABLED apaga el bot en todos los números; cada producto lo activa o no con `bot_enabled`. */
  enabledFor(product: ProductDoc | null): boolean {
    return this.enabled && Boolean(product?.bot_enabled);
  }

  async handle({ conversation, product, content, action_id }: BotInput): Promise<BotResult> {
    const open = this.schedule.isOpen();
    const history = await this.history(conversation);
    const waId = conversation.phone;
    const state = await this.states.find(waId, product._id);
    const lastBotKey = state?.current_message_key || lastBotMessageKey(history);

    // El cliente pide un asesor ("asesor") mientras sigue en un flujo: el flujo se finaliza y el bot deja de
    // responderle hasta que arranque otro flujo. Luego se sigue con la ausencia si está fuera de horario.
    const advisorClosed = !action_id && mentionsAdvisor(content) ? await this.closeForAdvisor(conversation, state, lastBotKey) : false;

    if (!open && !history.some((message) => !message.sender?.is_client && message.bot_key === AUTO_MESSAGE_KEYS.ABSENCE)) {
      await this.sendAutoMessage(conversation, AUTO_MESSAGE_KEYS.ABSENCE);
      return { handled: true, step: AUTO_MESSAGE_KEYS.ABSENCE, steps: [AUTO_MESSAGE_KEYS.ABSENCE] };
    }
    if (advisorClosed) return { handled: true, steps: [], via: 'advisor' };

    const flow = await this.flowFor(state, product);
    // Un flujo cerrado (el cliente pidió asesor) no sigue avanzando aunque el historial tenga mensajes del bot.
    const inFlow =
      Boolean(flow?.graph) &&
      state?.status !== 'closed' &&
      (Boolean(state?.current_message_key && (state.status === 'active' || state.status === 'waiting_agent')) ||
        Boolean(lastBotKey && lastBotKey !== AUTO_MESSAGE_KEYS.ABSENCE));
    // Si quedó atascado en un error_* sin salida automática, se evalúa desde el siguiente mensaje del grafo.
    const recovery = flow?.graph && lastBotKey?.startsWith('error_') ? autoContinueChain(flow.graph, lastBotKey)[0] ?? null : null;
    const current = recovery || lastBotKey || flow?.entry_message_key || '';

    // Primero se sigue el paso en curso (el problema de soporte no debe reabrir el menú).
    if (flow?.graph && inFlow && (lastBotKey || action_id)) {
      const transition = resolveTransition(flow.graph, current, content, action_id);
      if (transition?.via === 'condition' && !transition.passed) {
        // Queda en el log qué escribió el cliente cuando no pasa la validación (cédula, número de plan…).
        this.log.log(`Condición "${transition.condition_type}" no se cumplió en "${current}" (${waId}): ${JSON.stringify(content.slice(0, 60))}`);
      }
      if (transition) return this.apply(flow, transition, content, conversation, state);

      if (!action_id && (current === AUTO_MESSAGE_KEYS.PLAN_LIST || lastBotKey === AUTO_MESSAGE_KEYS.PLAN_LIST) && extractPlanNumber(content)) {
        return this.apply(
          flow,
          { via: 'condition', target_message_key: AUTO_MESSAGE_KEYS.REQUEST_PLAN_ADDRESS, condition_type: 'plan_number_1_10', passed: true },
          content,
          conversation,
          state,
        );
      }
      // Después de pedir barrio y dirección, cualquier texto libre se toma como la dirección para cobertura.
      if (
        !action_id &&
        lastBotKey === AUTO_MESSAGE_KEYS.REQUEST_PLAN_ADDRESS &&
        content.trim() &&
        !extractPlanNumber(content) &&
        !isOnlyIdentification(content)
      ) {
        return this.apply(
          flow,
          { via: 'condition', target_message_key: AUTO_MESSAGE_KEYS.COVERAGE_ADVISOR_CONTACT, condition_type: 'address_provided', passed: true },
          content,
          conversation,
          state,
        );
      }
    }

    // Arranque: el primer flujo activo cuyo regex coincide (los distintos al principal van primero).
    // Si el producto tiene un flujo propio, solo ese puede arrancar en su número.
    if (!action_id && open) {
      const candidates = product.flow_key ? [await this.flows.activeByKey(product.flow_key)].filter((item): item is FlowDoc => Boolean(item)) : await this.flows.activeFlows();
      for (const candidate of candidates) {
        if (candidate.graph && matchesRegexKey(content, candidate.regex_key)) {
          return this.start(candidate, conversation, history);
        }
      }
    }
    return { handled: false, steps: [] };
  }

  /**
   * Finaliza el flujo en curso cuando el cliente escribe "asesor". Solo aplica si sigue en un paso del flujo: estado
   * `active` o, sin estado guardado, un mensaje del bot en el historial. Si ya terminó (`waiting_agent`) o ya estaba
   * cerrado no hace nada. Devuelve si cerró el flujo.
   */
  private async closeForAdvisor(conversation: ConversationSummary, state: FlowUserStateDoc | null, lastBotKey: string | null): Promise<boolean> {
    const currentKey = state ? (state.status === 'active' ? state.current_message_key : null) : lastBotKey;
    if (!currentKey || currentKey === AUTO_MESSAGE_KEYS.ABSENCE) return false;
    await this.states.save({
      user_id: conversation.phone,
      product_id: conversation.product_id,
      conversation_id: conversation._id,
      flow_key: state?.flow_key ?? null,
      current_message_key: currentKey,
      variables: state?.variables ?? {},
      status: 'closed',
    });
    this.log.log(`Flujo finalizado para ${conversation.phone}: pidió asesor en "${currentKey}"`);
    return true;
  }

  private async start(flow: FlowDoc, conversation: ConversationSummary, history: MessageDoc[]): Promise<BotResult> {
    const entry = resolveEntryMessage(flow);
    // Flujo de una sola respuesta (p. ej. audio_no_soportado): responde sin mover al cliente del paso en que iba
    // y no repite la respuesta si fue lo último que mandó el bot.
    if (isOneShot(flow.graph, entry)) {
      const lastBot = [...history].reverse().find((message) => message.type !== 'redirection' && !message.sender?.is_client);
      if (lastBot?.bot_key === entry) return { handled: false, steps: [] };
      await this.sendFlowMessage(flow.graph, conversation, entry, {});
      return { handled: true, step: entry, steps: [entry], started: true };
    }
    await this.states.save({
      user_id: conversation.phone,
      product_id: conversation.product_id,
      conversation_id: conversation._id,
      flow_key: flow.key,
      current_message_key: entry,
      variables: {},
      status: 'active',
    });
    await this.sendFlowMessage(flow.graph, conversation, entry, {});
    return { handled: true, step: entry, steps: [entry], started: true };
  }

  private async apply(flow: FlowDoc, transition: Transition, content: string, conversation: ConversationSummary, state: FlowUserStateDoc | null): Promise<BotResult> {
    const variables = transitionVariables(transition, content, state?.variables ?? {}, state?.current_message_key ?? null);
    const target = transition.target_message_key;

    if (target === AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED && (variables.identification || extractIdentification(content))) {
      const identification = String(variables.identification || extractIdentification(content));
      await this.states.save({
        user_id: conversation.phone,
        product_id: conversation.product_id,
        conversation_id: conversation._id,
        flow_key: flow.key,
        current_message_key: target,
        variables,
        status: 'active',
      });
      await this.paymentLinks(conversation, identification);
      return { handled: true, step: target, steps: [target], via: transition.via };
    }

    const chain = autoContinueChain(flow.graph, target);
    const finalKey = chain[chain.length - 1] ?? target;
    const terminal = isTerminal(flow.graph, target) || isTerminal(flow.graph, finalKey);
    if (target.startsWith('error_') && chain.length === 0) {
      this.log.warn(`"${target}" no tiene salida automática; el cliente puede quedar atascado. Conéctalo a otro mensaje sin botón.`);
    }
    await this.states.save({
      user_id: conversation.phone,
      product_id: conversation.product_id,
      conversation_id: conversation._id,
      flow_key: flow.key,
      current_message_key: finalKey,
      variables,
      status: terminal ? 'waiting_agent' : 'active',
    });
    const steps = [target];
    await this.sendFlowMessage(flow.graph, conversation, target, variables);
    for (const next of chain) {
      await new Promise((resolve) => setTimeout(resolve, CHAIN_DELAY_MS));
      await this.sendFlowMessage(flow.graph, conversation, next, variables);
      steps.push(next);
    }
    return { handled: true, step: finalKey, steps, via: transition.via };
  }

  private async paymentLinks(conversation: ConversationSummary, identification: string): Promise<void> {
    try {
      const result = await this.combopay.byIdentification(identification);
      if (!result) {
        await this.sendBotMessage(conversation, CLIENT_NOT_FOUND, null);
        return;
      }
      const links = this.combopay.paymentLinks(result.invoices);
      const numbers = links.map((link) => link.invoice_number);
      const first = result.invoices[0];
      const linksTitle = links.length > 1 ? 'Links de pago' : 'Link de pago';
      // Nombres en español (los de los mensajes guardados) y en inglés (los de versiones anteriores).
      const content = await this.messages.render(AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED, {
        nombre: first.name,
        name: first.name,
        cedula: result.identification,
        identification: result.identification,
        telefono: first.phone || 'N/A',
        phone: first.phone || 'N/A',
        titulo_links: linksTitle,
        links_title: linksTitle,
        links: numbers.length > 1 ? numbers.map((number, index) => `${index + 1}. ${number}`).join('\n') : numbers[0] ?? '',
      });
      const withUrl = links.filter((link): link is { invoice_number: string; url: string } => Boolean(link.url));
      if (withUrl.length === 0) {
        this.log.warn('COMBOPAY_BASE_URL no está configurado: el link de pago sale sin botón, solo con el número de factura.');
        await this.sendBotMessage(conversation, content, AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED);
        return;
      }
      // WhatsApp permite un solo botón de link por mensaje: con varias facturas va uno por factura.
      if (withUrl.length === 1) {
        await this.sendBotMessage(conversation, content, AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED, [], { title: PAY_BUTTON_TITLE, url: withUrl[0].url });
        return;
      }
      await this.sendBotMessage(conversation, content, AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED);
      for (const [index, link] of withUrl.entries()) {
        await new Promise((resolve) => setTimeout(resolve, CHAIN_DELAY_MS));
        await this.sendBotMessage(conversation, `Factura ${index + 1}: ${link.invoice_number}`, null, [], { title: PAY_BUTTON_TITLE, url: link.url });
      }
    } catch (error) {
      this.log.warn(`No se pudo generar el link de pago: ${error.message}`);
      await this.sendBotMessage(conversation, GENERAL_ERROR, null);
    }
  }

  private async sendAutoMessage(conversation: ConversationSummary, key: string, variables: Record<string, unknown> = {}): Promise<void> {
    await this.sendBotMessage(conversation, await this.messages.render(key, variables), key);
  }

  private async sendFlowMessage(graph: FlowGraph, conversation: ConversationSummary, key: string, variables: Record<string, unknown>): Promise<void> {
    const node = findAutomessageNode(graph, key);
    const actions = node ? buttonsOf(graph, node.id).map((button) => ({ id: button.action_id, title: button.title })) : [];
    await this.sendBotMessage(conversation, await this.messages.render(key, variables), key, actions);
  }

  /**
   * Envía por WhatsApp y guarda el mensaje del bot en la conversación. Con `link` sale con un botón
   * que abre esa URL (y se ignoran los botones de respuesta); si no, con botones de respuesta si hay.
   */
  async sendBotMessage(
    conversation: ConversationSummary,
    content: string,
    botKey: string | null,
    actions: { id: string; title: string }[] = [],
    link: { title: string; url: string } | null = null,
  ): Promise<void> {
    const from = await this.products.numberFor(conversation.product_id);
    if (link) {
      const wamid = await this.meta.sendCtaUrl(conversation.phone, content, link.title, link.url, from);
      await this.conversations.recordOutbound(conversation._id, {
        message_id: wamid,
        content: `${content}\n\n[${link.title}: ${link.url}]`,
        type: 'text',
        is_read: false,
        status: 'sent',
        timestamp: Date.now(),
        sender: BOT_SENDER,
        bot_key: botKey,
        actions: [{ type: 'url', id: 'pay_invoice', title: link.title, url: link.url }],
      }, 'bot');
      return;
    }
    const buttons = buildReplyButtons(actions);
    const wamid = buttons.length
      ? await this.meta.sendButtons(conversation.phone, content, buttons, from)
      : await this.meta.sendText(conversation.phone, content, from);
    const message: MessageDoc = {
      message_id: wamid,
      content: buttons.length ? `${content}\n\n[${buttons.map((button) => button.title).join(' | ')}]` : content,
      type: 'text',
      is_read: false,
      status: 'sent',
      timestamp: Date.now(),
      sender: BOT_SENDER,
      bot_key: botKey,
      actions: buttons.length ? buttons.map((button) => ({ type: 'reply', ...button })) : null,
    };
    await this.conversations.recordOutbound(conversation._id, message, 'bot');
  }

  private async flowFor(state: FlowUserStateDoc | null, product: ProductDoc): Promise<FlowDoc | null> {
    if (state?.flow_key) {
      const flow = await this.flows.activeByKey(state.flow_key);
      if (flow?.graph) return flow;
    }
    return this.flows.activeByKey(product.flow_key ?? null);
  }

  private async history(conversation: ConversationSummary): Promise<MessageDoc[]> {
    const doc = await this.mongo.conversations.findOne({ _id: conversation._id }, { projection: { messages: { $slice: -200 } } });
    return [...(doc?.messages ?? [])].sort((a, b) => a.timestamp - b.timestamp);
  }
}

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text) return text;
  }
  return null;
}

/** El cliente escribió la palabra "asesor" (o "asesora", "asesores"), sin importar tildes ni mayúsculas. */
export function mentionsAdvisor(content: string): boolean {
  return /\basesor(a|es|as)?\b/.test(normalizeText(content));
}

function lastBotMessageKey(history: MessageDoc[]): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.type === 'redirection') continue;
    // El aviso de audio (flujo de una sola respuesta) no es un paso del flujo: se sigue buscando el anterior.
    if (!message.sender?.is_client && message.bot_key === AUTO_MESSAGE_KEYS.AUDIO_NOT_SUPPORTED) continue;
    if (!message.sender?.is_client) return message.bot_key ?? null;
  }
  return null;
}

/** Un solo mensaje que termina el flujo, sin botones ni mensajes siguientes. */
function isOneShot(graph: FlowGraph, key: string): boolean {
  const node = findAutomessageNode(graph, key);
  return Boolean(node && isTerminal(graph, key) && edgesFrom(graph, node.id).length === 0);
}

function isTerminal(graph: FlowGraph, key: string): boolean {
  return Boolean(findAutomessageNode(graph, key)?.data?.ends_flow);
}

/** Cadena de saltos automáticos automessage → automessage (máximo 5). */
export function autoContinueChain(graph: FlowGraph, start: string, max = 5): string[] {
  const steps: string[] = [];
  const visited = new Set<string>();
  let current: string | null = start;
  for (let index = 0; index < max && current && !visited.has(current); index++) {
    visited.add(current);
    const node = findAutomessageNode(graph, current);
    if (!node) break;
    const next = autoContinueKey(graph, node.id);
    if (!next || visited.has(next)) break;
    steps.push(next);
    current = next;
  }
  return steps;
}

/** Mensaje de entrada: entry_message_key si tiene botones; si no, el primer mensaje con botones (el menú). */
export function resolveEntryMessage(flow: FlowDoc): string {
  const configured = flow.entry_message_key.trim();
  const node = findAutomessageNode(flow.graph, configured);
  if (node && buttonsOf(flow.graph, node.id).length > 0) return configured;
  const menu = normalizeGraph(flow.graph).nodes.find((item) => nodeType(item) === NODE_TYPES.AUTOMESSAGE && buttonsOf(flow.graph, item.id).length > 0);
  return (menu && nodeMessageKey(menu)) || configured;
}

/**
 * Siguiente paso desde el mensaje en curso. Si el mismo mensaje está varias veces en el grafo (p. ej. la solicitud de
 * cédula copiada para volver después del error), se prueba primero la copia que tiene condición o botones.
 */
export function resolveTransition(graph: FlowGraph, currentKey: string, content: string, actionId: string | null): Transition | null {
  const nodes = automessageNodes(graph, currentKey);
  const ordered = [
    ...nodes.filter((node) => conditionAfter(graph, node.id) || buttonsOf(graph, node.id).length > 0),
    ...nodes.filter((node) => !conditionAfter(graph, node.id) && buttonsOf(graph, node.id).length === 0),
  ];
  for (const node of ordered) {
    const transition = transitionFrom(graph, node, content, actionId);
    if (transition) return transition;
  }
  return null;
}

function automessageNodes(graph: FlowGraph, messageKey: string): FlowNode[] {
  return normalizeGraph(graph).nodes.filter((item) => nodeType(item) === NODE_TYPES.AUTOMESSAGE && nodeMessageKey(item) === messageKey);
}

function transitionFrom(graph: FlowGraph, node: FlowNode, content: string, actionId: string | null): Transition | null {
  if (actionId) {
    const target = buttonsOf(graph, node.id).find((button) => button.action_id === actionId)?.target_message_key;
    if (target) return { via: 'button', target_message_key: target, action_id: actionId };
  }
  const condition = conditionAfter(graph, node.id);
  if (!condition?.condition_type) {
    const next = content.trim() ? textContinueKey(graph, node.id) : null;
    if (!next) return null;
    const inputKey = firstText(node.data?.input_key, node.data?.inputKey);
    return { via: 'text', target_message_key: next, input_key: inputKey };
  }
  const passed = evaluateCondition(condition.condition_type, content);
  const handle = passed ? 'si' : 'no';
  const outgoing = edgesFrom(graph, condition.node_id);
  const branch = outgoing.find((edge) => edge.sourceHandle === handle) ?? outgoing.find((edge) => String(edge.label ?? '').toLowerCase() === handle);
  const target = branch ? automessageKeyFrom(graph, branch.target) : null;
  return target ? { via: 'condition', target_message_key: target, condition_type: condition.condition_type, passed } : null;
}

export function transitionVariables(transition: Transition, content: string, current: Record<string, unknown>, currentKey: string | null): Record<string, unknown> {
  const variables = { ...current };
  const condition = normalizeConditionType(transition.condition_type);
  const text = content.trim();
  if (transition.via === 'condition' && condition === 'plan_number_1_10') {
    const plan = extractPlanNumber(content);
    if (plan) {
      variables.plan_number = plan;
      variables.plan = planLabel(plan);
    }
  }
  if (transition.via === 'condition' && (condition === 'identification_valid' || condition === 'identification_digits')) {
    const identification = extractIdentification(content);
    if (identification) variables.identification = identification;
  }
  if (transition.via === 'text' && text) {
    variables.problema = text;
    variables.problem = text;
    if (transition.input_key) variables[transition.input_key] = text;
  }
  if (text && (currentKey === AUTO_MESSAGE_KEYS.REQUEST_PLAN_ADDRESS || transition.target_message_key === AUTO_MESSAGE_KEYS.COVERAGE_ADVISOR_CONTACT)) {
    variables.address = text;
    variables.direccion = text;
  }
  if (text && transition.target_message_key === AUTO_MESSAGE_KEYS.ADVISOR_REQUEST) {
    variables.problema = text;
  }
  return variables;
}
