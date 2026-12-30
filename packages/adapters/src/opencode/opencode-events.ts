import type { RunEvent } from '@aisd/core';
import { clip, isRecord, type JsonlParser } from '../cli/cli-process';

const DETAIL_LIMIT = 300;
const RESULT_LIMIT = 500;

function summarizeInput(input: unknown): string {
  if (!isRecord(input)) return '';
  for (const key of ['command', 'filePath', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']) {
    const value = input[key];
    if (typeof value === 'string' && value !== '') return clip(value, DETAIL_LIMIT);
  }
  return clip(JSON.stringify(input), DETAIL_LIMIT);
}

/**
 * Traduce `opencode run --format json` (un objeto JSON por línea) a eventos normalizados.
 *
 * Eventos esperados: `step_start`, `text{part.text}`, `tool_use{part.tool, part.state}`,
 * `step_finish{part.tokens, part.cost, part.reason}` y `error{error}`; todos con `sessionID`.
 * OpenCode no emite un evento de resultado: el run termina cuando el proceso sale, así que el `fin` se
 * construye en `end()` (éxito = salió con código 0, sin error informado y sin cortar a mitad de un paso).
 */
export class OpenCodeEventParser implements JsonlParser {
  sessionRef: string | null = null;
  finished = false;
  lastError: string | null = null;

  private lastText: string | undefined;
  private tokensIn = 0;
  private tokensOut = 0;
  private cacheLectura = 0;
  private cacheEscritura = 0;
  private contexto: number | undefined;
  private cost = 0;
  private sawCost = false;
  private stepsOpen = 0;
  private readonly toolsStarted = new Set<string>();

  constructor(private readonly modelo: string) {}

  parse(value: unknown): RunEvent[] {
    if (!isRecord(value) || typeof value['type'] !== 'string') return [];
    const events: RunEvent[] = [];

    const sessionId = value['sessionID'];
    if (this.sessionRef === null && typeof sessionId === 'string' && sessionId !== '') {
      this.sessionRef = sessionId;
      events.push({ tipo: 'inicio', sessionRef: sessionId, modelo: this.modelo });
    }

    const part = isRecord(value['part']) ? value['part'] : {};
    switch (value['type']) {
      case 'step_start':
        this.stepsOpen++;
        break;
      case 'text': {
        const text = part['text'];
        if (typeof text === 'string' && text.trim() !== '') {
          this.lastText = text;
          events.push({ tipo: 'texto', texto: text, parcial: false });
        }
        break;
      }
      case 'tool_use':
        events.push(...this.tool(part));
        break;
      case 'step_finish':
        this.stepsOpen = Math.max(0, this.stepsOpen - 1);
        events.push(...this.stepFinish(part));
        break;
      case 'error':
        this.lastError = errorMessage(value['error']) ?? this.lastError;
        break;
      default:
        break;
    }
    return events;
  }

  private tool(part: Record<string, unknown>): RunEvent[] {
    const nombre = typeof part['tool'] === 'string' ? part['tool'] : 'herramienta';
    const state = isRecord(part['state']) ? part['state'] : {};
    const key = typeof part['callID'] === 'string' ? part['callID'] : typeof part['id'] === 'string' ? part['id'] : `${nombre}:${JSON.stringify(state['input'] ?? '')}`;
    const events: RunEvent[] = [];
    if (!this.toolsStarted.has(key)) {
      this.toolsStarted.add(key);
      events.push({ tipo: 'herramienta', nombre, detalle: summarizeInput(state['input']) });
    }
    const status = state['status'];
    if (status === 'completed' || status === 'error') {
      const output = typeof state['output'] === 'string' ? state['output'].trim() : typeof state['error'] === 'string' ? state['error'].trim() : '';
      events.push({ tipo: 'herramienta_fin', nombre, ok: status === 'completed', ...(output === '' ? {} : { resumen: clip(output, RESULT_LIMIT) }) });
    }
    return events;
  }

  private stepFinish(part: Record<string, unknown>): RunEvent[] {
    const tokens = isRecord(part['tokens']) ? part['tokens'] : {};
    const cache = isRecord(tokens['cache']) ? tokens['cache'] : {};
    // `input` no incluye la caché: la entrada del paso es la suma (y es el contexto que arrastra la sesión).
    const input = typeof tokens['input'] === 'number' ? tokens['input'] : 0;
    const read = typeof cache['read'] === 'number' ? cache['read'] : 0;
    const write = typeof cache['write'] === 'number' ? cache['write'] : 0;
    if (input + read + write > 0) {
      this.tokensIn += input + read + write;
      this.cacheLectura += read;
      this.cacheEscritura += write;
      this.contexto = input + read + write;
    }
    if (typeof tokens['output'] === 'number') this.tokensOut += tokens['output'];
    if (typeof part['cost'] === 'number') {
      this.cost += part['cost'];
      this.sawCost = true;
    }
    // `uso` es acumulado: el último evento gana.
    return [
      {
        tipo: 'uso',
        tokensIn: this.tokensIn,
        tokensOut: this.tokensOut,
        cacheLectura: this.cacheLectura,
        cacheEscritura: this.cacheEscritura,
        ...(this.contexto === undefined ? {} : { contexto: this.contexto }),
        ...(this.sawCost && this.cost > 0 ? { costoUsd: this.cost } : {}),
      },
    ];
  }

  end(exit: { code: number | null; signal: NodeJS.Signals | null }): RunEvent[] | null {
    if (this.sessionRef === null) return null; // nunca arrancó: que explique el stderr
    if (this.lastError !== null) return this.fin({ ok: false, error: this.lastError, exitCode: exit.code });
    if (exit.code === 0 && this.stepsOpen === 0) return this.fin({ ok: true, ...(this.lastText === undefined ? {} : { resumen: this.lastText }) });
    return null;
  }

  private fin(result: { ok: boolean; resumen?: string; error?: string; exitCode?: number | null }): RunEvent[] {
    this.finished = true;
    return [{ tipo: 'fin', ok: result.ok, ...(result.resumen === undefined ? {} : { resumen: result.resumen }), ...(result.error === undefined ? {} : { error: result.error }), ...(result.exitCode == null || result.exitCode === 0 ? {} : { exitCode: result.exitCode }) }];
  }
}

function errorMessage(error: unknown): string | null {
  if (typeof error === 'string') return error;
  if (!isRecord(error)) return null;
  const data = isRecord(error['data']) ? error['data'] : {};
  const message = data['message'] ?? error['message'];
  const name = typeof error['name'] === 'string' ? error['name'] : null;
  if (typeof message === 'string' && message !== '') return name === null ? message : `${name}: ${message}`;
  return name;
}
