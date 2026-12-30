import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { messageCost, promptTokens, type MessageUsage, type RunEvent } from '@aisd/core';

/** Cuánto texto de entrada/salida de una herramienta se conserva en el evento (el resto se trunca). */
const DETAIL_LIMIT = 300;
const RESULT_LIMIT = 500;

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

/** Resumen legible de la entrada de una herramienta, según qué campo la identifica mejor. */
export function summarizeToolInput(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return truncate(value, DETAIL_LIMIT);
  }
  return truncate(JSON.stringify(input), DETAIL_LIMIT);
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => (typeof block === 'object' && block !== null && 'text' in block ? String((block as { text: unknown }).text) : ''))
      .filter((text) => text !== '')
      .join('\n');
  }
  return '';
}

/**
 * Traduce el flujo de mensajes del SDK de Claude a eventos normalizados.
 *
 * Es con estado: recuerda qué herramienta correspondió a cada `tool_use` para poder nombrarla cuando
 * llega su `tool_result`. Una instancia por run.
 */
export class ClaudeMessageMapper {
  private readonly toolNames = new Map<string, string>();
  /** Uso de cada llamada al modelo de ESTE run, por id de mensaje (el SDK repite el mensaje por cada bloque). */
  private readonly calls = new Map<string, { modelo: string; uso: MessageUsage; principal: boolean }>();
  private modelo: string | null = null;
  /** Salida del hilo principal según los resultados vistos: cada uno trae la de su turno, no la acumulada. */
  private salidaResultados = 0;
  /** Hay llamadas que todavía no salieron en un evento `uso`. */
  private usoPendiente = false;
  /** `total_cost_usd` del último resultado: lo acumulado que informa la CLI. */
  private totalCli: number | undefined;

  /** session_id visto en el primer mensaje que lo trae (system/init en la práctica). */
  sessionRef: string | null = null;

  /**
   * `resumed`: el run retoma (o copia) una sesión existente. Ahí `total_cost_usd` de la CLI trae lo acumulado por
   * la sesión, así que nunca se usa como costo del run.
   */
  constructor(private readonly options: { resumed?: boolean } = {}) {}

  map(message: SDKMessage): RunEvent[] {
    if ('session_id' in message && typeof message.session_id === 'string' && this.sessionRef === null) {
      this.sessionRef = message.session_id;
    }

    switch (message.type) {
      case 'system':
        if (message.subtype === 'init') this.modelo = message.model;
        return message.subtype === 'init'
          ? [{ tipo: 'inicio', sessionRef: message.session_id, modelo: message.model, credencial: message.apiKeySource }]
          : [];

      case 'assistant':
        this.trackUsage(message);
        return this.mapAssistant(message);

      case 'user':
        return this.mapUser(message);

      case 'result':
        return this.mapResult(message);

      default:
        return [];
    }
  }

  /** Los subagentes también consumen: su uso suma al run aunque sus mensajes no se muestren. */
  private trackUsage(message: Extract<SDKMessage, { type: 'assistant' }>): void {
    const { id, model, usage } = message.message;
    if (usage === undefined || usage === null) return;
    const escritura = usage.cache_creation_input_tokens ?? 0;
    const unaHora = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    this.calls.set(id, {
      modelo: model,
      principal: message.parent_tool_use_id === null,
      uso: {
        entrada: usage.input_tokens,
        salida: usage.output_tokens,
        cacheLectura: usage.cache_read_input_tokens ?? 0,
        cacheEscritura1h: unaHora,
        cacheEscritura5m: Math.max(0, escritura - unaHora),
      },
    });
    this.usoPendiente = true;
  }

  /** Registra lo que informa un resultado; si no vio ninguna llamada, su `usage` (que también es del run) es la única. */
  private settleTurn(message: Extract<SDKMessage, { type: 'result' }>): void {
    this.totalCli = message.total_cost_usd;
    this.usoPendiente = true;
    this.salidaResultados += message.usage.output_tokens;
    if (this.calls.size === 0 && this.modelo !== null) {
      const u = message.usage;
      this.calls.set('resultado', {
        modelo: this.modelo,
        principal: true,
        uso: { entrada: u.input_tokens, salida: u.output_tokens, cacheLectura: u.cache_read_input_tokens ?? 0, cacheEscritura5m: u.cache_creation_input_tokens ?? 0, cacheEscritura1h: 0 },
      });
    }
  }

  /**
   * El consumo que todavía no salió en un evento `uso`, o null si no hay nada nuevo. Lo que el agente hace después de
   * un resultado (turnos que despiertan los subagentes en segundo plano) no siempre trae otro resultado al final.
   */
  pendingUsage(): Extract<RunEvent, { tipo: 'uso' }> | null {
    return this.usoPendiente && this.calls.size > 0 ? this.usageEvent() : null;
  }

  /** Consumo del run sumando sus llamadas. */
  private usageEvent(): Extract<RunEvent, { tipo: 'uso' }> {
    this.usoPendiente = false;
    const calls = [...this.calls.values()].map((c) => ({ ...c }));
    // El `usage` de cada mensaje `assistant` se toma al EMPEZAR la respuesta: su salida queda en unos pocos tokens (medido:
    // 48 contra 1576 reales). Los resultados sí traen la salida completa del hilo principal de ESTE run (no lo acumulado por
    // la sesión retomada): la diferencia se carga a su última llamada, cuyo modelo la cotiza. Un resultado puede llegar
    // junto con el del turno siguiente, por eso se comparan totales. Los subagentes cuentan lo que informan sus mensajes.
    const principales = calls.filter((c) => c.principal);
    const ultima = principales.at(-1);
    const faltante = this.salidaResultados - principales.reduce((total, c) => total + c.uso.salida, 0);
    if (ultima !== undefined && faltante > 0) ultima.uso = { ...ultima.uso, salida: ultima.uso.salida + faltante };
    let costo: number | null = 0;
    let entrada = 0;
    let salida = 0;
    let lectura = 0;
    let escritura = 0;
    let contexto: number | undefined;
    for (const { modelo, uso, principal } of calls) {
      entrada += promptTokens(uso);
      salida += uso.salida;
      lectura += uso.cacheLectura;
      escritura += uso.cacheEscritura5m + uso.cacheEscritura1h;
      if (principal) contexto = promptTokens(uso);
      const parcial = messageCost(modelo, uso);
      costo = costo === null || parcial === null ? null : costo + parcial;
    }
    // Modelo sin precio conocido: el total de la CLI solo vale si la sesión es nueva (no arrastra costo previo).
    if (costo === null && this.options.resumed !== true && this.totalCli !== undefined) costo = this.totalCli;
    return {
      tipo: 'uso',
      tokensIn: entrada,
      tokensOut: salida,
      cacheLectura: lectura,
      cacheEscritura: escritura,
      ...(contexto === undefined ? {} : { contexto }),
      ...(costo === null ? {} : { costoUsd: costo }),
    };
  }

  private mapAssistant(message: Extract<SDKMessage, { type: 'assistant' }>): RunEvent[] {
    // Los mensajes de subagentes (parent_tool_use_id) no se muestran: ensuciarían la consola del run principal.
    if (message.parent_tool_use_id !== null) return [];

    const events: RunEvent[] = [];
    for (const block of message.message.content) {
      if (block.type === 'text' && block.text.trim() !== '') {
        events.push({ tipo: 'texto', texto: block.text, parcial: false });
      } else if (block.type === 'tool_use') {
        this.toolNames.set(block.id, block.name);
        events.push({ tipo: 'herramienta', nombre: block.name, detalle: summarizeToolInput(block.input) });
      }
      // 'thinking' y demás bloques no se registran: son ruido y pueden ser extensos.
    }
    return events;
  }

  private mapUser(message: Extract<SDKMessage, { type: 'user' }>): RunEvent[] {
    if (message.parent_tool_use_id !== null) return [];
    const content = message.message.content;
    if (!Array.isArray(content)) return [];

    const events: RunEvent[] = [];
    for (const block of content) {
      if (typeof block === 'object' && block !== null && block.type === 'tool_result') {
        const text = toolResultText(block.content);
        events.push({
          tipo: 'herramienta_fin',
          nombre: this.toolNames.get(block.tool_use_id) ?? 'desconocida',
          ok: block.is_error !== true,
          ...(text === '' ? {} : { resumen: truncate(text, RESULT_LIMIT) }),
        });
      }
    }
    return events;
  }

  private mapResult(message: Extract<SDKMessage, { type: 'result' }>): RunEvent[] {
    const ok = message.subtype === 'success' && !message.is_error;
    this.settleTurn(message);
    const events: RunEvent[] = [this.usageEvent()];

    if (message.subtype === 'success') {
      events.push({ tipo: 'fin', ok, resumen: message.result, ...(ok ? {} : { error: message.result }) });
    } else {
      events.push({ tipo: 'fin', ok: false, error: `${message.subtype}: ${message.errors.join('; ')}` });
    }
    return events;
  }
}
