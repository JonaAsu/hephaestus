import type { RunChanges } from '@aisd/core';
import { readHead } from './run-artifacts';

const MAX_SUMMARY_CHARS = 4_000;
const MAX_LISTED_FILES = 100;

export interface HandoffInput {
  /** Paso que acaba de terminar (el anterior al que va a recibir esto). */
  anterior: { orden: number; total: number; rol: string; agentId: string };
  resumen: string | null;
  /** null = no se pudo medir (sin carpeta de artefactos o el run no dejó datos). */
  cambios: RunChanges | null;
  maxLineas: number;
  /** Entre el paso anterior y este hubo una verificación automática que pasó. */
  verificado?: boolean;
  /** Secretos conocidos a tachar del diff, además de los patrones genéricos. */
  knownSecrets?: readonly string[];
}

/**
 * Lo que recibe el paso N+1 de un pipeline: el resultado del paso N, qué archivos tocó y las primeras líneas del
 * diff (el resto queda en un archivo cuya ruta se le indica). Texto plano pensado para ir dentro de un prompt.
 */
export async function buildHandoff(input: HandoffInput): Promise<string> {
  const { anterior, cambios } = input;
  const parts: string[] = [`## Resultado del paso ${anterior.orden} de ${anterior.total} (${anterior.rol}, ${anterior.agentId})`];

  const resumen = (input.resumen ?? '').trim();
  parts.push(resumen === '' ? '(el agente no dejó un resumen)' : resumen.length > MAX_SUMMARY_CHARS ? `${resumen.slice(0, MAX_SUMMARY_CHARS)}\n[…resumen recortado]` : resumen);

  if (input.verificado === true) parts.push('Después de este paso se ejecutó la verificación automática de los componentes (tests, lint o build configurados) y pasó.');

  // Un directorio sin repositorio propio no se puede medir: decir «no modificó nada» ahí engañaría al paso siguiente.
  const sinRepo = cambios?.sinRepo ?? [];
  const noMedido =
    sinRepo.length === 0
      ? null
      : `No se pudieron medir los cambios en ${sinRepo.join(', ')}: no ${sinRepo.length === 1 ? 'es' : 'son'} un repositorio git propio (o el que ${sinRepo.length === 1 ? 'lo' : 'los'} contiene ${sinRepo.length === 1 ? 'lo' : 'los'} ignora). Si el paso anterior tocó archivos ahí, revisalos directamente.`;

  if (cambios === null) {
    parts.push('(No hay información sobre los archivos modificados.)');
  } else if (cambios.repos.length === 0) {
    const ninguno = cambios.sinRepo === undefined ? 'El paso no modificó ningún archivo (o el directorio no es un repositorio git).' : 'El paso no modificó ningún archivo.';
    parts.push(`## Archivos modificados\n${noMedido ?? ninguno}`);
  } else {
    const files = cambios.repos.flatMap((repo) => repo.archivos.map((a) => `- ${a.estado} ${a.ruta}${cambios.repos.length > 1 ? `  (${repo.raiz})` : ''}`));
    const listed = files.slice(0, MAX_LISTED_FILES);
    if (files.length > listed.length) listed.push(`- … y ${files.length - listed.length} archivos más`);
    parts.push(`## Archivos modificados (${files.length})\n${listed.join('\n')}${noMedido === null ? '' : `\n\n${noMedido}`}`);

    if (cambios.rutaDiff !== null) {
      const total = cambios.repos.reduce((sum, repo) => sum + repo.lineas, 0);
      const head = await readHead(cambios.rutaDiff, input.maxLineas, input.knownSecrets).catch(() => null);
      if (head !== null) {
        const titulo = head.truncado ? `primeras ${input.maxLineas} de ${total} líneas` : `${total} líneas`;
        parts.push(`## Diff (${titulo})\n\`\`\`diff\n${head.texto}\n\`\`\``);
        if (head.truncado) parts.push(`El diff completo está en: ${cambios.rutaDiff}`);
      }
    }
  }
  return parts.join('\n\n');
}
