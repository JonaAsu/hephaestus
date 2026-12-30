import type { RunEvent } from '@aisd/core';
import { clip, isRecord, type JsonlParser } from '../cli/cli-process';

const DETAIL_LIMIT = 300;
const RESULT_LIMIT = 500;

/**
 * Traduce `codex exec --json` (JSONL de eventos de hilo) a eventos normalizados.
 *
 * Formato documentado: `thread.started{thread_id}`, `turn.started`, `item.started|updated|completed{item}`,
 * `turn.completed{usage}`, `turn.failed{error}`, `error{message}`. Tipos de item: agent_message, reasoning,
 * command_execution, file_change, mcp_tool_call, web_search, todo_list, error.
 */
export class CodexEventParser implements JsonlParser {
  sessionRef: string | null = null;
  finished = false;
  lastError: string | null = null;

  private lastMessage: string | undefined;
  private readonly started = new Set<string>();

  constructor(private readonly modelo: string) {}

  parse(value: unknown): RunEvent[] {
    if (!isRecord(value) || typeof value['type'] !== 'string') return [];
    switch (value['type']) {
      case 'thread.started': {
        const id = value['thread_id'];
        if (typeof id !== 'string' || this.sessionRef !== null) return [];
        this.sessionRef = id;
        return [{ tipo: 'inicio', sessionRef: id, modelo: this.modelo }];
      }
      case 'item.started':
        return this.item(value['item'], false);
      case 'item.completed':
        return this.item(value['item'], true);
      case 'turn.completed':
        return this.turnCompleted(value['usage']);
      case 'turn.failed': {
        const error = isRecord(value['error']) ? value['error']['message'] : undefined;
        return this.fail(typeof error === 'string' ? error : (this.lastError ?? 'el turno falló'));
      }
      case 'error': {
        const message = value['message'];
        if (typeof message === 'string') this.lastError = message;
        return [];
      }
      default:
        return [];
    }
  }

  private turnCompleted(usage: unknown): RunEvent[] {
    const events: RunEvent[] = [];
    if (isRecord(usage)) {
      // Semántica de OpenAI: `input_tokens` ya incluye los servidos desde caché (`cached_input_tokens`). Sin costo.
      const tokensIn = usage['input_tokens'];
      const tokensOut = usage['output_tokens'];
      const cacheLectura = usage['cached_input_tokens'];
      const cacheEscritura = usage['cache_write_input_tokens'];
      events.push({
        tipo: 'uso',
        ...(typeof tokensIn === 'number' ? { tokensIn } : {}),
        ...(typeof tokensOut === 'number' ? { tokensOut } : {}),
        ...(typeof cacheLectura === 'number' ? { cacheLectura } : {}),
        ...(typeof cacheEscritura === 'number' && cacheEscritura > 0 ? { cacheEscritura } : {}),
      });
    }
    this.finished = true;
    events.push({ tipo: 'fin', ok: true, ...(this.lastMessage === undefined ? {} : { resumen: this.lastMessage }) });
    return events;
  }

  private fail(error: string): RunEvent[] {
    this.finished = true;
    this.lastError = error;
    return [{ tipo: 'fin', ok: false, error }];
  }

  private item(raw: unknown, done: boolean): RunEvent[] {
    if (!isRecord(raw) || typeof raw['type'] !== 'string') return [];
    const id = typeof raw['id'] === 'string' ? raw['id'] : undefined;

    switch (raw['type']) {
      case 'agent_message': {
        const text = raw['text'];
        if (!done || typeof text !== 'string' || text.trim() === '') return [];
        this.lastMessage = text;
        return [{ tipo: 'texto', texto: text, parcial: false }];
      }
      case 'command_execution': {
        const command = typeof raw['command'] === 'string' ? raw['command'] : '';
        return this.tool(id, done, 'shell', clip(command, DETAIL_LIMIT), () => {
          const code = raw['exit_code'];
          const output = typeof raw['aggregated_output'] === 'string' ? raw['aggregated_output'].trim() : '';
          return { ok: raw['status'] === 'failed' ? false : code === undefined || code === null || code === 0, output };
        });
      }
      case 'file_change': {
        const changes = Array.isArray(raw['changes']) ? raw['changes'] : [];
        const detail = changes
          .filter(isRecord)
          .map((change) => `${String(change['kind'] ?? '?')} ${String(change['path'] ?? '?')}`)
          .join(', ');
        return this.tool(id, done, 'file_change', clip(detail, DETAIL_LIMIT), () => ({ ok: raw['status'] !== 'failed', output: '' }));
      }
      case 'mcp_tool_call': {
        const name = `${String(raw['server'] ?? 'mcp')}.${String(raw['tool'] ?? '?')}`;
        return this.tool(id, done, name, '', () => ({ ok: raw['status'] !== 'failed', output: '' }));
      }
      case 'web_search':
        return this.tool(id, done, 'web_search', clip(String(raw['query'] ?? ''), DETAIL_LIMIT), () => ({ ok: true, output: '' }));
      case 'error': {
        if (typeof raw['message'] === 'string') this.lastError = raw['message'];
        return [];
      }
      default:
        return []; // reasoning, todo_list…: ruido para la consola
    }
  }

  /** Un item de herramienta emite `herramienta` una sola vez (en started, o en completed si no hubo started). */
  private tool(id: string | undefined, done: boolean, nombre: string, detalle: string, result: () => { ok: boolean; output: string }): RunEvent[] {
    const events: RunEvent[] = [];
    const key = id ?? `${nombre}:${detalle}`;
    if (!this.started.has(key)) {
      this.started.add(key);
      events.push({ tipo: 'herramienta', nombre, detalle });
    }
    if (done) {
      const { ok, output } = result();
      events.push({ tipo: 'herramienta_fin', nombre, ok, ...(output === '' ? {} : { resumen: clip(output, RESULT_LIMIT) }) });
    }
    return events;
  }
}
