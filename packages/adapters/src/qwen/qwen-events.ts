import type { RunEvent } from '@aisd/core';
import { clip, isRecord, type JsonlParser } from '../cli/cli-process';

const DETAIL_LIMIT = 300;
const RESULT_LIMIT = 500;

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => (isRecord(block) && typeof block['text'] === 'string' ? block['text'] : ''))
      .filter((text) => text !== '')
      .join('\n');
  }
  return '';
}

function summarizeInput(input: unknown): string {
  if (!isRecord(input)) return '';
  for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']) {
    const value = input[key];
    if (typeof value === 'string' && value !== '') return clip(value, DETAIL_LIMIT);
  }
  return clip(JSON.stringify(input), DETAIL_LIMIT);
}

/**
 * Traduce `qwen -o stream-json` a eventos normalizados. El formato es el de mensajes estilo Claude:
 * `system{subtype:'session_start'|'init', session_id}`, `assistant{message.content[text|tool_use]}`,
 * `user{message.content[tool_result]}` y `result{is_error, result, usage}`.
 */
export class QwenEventParser implements JsonlParser {
  sessionRef: string | null = null;
  finished = false;
  lastError: string | null = null;

  private readonly toolNames = new Map<string, string>();

  constructor(private readonly modelo: string) {}

  parse(value: unknown): RunEvent[] {
    if (!isRecord(value) || typeof value['type'] !== 'string') return [];
    const events: RunEvent[] = [];

    const sessionId = value['session_id'];
    if (this.sessionRef === null && typeof sessionId === 'string' && sessionId !== '') {
      this.sessionRef = sessionId;
      const model = value['model'];
      events.push({ tipo: 'inicio', sessionRef: sessionId, modelo: typeof model === 'string' ? model : this.modelo });
    }

    switch (value['type']) {
      case 'assistant':
        events.push(...this.content(value['message'], 'assistant'));
        break;
      case 'user':
        events.push(...this.content(value['message'], 'user'));
        break;
      case 'result':
        events.push(...this.result(value));
        break;
      default:
        break;
    }
    return events;
  }

  private content(message: unknown, role: 'assistant' | 'user'): RunEvent[] {
    if (!isRecord(message) || !Array.isArray(message['content'])) return [];
    const events: RunEvent[] = [];
    for (const block of message['content']) {
      if (!isRecord(block)) continue;
      if (role === 'assistant' && block['type'] === 'text' && typeof block['text'] === 'string' && block['text'].trim() !== '') {
        events.push({ tipo: 'texto', texto: block['text'], parcial: false });
      } else if (role === 'assistant' && block['type'] === 'tool_use') {
        const nombre = typeof block['name'] === 'string' ? block['name'] : 'herramienta';
        if (typeof block['id'] === 'string') this.toolNames.set(block['id'], nombre);
        events.push({ tipo: 'herramienta', nombre, detalle: summarizeInput(block['input']) });
      } else if (role === 'user' && block['type'] === 'tool_result') {
        const id = block['tool_use_id'];
        const nombre = (typeof id === 'string' ? this.toolNames.get(id) : undefined) ?? 'herramienta';
        const text = toolResultText(block['content']).trim();
        events.push({ tipo: 'herramienta_fin', nombre, ok: block['is_error'] !== true, ...(text === '' ? {} : { resumen: clip(text, RESULT_LIMIT) }) });
      }
    }
    return events;
  }

  private result(value: Record<string, unknown>): RunEvent[] {
    const events: RunEvent[] = [];
    const usage = value['usage'];
    if (isRecord(usage)) {
      // Formato calcado del de Claude (sin verificar contra la CLI real): la caché va aparte de `input_tokens`.
      const num = (key: string): number => (typeof usage[key] === 'number' ? (usage[key] as number) : 0);
      const tokensOut = usage['output_tokens'];
      const costoUsd = value['total_cost_usd'];
      const cacheLectura = num('cache_read_input_tokens');
      const cacheEscritura = num('cache_creation_input_tokens');
      events.push({
        tipo: 'uso',
        ...(typeof usage['input_tokens'] === 'number' ? { tokensIn: num('input_tokens') + cacheLectura + cacheEscritura } : {}),
        ...(cacheLectura > 0 ? { cacheLectura } : {}),
        ...(cacheEscritura > 0 ? { cacheEscritura } : {}),
        ...(typeof tokensOut === 'number' ? { tokensOut } : {}),
        ...(typeof costoUsd === 'number' ? { costoUsd } : {}),
      });
    }
    this.finished = true;
    const text = typeof value['result'] === 'string' ? value['result'] : undefined;
    if (value['is_error'] === true || (typeof value['subtype'] === 'string' && value['subtype'].startsWith('error'))) {
      const error = (isRecord(value['error']) && typeof value['error']['message'] === 'string' ? value['error']['message'] : text) ?? 'el agente terminó con error';
      this.lastError = error;
      events.push({ tipo: 'fin', ok: false, error });
    } else {
      events.push({ tipo: 'fin', ok: true, ...(text === undefined ? {} : { resumen: text }) });
    }
    return events;
  }
}
