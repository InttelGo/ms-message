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
  autoContinueNode,
  automessageNodeFrom,
  automessageNodes,
  buttonsOf,
  conditionAfter,
  conditionRule,
  looseButton,
  buttonActionId,
  edgesFrom,
  findAutomessageNode,
  nodeMessageKey,
  nodeType,
  NODE_TYPES,
  normalizeGraph,
  stepNode,
  textContinueNode,
} from '../flows/flow-graph';
import { buildReplyButtons, MetaClient } from '../integrations/meta.client';
import { ProductsService } from '../products/products.service';
import { AUTO_MESSAGE_KEYS } from './auto-message-keys';
import {
  extractIdentification,
  extractPlanNumber,
  isOnlyIdentification,
  matchesRegexKey,
  normalizeConditionType,
  planLabel,
} from './bot-helpers';
import { ChatScheduleService } from './chat-schedule.service';
import { ComboPayService } from './combopay.service';
import { ConditionEvaluator, ConditionUnavailable, evaluateText, Evaluator } from './condition-evaluator';

const CLIENT_NOT_FOUND =
  'No encontramos facturas pendientes con esa cédula. Verifica el número e inténtalo de nuevo, o espera a un asesor.';
const GENERAL_ERROR = 'Ocurrió un error al procesar tu solicitud. Un asesor te atenderá en breve.';
const LOOKUP_ERROR = '⚠️ Ahora no pudimos consultar tu cédula. Escríbela otra vez en unos minutos o escribe *asesor*.';
const PAY_BUTTON_TITLE = 'Paga tu factura aquí';
/** WhatsApp puede descartar el segundo mensaje si va pegado al primero. */
const CHAIN_DELAY_MS = 600;

interface Transition {
  via: 'button' | 'condition' | 'text';
  target_message_key: string;
  /** Cuadro exacto del grafo: el mismo mensaje puede estar en varias ramas. */
  target_node_id?: string | null;
  action_id?: string;
  condition_type?: string | null;
  passed?: boolean;
  /** Clave del dato que escribió el cliente antes de pasar al siguiente mensaje. */
  input_key?: string | null;
  /** Datos que dejaron las condiciones (nombre, cédula, número). */
  captured?: Record<string, unknown>;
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
  /** Último mensaje en proceso de cada cliente (por número de la empresa). */
  private readonly queues = new Map<string, Promise<unknown>>();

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
    private readonly conditions: ConditionEvaluator,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get enabled(): boolean {
    return this.config.chat.bot_enabled && this.meta.configured;
  }

  /** BOT_ENABLED apaga el bot en todos los números; cada producto lo activa o no con `bot_enabled`. */
  enabledFor(product: ProductDoc | null): boolean {
    return this.enabled && Boolean(product?.bot_enabled);
  }

  /**
   * Los mensajes de un mismo cliente se atienden en orden, uno a la vez: si llegan dos seguidos, el segundo ya ve el
   * paso en que lo dejó el primero y no arranca otro flujo ni repite el error.
   */
  handle(input: BotInput): Promise<BotResult> {
    const key = `${input.conversation.phone}:${input.product._id}`;
    const previous = this.queues.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => this.process(input));
    this.queues.set(key, current);
    const done = () => {
      if (this.queues.get(key) === current) this.queues.delete(key);
    };
    current.then(done, done);
    return current;
  }

  private async process({ conversation, product, content, action_id }: BotInput): Promise<BotResult> {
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

    // Un asesor le está escribiendo: lo que el cliente conteste es para el asesor. El bot no arranca el menú
    // ("buenos días") ni mueve el flujo con texto libre; un botón sí, porque es una elección explícita.
    if (!action_id && advisorAttending(history, Date.now(), this.config.chat.advisor_silence_minutes)) {
      this.log.log(`Bot en silencio para ${waId}: un asesor está atendiendo la conversación`);
      return { handled: false, steps: [], via: 'advisor_attending' };
    }

    const flow = await this.flowFor(state, product);
    // Un flujo cerrado (el cliente pidió asesor) no sigue avanzando aunque el historial tenga mensajes del bot.
    const inFlow =
      Boolean(flow?.graph) &&
      state?.status !== 'closed' &&
      (Boolean(state?.current_message_key && (state.status === 'active' || state.status === 'waiting_agent')) ||
        Boolean(lastBotKey && lastBotKey !== AUTO_MESSAGE_KEYS.ABSENCE));
    // Si quedó atascado en un error_* sin salida automática, se evalúa desde el siguiente mensaje del grafo.
    const lastNode = flow?.graph ? currentNode(flow.graph, state, lastBotKey) : null;
    const recovery = flow?.graph && lastNode && lastBotKey?.startsWith('error_') ? autoContinueChain(flow.graph, lastNode)[0] ?? null : null;
    const current = nodeMessageKey(recovery ?? undefined) || lastBotKey || flow?.entry_message_key || '';
    const currentNodeId = recovery?.id ?? (state?.current_node_id ? lastNode?.id : null) ?? null;

    // Un botón sin flecha abre otro flujo. Va antes que el paso en curso: el cliente puede tocar el menú de más arriba
    // mientras se le pide la cédula, y el título del botón no es una cédula mal escrita.
    if (action_id && open) {
      const target = await this.flowOfButton(action_id, flow, product);
      if (target) return this.start(target, conversation, history);
    }

    // Primero se sigue el paso en curso (el problema de soporte no debe reabrir el menú).
    if (flow?.graph && inFlow && (lastBotKey || action_id)) {
      let transition: Transition | null;
      try {
        transition = await resolveTransition(flow.graph, current, content, action_id, currentNodeId, this.conditions.evaluate);
      } catch (error) {
        if (!(error instanceof ConditionUnavailable)) throw error;
        // Sin respuesta no se sabe si la cédula existe: se avisa y el cliente sigue en el mismo paso.
        this.log.warn(`No se pudo consultar la cédula en "${current}" (${waId}): ${error.message}`);
        await this.sendBotMessage(conversation, LOOKUP_ERROR, null);
        return { handled: true, step: current, steps: [], via: 'condition' };
      }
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
    // Si el producto tiene un flujo propio, solo ese puede arrancar en su número; si no, los de ese producto y los de todos.
    if (!action_id && open) {
      const own = product.flow_key ? await this.flows.activeByKey(product.flow_key, product._id) : null;
      const candidates = own ? [own] : await this.flows.activeFlows(product._id);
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
      current_node_id: state?.current_node_id ?? null,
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
      current_node_id: stepFor(flow.graph, entry)?.id ?? null,
      variables: {},
      status: 'active',
    });
    await this.sendFlowMessage(flow.graph, conversation, entry, {});
    return { handled: true, step: entry, steps: [entry], started: true };
  }

  private async apply(flow: FlowDoc, transition: Transition, content: string, conversation: ConversationSummary, state: FlowUserStateDoc | null): Promise<BotResult> {
    const variables = transitionVariables(transition, content, state?.variables ?? {}, state?.current_message_key ?? null);
    const target = transition.target_message_key;
    const targetNode = stepFor(flow.graph, target, transition.target_node_id);

    if (target === AUTO_MESSAGE_KEYS.PAYMENT_LINK_GENERATED && (variables.identification || extractIdentification(content))) {
      const identification = String(variables.identification || extractIdentification(content));
      await this.states.save({
        user_id: conversation.phone,
        product_id: conversation.product_id,
        conversation_id: conversation._id,
        flow_key: flow.key,
        current_message_key: target,
        current_node_id: targetNode?.id ?? null,
        variables,
        status: 'active',
      });
      await this.paymentLinks(conversation, identification);
      return { handled: true, step: target, steps: [target], via: transition.via };
    }

    const chain = targetNode ? autoContinueChain(flow.graph, targetNode) : [];
    const finalNode = chain[chain.length - 1] ?? targetNode;
    const finalKey = nodeMessageKey(finalNode ?? undefined) ?? target;
    const terminal = Boolean(targetNode?.data?.ends_flow || finalNode?.data?.ends_flow);
    if (target.startsWith('error_') && chain.length === 0) {
      this.log.warn(`"${target}" no tiene salida automática; el cliente puede quedar atascado. Conéctalo a otro mensaje sin botón.`);
    }
    await this.states.save({
      user_id: conversation.phone,
      product_id: conversation.product_id,
      conversation_id: conversation._id,
      flow_key: flow.key,
      current_message_key: finalKey,
      current_node_id: finalNode?.id ?? null,
      variables,
      status: terminal ? 'waiting_agent' : 'active',
    });
    const steps = [target];
    await this.sendFlowMessage(flow.graph, conversation, target, variables, targetNode);
    for (const next of chain) {
      await new Promise((resolve) => setTimeout(resolve, CHAIN_DELAY_MS));
      const key = nodeMessageKey(next)!;
      await this.sendFlowMessage(flow.graph, conversation, key, variables, next);
      steps.push(key);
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

  private async sendFlowMessage(graph: FlowGraph, conversation: ConversationSummary, key: string, variables: Record<string, unknown>, node = stepFor(graph, key)): Promise<void> {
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

  /**
   * Flujo que abre un botón sin flecha de salida: el activo en ese número cuyas palabras clave coinciden con el título.
   * El botón se busca primero en el flujo del cliente. Los de plantillas de campañas no están en ningún flujo y no abren nada.
   */
  private async flowOfButton(actionId: string, current: FlowDoc | null, product: ProductDoc): Promise<FlowDoc | null> {
    const flows = await this.flows.activeFlows(product._id);
    const owner = [...(current ? [current] : []), ...flows].find((flow) => flow.graph?.nodes.some((node) => buttonActionId(node) === actionId));
    const title = owner ? looseButton(owner.graph, actionId) : null;
    if (!owner || !title) return null;
    return flows.find((flow) => flow.graph && flow.key !== owner.key && matchesRegexKey(title, flow.regex_key)) ?? null;
  }

  private async flowFor(state: FlowUserStateDoc | null, product: ProductDoc): Promise<FlowDoc | null> {
    if (state?.flow_key) {
      const flow = await this.flows.activeByKey(state.flow_key, product._id);
      if (flow?.graph) return flow;
    }
    const own = product.flow_key ? await this.flows.activeByKey(product.flow_key, product._id) : null;
    return own ?? this.flows.activeByKey(null, product._id);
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

/**
 * Un asesor está atendiendo: el último mensaje que no es del cliente lo escribió una persona (no el bot, ni una
 * campaña, ni una plantilla) hace menos de `minutes`. Si el bot habló después (p. ej. el cliente tocó un botón), no.
 */
export function advisorAttending(history: MessageDoc[], now: number, minutes: number): boolean {
  if (minutes <= 0) return false;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message.type === 'redirection' || message.sender?.is_client) continue;
    const id = String(message.sender?.id ?? '');
    const byPerson = Boolean(id) && id !== BOT_SENDER.id && id !== 'campaign' && message.type !== 'template' && !message.bot_key;
    if (!byPerson) return false;
    return now - Number(message.timestamp) < minutes * 60_000;
  }
  return false;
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

/** Cuadro donde va el cliente: el que se guardó o, en estados viejos (o si se borró del grafo), el primero con ese mensaje. */
function currentNode(graph: FlowGraph, state: FlowUserStateDoc | null, key: string | null): FlowNode | null {
  return stepFor(graph, key, state?.current_node_id);
}

function stepFor(graph: FlowGraph, key: string | null, nodeId?: string | null): FlowNode | null {
  const nodes = automessageNodes(graph, key);
  const node = nodes.find((item) => item.id === nodeId) ?? nodes[0];
  return node ? stepNode(graph, node) : null;
}

/** Cadena de saltos automáticos automessage → automessage (máximo 5), sin repetir mensajes. */
export function autoContinueChain(graph: FlowGraph, start: FlowNode, max = 5): FlowNode[] {
  const steps: FlowNode[] = [];
  const visited = new Set([nodeMessageKey(start)]);
  let current = start;
  while (steps.length < max) {
    const next = autoContinueNode(graph, current.id);
    if (!next || visited.has(nodeMessageKey(next))) break;
    current = stepNode(graph, next);
    visited.add(nodeMessageKey(current));
    steps.push(current);
  }
  return steps;
}

/** Mensaje de entrada: entry_message_key si tiene botones o le pide un dato al cliente; si no, el primer mensaje con botones (el menú). */
export function resolveEntryMessage(flow: FlowDoc): string {
  const configured = flow.entry_message_key.trim();
  const node = findAutomessageNode(flow.graph, configured);
  if (node && (buttonsOf(flow.graph, node.id).length > 0 || conditionAfter(flow.graph, node.id) || node.data?.expects_user_input)) return configured;
  const menu = normalizeGraph(flow.graph).nodes.find((item) => nodeType(item) === NODE_TYPES.AUTOMESSAGE && buttonsOf(flow.graph, item.id).length > 0);
  return (menu && nodeMessageKey(menu)) || configured;
}

/**
 * Siguiente paso desde el mensaje en curso. Con `nodeId` solo se mira ese cuadro: si la cédula se pide en pago y en
 * soporte, cada rama usa su propia validación y su propio error. Sin él (estados viejos) se prueba primero la copia que
 * tiene condición o botones.
 */
export async function resolveTransition(
  graph: FlowGraph,
  currentKey: string,
  content: string,
  actionId: string | null,
  nodeId: string | null = null,
  evaluate: Evaluator = evaluateText,
): Promise<Transition | null> {
  const nodes = automessageNodes(graph, currentKey);
  const exact = nodes.find((node) => node.id === nodeId);
  if (exact) {
    const transition = await transitionFrom(graph, stepNode(graph, exact), content, actionId, evaluate);
    // Un botón de un mensaje anterior (de otra copia) sí puede seguir desde su cuadro; el texto libre no.
    if (transition || !actionId) return transition;
  }
  const ordered = [
    ...nodes.filter((node) => conditionAfter(graph, node.id) || buttonsOf(graph, node.id).length > 0),
    ...nodes.filter((node) => !conditionAfter(graph, node.id) && buttonsOf(graph, node.id).length === 0),
  ];
  for (const node of ordered) {
    const transition = await transitionFrom(graph, node, content, actionId, evaluate);
    if (transition) return transition;
  }
  return null;
}

async function transitionFrom(graph: FlowGraph, node: FlowNode, content: string, actionId: string | null, evaluate: Evaluator): Promise<Transition | null> {
  if (actionId) {
    const button = buttonsOf(graph, node.id).find((item) => item.action_id === actionId);
    const target = button ? automessageNodeFrom(graph, button.node_id) : null;
    if (target) return { via: 'button', target_message_key: nodeMessageKey(target)!, target_node_id: target.id, action_id: actionId };
  }
  let condition = conditionAfter(graph, node.id);
  const inputKey = firstText(node.data?.input_key, condition?.input_key);
  if (!condition?.condition_type) {
    const next = content.trim() ? textContinueNode(graph, node.id) : null;
    if (!next) return null;
    return { via: 'text', target_message_key: nodeMessageKey(next)!, target_node_id: next.id, input_key: inputKey };
  }
  // Una condición puede llevar a otra (formato de la cédula → ¿está registrada?): se siguen hasta llegar a un mensaje.
  const captured: Record<string, unknown> = {};
  const visited = new Set<string>();
  while (condition?.condition_type && !visited.has(condition.node_id)) {
    const rule = condition;
    visited.add(rule.node_id);
    const { passed, variables } = await evaluate(rule, content);
    Object.assign(captured, variables);
    const handle = passed ? 'si' : 'no';
    const outgoing = edgesFrom(graph, rule.node_id);
    const branch = outgoing.find((edge) => edge.sourceHandle === handle) ?? outgoing.find((edge) => String(edge.label ?? '').toLowerCase() === handle);
    if (!branch) return null;
    condition = conditionRule(graph, branch.target);
    if (condition) continue;
    const target = automessageNodeFrom(graph, branch.target);
    return target
      ? { via: 'condition', target_message_key: nodeMessageKey(target)!, target_node_id: target.id, condition_type: rule.condition_type, passed, input_key: inputKey, captured }
      : null;
  }
  return null;
}

export function transitionVariables(transition: Transition, content: string, current: Record<string, unknown>, currentKey: string | null): Record<string, unknown> {
  const variables = { ...current };
  if (transition.via === 'condition' && transition.passed && transition.input_key && content.trim()) variables[transition.input_key] = content.trim();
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
  Object.assign(variables, transition.captured);
  return variables;
}
