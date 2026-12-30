import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  NotFoundError,
  redactSecrets,
  type AgentAdapter,
  type Logger,
  type Run,
  type SessionInfo,
  type SessionMemory,
  type Settings,
  type TranscriptMessage,
  type UnitOfWork,
} from '@aisd/core';
import { ValidationError } from './errors';
import { BLOCK_END, BLOCK_START, inert, kebab, noteApp, resolveVault, userPart, writeAtomic } from './obsidian';
import type { SettingsService } from './settings-service';

/** Tope de la bitácora guardada: se conserva lo más reciente. */
const MAX_BITACORA = 20_000;
/** Pedidos de la conversación que entran en la bitácora (los últimos). */
const MAX_PEDIDOS = 150;
/** Lo que se le pasa al modelo para resumir: si la conversación nueva es más larga, el principio y sobre todo el final. */
const MAX_MATERIAL = 40_000;
const MAX_MENSAJE = 2_000;
const MAX_RESUMEN = 6_000;
/** Lo que reciben las sesiones nuevas de un proyecto (como la nota de contexto del proyecto). */
const MAX_CONTEXTO = 8_000;
const MEMORIAS_EN_CONTEXTO = 3;
/** Un modelo resumiendo 40.000 caracteres tarda más que mejorando un prompt. */
const SUMMARY_TIMEOUT_MS = 300_000;

const SUMMARY_INSTRUCTIONS = [
  'Mantenés la memoria de una sesión de trabajo entre una persona y un agente de código, para que una sesión futura pueda continuar sin releer la conversación.',
  'Reglas estrictas:',
  '- Escribí en el idioma de la conversación, en Markdown, con estas secciones (omití las que queden vacías): ## Objetivo, ## Decisiones (qué se decidió y por qué), ## Reglas y preferencias de la persona, ## Estado (qué quedó hecho; archivos y comandos clave), ## Pendientes.',
  '- Si hay una memoria anterior, actualizala con lo nuevo: conservá lo que sigue vigente, corregí lo que cambió y sacá de Pendientes lo que se resolvió.',
  '- Solo hechos que estén en el texto: no inventes. Nunca copies secretos (claves, tokens, contraseñas).',
  `- Hasta ${MAX_RESUMEN - 2_000} caracteres. Respondé SOLO con la memoria, sin preámbulos.`,
].join('\n');

/** Qué fuentes leer en un guardado. */
export interface MemorySources {
  runs: boolean;
  terminal: boolean;
}

export interface CaptureResult {
  memoria: SessionMemory;
  /** Se guardó, pero algo no salió (p. ej. el resumen falló y quedó el anterior). */
  aviso?: string;
}

export interface MemoryAgents {
  get(agentId: string): { adapter: AgentAdapter } | undefined;
  entries(): IterableIterator<[string, { adapter: AgentAdapter }]>;
}

export interface Summarizer {
  complete(instructions: string, text: string, options?: { tarea?: string; timeoutMs?: number }): Promise<string>;
}

export interface SessionMemoryDeps {
  uow: UnitOfWork;
  agents: MemoryAgents;
  settings: SettingsService;
  logger: Logger;
  /** Motor de «Mejora de prompts»; sin él no hay resumen, solo bitácora. */
  summarizer?: Summarizer;
  /** Secretos conocidos: se tachan de lo que se guarda. */
  secrets?: () => readonly string[];
}

/** Las fuentes automáticas según el ajuste `memoriaFuentes`. */
export function sourcesOf(settings: Pick<Settings, 'memoriaFuentes'>): MemorySources {
  const f = settings.memoriaFuentes;
  return { runs: f === 'runs' || f === 'ambas', terminal: f === 'terminal' || f === 'ambas' };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Fecha y hora LOCAL (la de la persona). */
function localMinute(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

/** Lo que pasó en la sesión, sin modelo de por medio: los runs del dashboard y los pedidos de la conversación. */
export function renderBitacora(input: { runs: readonly Run[]; titulos: ReadonlyMap<string, string>; transcript: readonly TranscriptMessage[] | null }): string {
  const parts: string[] = [];
  if (input.runs.length > 0) {
    parts.push(
      '## Runs del dashboard',
      '',
      ...input.runs.map((r) => {
        const costo = r.costoUsd === null ? '' : ` · US$ ${r.costoUsd.toFixed(2)}`;
        const texto = r.resumen ?? r.error;
        return `- ${localMinute(r.startedAt)} · «${oneLine(input.titulos.get(r.taskId) ?? '?', 120)}» · ${r.estado}${costo}${texto === null ? '' : ` — ${oneLine(texto, 400)}`}`;
      }),
      '',
    );
  }
  const pedidos = (input.transcript ?? []).filter((m) => m.rol === 'persona');
  if (pedidos.length > 0) {
    const shown = pedidos.slice(-MAX_PEDIDOS);
    parts.push(
      '## Pedidos de la conversación',
      '',
      ...(shown.length < pedidos.length ? [`_(los últimos ${shown.length} de ${pedidos.length})_`, ''] : []),
      ...shown.map((m) => `- ${oneLine(m.texto, 300)}`),
      '',
    );
  }
  const text = parts.join('\n').trim();
  return text.length > MAX_BITACORA ? `…\n${text.slice(-MAX_BITACORA)}` : text;
}

/** Texto que se resume: si se pasa del tope, el principio (el objetivo) y sobre todo el final (el estado actual). */
export function boundMaterial(text: string, max = MAX_MATERIAL): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 4);
  return `${text.slice(0, head)}\n\n[… ${text.length - max} caracteres omitidos …]\n\n${text.slice(-(max - head))}`;
}

/**
 * Memoria de las sesiones: rescata de cada una una bitácora (sin costo) y, si está activado, un resumen destilado por
 * el motor de «Mejora de prompts», y lo guarda en la base y opcionalmente en el vault. El resumen es incremental: cada
 * guardado parte del anterior y solo le pasa al modelo lo nuevo, así una sesión larga no se relee entera cada vez.
 */
export class SessionMemoryService {
  /** Un guardado a la vez por sesión: dos resúmenes simultáneos de lo mismo gastarían dos veces. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: SessionMemoryDeps) {}

  get(agentId: string, sessionRef: string): Promise<SessionMemory | null> {
    return this.deps.uow.repos.sessionMemory.get(agentId, sessionRef);
  }

  /** Guarda (o actualiza) la memoria de una sesión leyendo las fuentes pedidas. */
  capture(agentId: string, sessionRef: string, sources: MemorySources): Promise<CaptureResult> {
    const key = `${agentId}\u0000${sessionRef}`;
    const previous = this.locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.captureNow(agentId, sessionRef, sources));
    this.locks.set(key, next);
    void next.finally(() => {
      if (this.locks.get(key) === next) this.locks.delete(key);
    }).catch(() => undefined);
    return next;
  }

  /** Al terminar un run: si la memoria guarda los runs del dashboard, actualiza la de su sesión (en segundo plano). */
  async afterRun(run: Pick<Run, 'agentId' | 'sessionRef'>): Promise<void> {
    if (run.sessionRef === null) return;
    const sources = sourcesOf(await this.deps.settings.get());
    if (!sources.runs) return;
    await this.capture(run.agentId, run.sessionRef, sources).catch((error: unknown) =>
      this.deps.logger.warn({ err: error, sessionRef: run.sessionRef }, 'Memoria: no se pudo guardar la de la sesión del run'),
    );
  }

  /** Antes de eliminar una sesión: si la memoria está encendida, se guarda primero. Si falla, no se elimina. */
  async beforeDelete(agentId: string, sessionRef: string): Promise<void> {
    const sources = sourcesOf(await this.deps.settings.get());
    if (!sources.runs && !sources.terminal) return;
    try {
      await this.capture(agentId, sessionRef, { runs: true, terminal: true });
    } catch (error) {
      if (error instanceof ValidationError) return; // nada que guardar
      throw new ValidationError(`No se eliminó: antes había que guardar su memoria y falló (${error instanceof Error ? error.message : String(error)}).`);
    }
  }

  /**
   * Barrido de las sesiones de terminal y editor: las de un proyecto que cambiaron desde su último guardado. Corre al
   * arrancar y cada 6 horas, así una sesión se rescata antes de que el agente la borre.
   */
  async sweep(): Promise<number> {
    const settings = await this.deps.settings.get();
    const sources = sourcesOf(settings);
    if (!sources.terminal) return 0;
    let saved = 0;
    for (const [agentId, { adapter }] of this.deps.agents.entries()) {
      if (adapter.capabilities.leerSesion !== true || adapter.readTranscript === undefined) continue;
      const [sessions, savedAt, owners] = await Promise.all([adapter.listSessions(), this.deps.uow.repos.sessionMemory.savedAtByAgent(agentId), this.ownerResolver()]);
      for (const session of sessions) {
        const last = savedAt.get(session.sessionRef);
        if (last !== undefined && session.ultimaActividad <= last) continue;
        if (owners(agentId, session) === null) continue; // solo las de un proyecto: el resto se guarda a mano
        try {
          await this.capture(agentId, session.sessionRef, sources);
          saved += 1;
        } catch (error) {
          this.deps.logger.warn({ err: error, agentId, sessionRef: session.sessionRef }, 'Memoria: falló el guardado de una sesión en el barrido');
        }
      }
    }
    return saved;
  }

  /** Lo que recibe una sesión NUEVA del proyecto: los resúmenes de sus últimas sesiones. null = nada guardado. */
  async contextFor(projectId: string): Promise<string | null> {
    const memorias = await this.deps.uow.repos.sessionMemory.listByProject(projectId, MEMORIAS_EN_CONTEXTO);
    if (memorias.length === 0) return null;
    const text = memorias
      .map((m) => {
        const cuerpo = m.resumen ?? (m.bitacora.length > 1_500 ? `…${m.bitacora.slice(-1_500)}` : m.bitacora);
        return `### ${m.titulo ?? m.sessionRef} (${localMinute(m.actualizadaAt)})\n\n${cuerpo}`;
      })
      .join('\n\n');
    return text.length > MAX_CONTEXTO ? `${text.slice(0, MAX_CONTEXTO)}\n…[memoria recortada]` : text;
  }

  private async captureNow(agentId: string, sessionRef: string, sources: MemorySources): Promise<CaptureResult> {
    const { uow, logger } = this.deps;
    const entry = this.deps.agents.get(agentId);
    if (entry === undefined) throw new NotFoundError('agente', agentId);
    const { adapter } = entry;
    const settings = await this.deps.settings.get();
    const secrets = this.deps.secrets?.() ?? [];
    const clean = (text: string) => redactSecrets(text, secrets);

    const [info, previous, runs, owners] = await Promise.all([
      adapter.listSessions().then((all) => all.find((s) => s.sessionRef === sessionRef) ?? null),
      uow.repos.sessionMemory.get(agentId, sessionRef),
      sources.runs ? uow.repos.runs.listBySession(agentId, sessionRef) : Promise.resolve([] as Run[]),
      this.ownerResolver(),
    ]);
    const canRead = sources.terminal && adapter.capabilities.leerSesion === true && adapter.readTranscript !== undefined && info !== null;
    const transcript = canRead ? await adapter.readTranscript!(sessionRef) : null;

    if (runs.length === 0 && (transcript === null || transcript.length === 0)) {
      if (previous !== null) return { memoria: previous };
      throw new ValidationError(
        info === null
          ? 'La sesión ya no existe y no tiene memoria guardada.'
          : adapter.capabilities.leerSesion === true
            ? 'Nada que guardar: la sesión no tiene runs del dashboard ni conversación.'
            : `Nada que guardar: la sesión no tiene runs del dashboard y ${agentId} no permite leer su conversación.`,
      );
    }

    const titulos = new Map<string, string>();
    for (const taskId of new Set(runs.map((r) => r.taskId))) {
      const task = await uow.repos.tasks.get(taskId);
      if (task !== null) titulos.set(taskId, task.titulo);
    }
    const bitacora = clean(renderBitacora({ runs, titulos, transcript }));

    // Lo nuevo desde el último guardado: con conversación, sus mensajes nuevos (ya incluyen los runs); si no, los runs.
    let material: string;
    if (transcript !== null && transcript.length > 0) {
      const desde = previous !== null && previous.mensajesLeidos <= transcript.length ? previous.mensajesLeidos : 0;
      material = transcript
        .slice(desde)
        .map((m) => `${m.rol === 'persona' ? 'Persona' : 'Agente'}: ${m.texto.length > MAX_MENSAJE ? `${m.texto.slice(0, MAX_MENSAJE)}…` : m.texto}`)
        .join('\n\n');
    } else {
      const cubre = previous?.cubreHasta ?? 0;
      material = runs
        .filter((r) => (r.endedAt ?? r.startedAt) > cubre)
        .map((r) => `Pedido (${titulos.get(r.taskId) ?? '?'}): ${(r.prompt ?? '').slice(0, MAX_MENSAJE)}\n\nRespuesta: ${(r.resumen ?? r.error ?? '').slice(0, MAX_MENSAJE)}`)
        .join('\n\n');
    }

    let resumen = previous?.resumen ?? null;
    let aviso: string | undefined;
    if (settings.memoriaResumen && this.deps.summarizer !== undefined && material.trim() !== '') {
      try {
        const text = [
          `Sesión: ${info?.titulo ?? previous?.titulo ?? sessionRef} (${info?.cwd ?? previous?.cwd ?? '?'})`,
          '',
          'Memoria anterior:',
          '<<<',
          resumen ?? '(ninguna: es el primer guardado)',
          '>>>',
          '',
          'Conversación nueva desde entonces:',
          '<<<',
          clean(boundMaterial(material)),
          '>>>',
        ].join('\n');
        const answer = clean((await this.deps.summarizer.complete(SUMMARY_INSTRUCTIONS, text, { tarea: 'resumir la sesión', timeoutMs: SUMMARY_TIMEOUT_MS })).trim());
        if (answer !== '') resumen = answer.length > MAX_RESUMEN ? `${answer.slice(0, MAX_RESUMEN)}…` : answer;
      } catch (error) {
        aviso = `Se guardó la bitácora, pero el resumen falló y quedó el anterior: ${error instanceof Error ? error.message : String(error)}`;
        logger.warn({ err: error, agentId, sessionRef }, 'Memoria: falló el resumen');
      }
    }

    const ultimaActividad = info?.ultimaActividad ?? Math.max(0, ...runs.map((r) => r.endedAt ?? r.startedAt));
    const memoria = await uow.repos.sessionMemory.save({
      agentId,
      sessionRef,
      projectId: (info === null ? null : owners(agentId, info)) ?? previous?.projectId ?? null,
      titulo: info?.titulo ?? previous?.titulo ?? null,
      cwd: info?.cwd ?? previous?.cwd ?? runs.at(-1)?.cwd ?? '',
      bitacora,
      resumen,
      mensajesLeidos: transcript?.length ?? previous?.mensajesLeidos ?? 0,
      cubreHasta: Math.max(ultimaActividad, previous?.cubreHasta ?? 0),
    });

    if (settings.memoriaVault && settings.obsidianVault !== '') {
      await this.writeNote(settings, memoria).catch((error: unknown) => logger.warn({ err: error, sessionRef }, 'Memoria: no se pudo escribir la nota en el vault'));
    }
    return aviso === undefined ? { memoria } : { memoria, aviso };
  }

  /**
   * A qué proyecto pertenece una sesión: el de su vínculo activo o, si no tiene, el único proyecto con un componente
   * en su carpeta (o debajo, para las sesiones de grupo). Ambiguo o ninguno = null.
   */
  private async ownerResolver(): Promise<(agentId: string, session: Pick<SessionInfo, 'sessionRef' | 'cwd'>) => string | null> {
    const { repos } = this.deps.uow;
    const [bindings, projects] = await Promise.all([repos.bindings.listActive(), repos.projects.list()]);
    const components = (await Promise.all(projects.map((p) => repos.components.listByProject(p.id)))).flat();
    return (agentId, session) => {
      const bound = bindings.find((b) => b.agentId === agentId && b.sessionRef === session.sessionRef);
      if (bound !== undefined) return bound.projectId;
      if (session.cwd === '') return null;
      const owners = new Set(
        components.filter((c) => c.cwd === session.cwd || c.cwd.startsWith(`${session.cwd}/`) || session.cwd.startsWith(`${c.cwd}/`)).map((c) => c.projectId),
      );
      return owners.size === 1 ? [...owners][0]! : null;
    };
  }

  /** Nota `sesion-<id>.md` en la subcarpeta sesiones/ de las notas; como las de tareas, solo se reescribe su bloque. */
  private async writeNote(settings: Settings, memoria: SessionMemory): Promise<void> {
    const carpeta = `${settings.obsidianCarpeta === '' ? 'tablero' : settings.obsidianCarpeta}/sesiones`;
    const target = await resolveVault(settings.obsidianVault, carpeta, this.deps.logger, noteApp(settings.notasApp));
    if (target === null) return;
    const path = join(target.folder, `sesion-${kebab(memoria.sessionRef).slice(0, 8)}.md`);
    const existing = existsSync(path) ? await readFile(path, 'utf8') : '';
    if (existing !== '' && !existing.includes(`aisd_sesion: ${memoria.sessionRef}`)) return; // jamás se pisa una nota ajena
    const proyecto = memoria.projectId === null ? null : await this.deps.uow.repos.projects.get(memoria.projectId);
    const proyectoNota = proyecto === null ? null : `proyecto-${kebab(proyecto.nombre)}`;
    const titulo = memoria.titulo ?? memoria.sessionRef;
    const tags = ['sesion', `agente/${kebab(memoria.agentId)}`, ...(proyecto === null ? [] : [`proyecto/${kebab(proyecto.nombre)}`])];
    const content = [
      '---',
      `fecha: ${localMinute(memoria.actualizadaAt).slice(0, 10)}`,
      'tipo: sesion',
      'estado: activo',
      `titulo: ${JSON.stringify(titulo)}`,
      `aliases: [${JSON.stringify(titulo)}]`,
      ...(proyectoNota === null ? [] : [`proyecto: ${JSON.stringify(`[[${proyectoNota}]]`)}`]),
      `agente: ${memoria.agentId}`,
      `aisd_sesion: ${memoria.sessionRef}`,
      `actualizada: ${JSON.stringify(localMinute(memoria.actualizadaAt))}`,
      `tags: [${tags.join(', ')}]`,
      '---',
      BLOCK_START,
      `# ${inert(titulo)}`,
      '',
      `**Agente:** ${inert(memoria.agentId)}${proyectoNota === null ? '' : ` · **Proyecto:** [[${proyectoNota}]]`} · **Carpeta:** ${inert(memoria.cwd)} · ${tags.map((t) => `#${t}`).join(' ')}`,
      '',
      '## Resumen',
      '',
      memoria.resumen === null ? '_(sin resumen)_' : inert(memoria.resumen),
      '',
      '## Bitácora',
      '',
      inert(memoria.bitacora),
      BLOCK_END,
    ].join('\n');
    const userText = userPart(existing);
    const full = `${content}\n${userText === '' ? '' : `\n${userText}`}`;
    if (full !== existing) await writeAtomic(path, full);
  }
}
