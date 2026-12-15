import { Injectable } from '@nestjs/common';
import type { ConditionRule } from '../flows/flow-graph';
import { ClientClient } from '../integrations/client.client';
import { evaluateCondition, extractIdentification, extractNumberInRange, isOnlyIdentification, normalizeConditionType } from './bot-helpers';
import { ComboPayService } from './combopay.service';

export interface ConditionResult {
  passed: boolean;
  /** Datos que deja la condición para los mensajes siguientes: `{{nombre}}`, `{{cedula}}`, `{{numero}}`… */
  variables?: Record<string, unknown>;
}

export type Evaluator = (rule: ConditionRule, content: string) => ConditionResult | Promise<ConditionResult>;

/** No se pudo consultar (ms-client caído, sin archivo de ComboPay): no es lo mismo que "la cédula no existe". */
export class ConditionUnavailable extends Error {}

/** Condiciones que solo miran el texto que escribió el cliente. */
export const evaluateText: Evaluator = (rule, content) => {
  if (normalizeConditionType(rule.condition_type) !== 'number_range') {
    return { passed: evaluateCondition(rule.condition_type, content) };
  }
  const value = extractNumberInRange(content, rule.min, rule.max);
  return {
    passed: value !== null,
    variables: { minimo: rule.min ?? '', maximo: rule.max ?? '', ...(value !== null ? { numero: value } : {}) },
  };
};

/** Evalúa las condiciones del flujo; las de cédula consultan ms-client o el archivo de ComboPay. */
@Injectable()
export class ConditionEvaluator {
  constructor(
    private readonly clients: ClientClient,
    private readonly combopay: ComboPayService,
  ) {}

  readonly evaluate: Evaluator = async (rule, content) => {
    const type = normalizeConditionType(rule.condition_type);
    if (type !== 'identification_registered' && type !== 'identification_in_combopay') return evaluateText(rule, content);
    // Con un formato inválido no hace falta consultar.
    const identification = isOnlyIdentification(content) ? extractIdentification(content) : null;
    if (!identification) return { passed: false };
    const name = await this.find(type, identification);
    if (name === undefined) return { passed: false, variables: { cedula: identification } };
    return { passed: true, variables: { identification, cedula: identification, nombre: name ?? 'cliente' } };
  };

  /** Primer nombre del titular (null si no lo tiene) o undefined si la cédula no está. */
  private async find(type: string, identification: string): Promise<string | null | undefined> {
    try {
      if (type === 'identification_registered') {
        const client = await this.clients.findByIdentification(identification);
        return client ? firstName(client.full_name) : undefined;
      }
      const found = await this.combopay.byIdentification(identification);
      return found ? firstName(found.invoices[0].name) : undefined;
    } catch (error) {
      throw new ConditionUnavailable(error.message);
    }
  }
}

/** Solo el primer nombre: cualquiera puede escribir la cédula de otra persona. */
function firstName(name: string | null): string | null {
  const first = String(name ?? '').trim().split(/\s+/)[0];
  return first ? first[0].toUpperCase() + first.slice(1).toLowerCase() : null;
}
