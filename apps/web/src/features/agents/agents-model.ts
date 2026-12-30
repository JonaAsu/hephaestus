import { region } from '../../lib/dates';
import type { AgentView, PlanLimit } from '@aisd/core';
import { getLocale, t } from '../../i18n';

export type Tone = 'ok' | 'bad' | 'mute';

/** Estado legible del último chequeo. */
export function statusOf(agent: Pick<AgentView, 'estado'>): { label: string; tone: Tone } {
  if (agent.estado === null || agent.estado.ultimoProbeAt === null) return { label: t('Sin chequear'), tone: 'mute' };
  return agent.estado.saludable ? { label: t('Disponible'), tone: 'ok' } : { label: t('No disponible'), tone: 'bad' };
}

/** Texto del editor de modelos (uno por línea o separados por coma) → lista limpia, sin repetidos ni vacíos. */
export function parseModels(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\n,]/)) {
    const model = part.trim();
    if (model !== '') seen.add(model);
  }
  return [...seen];
}

export const formatModels = (models: readonly string[]): string => models.join('\n');

/** Qué puede hacer y qué no, en frases cortas para la ficha del agente. */
export function capabilityLines(agent: Pick<AgentView, 'capacidades'>): Array<{ texto: string; si: boolean }> {
  const c = agent.capacidades;
  return [
    { texto: c.resume === 'no-verificado' ? t('Continuar sesiones (sin verificar)') : t('Continuar sesiones'), si: c.resume !== 'no' },
    { texto: t('Ejecutar en una copia (fork)'), si: c.fork },
    { texto: c.esfuerzos.length > 0 ? t('Esfuerzo: {niveles}', { niveles: c.esfuerzos.join(' · ') }) : t('Esfuerzo por run'), si: c.esfuerzos.length > 0 },
    { texto: t('Costo en USD y presupuesto'), si: c.reporteCosto },
    { texto: t('Aprobación interactiva'), si: c.aprobacionInteractiva },
  ];
}

/** Lista de modelos tras sumar los detectados que faltaban (sin repetir). */
export function withDetected(declared: readonly string[], detected: readonly string[]): string[] {
  return [...new Set([...declared, ...detected])];
}

/** Nombre de una ventana de límite del plan. */
export function limitLabel(limit: Pick<PlanLimit, 'clave' | 'detalle'>): string {
  if (limit.clave === 'sesion') return t('Sesión (5 h)');
  if (limit.clave === 'semana') return t('Semana');
  if (limit.clave === 'semana-modelo') return t('Semana · {modelo}', { modelo: limit.detalle ?? '?' });
  return limit.detalle ?? t('Otro límite');
}

/** Lo usado HOY de una ventana: si ya pasó su reinicio (un dato viejo de Codex), arrancó de cero. */
export const effectivePercent = (limit: Pick<PlanLimit, 'porcentaje' | 'reiniciaAt'>, now: number): number =>
  limit.reiniciaAt !== null && limit.reiniciaAt <= now ? 0 : limit.porcentaje;

/** Cuándo se reinicia: «en 2 h 10 min» si es pronto, el día y la hora si falta más de un día. */
export function resetLabel(reiniciaAt: number | null, now: number): string {
  if (reiniciaAt === null) return '';
  const diff = reiniciaAt - now;
  if (diff <= 0) return t('ya se reinició');
  const minutos = Math.ceil(diff / 60_000);
  if (minutos < 60) return t('se reinicia en {m} min', { m: minutos });
  if (minutos < 24 * 60) return t('se reinicia en {h} h {m} min', { h: Math.floor(minutos / 60), m: minutos % 60 });
  const cuando = new Date(reiniciaAt).toLocaleString(getLocale(), { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...region() });
  return t('se reinicia el {cuando}', { cuando });
}

/** `max` → `Max`, `plus` → `Plus`: el plan tal como lo nombra el proveedor. */
export const planLabel = (plan: string | null): string | null => (plan === null || plan === '' ? null : plan.charAt(0).toUpperCase() + plan.slice(1));

const OPENED_KEY = 'aisd.agentes.abiertas';

/**
 * Las tarjetas que la persona dejó abiertas; null = todavía no tocó nada (rige el valor por defecto: todas abiertas). El almacenamiento puede faltar o estar roto (ventana privada): también null.
 */
export function loadOpened(): ReadonlySet<string> | null {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(OPENED_KEY) ?? 'null');
    return Array.isArray(raw) ? new Set(raw.filter((id): id is string => typeof id === 'string')) : null;
  } catch {
    return null;
  }
}

export function saveOpened(ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(OPENED_KEY, JSON.stringify([...ids]));
  } catch {
    // Sin almacenamiento, vale solo para esta sesión.
  }
}
