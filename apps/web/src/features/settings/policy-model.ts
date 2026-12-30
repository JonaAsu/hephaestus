import type { Policy } from '@aisd/core';
import { t } from '../../i18n/core';

/** Texto → herramientas: una por línea o separadas por coma; sin espacios sobrantes ni repetidas. */
export function parseTools(text: string): string[] {
  // OJO: una coma dentro de paréntesis es parte del patrón (p. ej. `Bash(git log:*)` no la tiene, pero
  // otros sí), así que solo se parte por coma FUERA de los paréntesis.
  const tools: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if ((char === '\n' || (char === ',' && depth === 0))) {
      tools.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  tools.push(current);
  return [...new Set(tools.map((tool) => tool.trim()).filter((tool) => tool !== ''))];
}

export const formatTools = (tools: readonly string[]): string => tools.join('\n');

/** Etiqueta legible del alcance de una política. */
export function scopeLabel(
  policy: Pick<Policy, 'agentId' | 'projectId'>,
  names: { agent: (id: string) => string; project: (id: string) => string },
): string {
  if (policy.agentId && policy.projectId) return t('{agente} en {proyecto}', { agente: names.agent(policy.agentId), proyecto: names.project(policy.projectId) });
  if (policy.agentId) return t('Agente {nombre}', { nombre: names.agent(policy.agentId) });
  if (policy.projectId) return t('Proyecto {nombre}', { nombre: names.project(policy.projectId) });
  return t('Global');
}

/** Más específica primero (agente+proyecto, proyecto, agente, global): es el orden en que se aplican. */
export function sortBySpecificity<T extends Pick<Policy, 'agentId' | 'projectId'>>(policies: readonly T[]): T[] {
  const score = (p: T) => (p.projectId ? 2 : 0) + (p.agentId ? 1 : 0);
  return [...policies].sort((a, b) => score(b) - score(a));
}
