import type { Logger, UnitOfWork } from '@aisd/core';
import type { RunArtifacts } from './run-artifacts';
import type { SettingsService } from './settings-service';

const MS_PER_DAY = 86_400_000;

/**
 * Compacta los runs TERMINADOS más viejos que `retencionDias`: borra lo pesado (los eventos de la consola y el diff
 * en disco) y CONSERVA el run con su prompt y su respuesta final, que es lo que se consulta en el historial de cada
 * proyecto. Nunca toca un run en curso ni las tareas.
 */
export async function compactOldRuns(deps: { uow: UnitOfWork; settings: SettingsService; logger: Logger; artifacts?: RunArtifacts | undefined; now?: () => number }): Promise<number> {
  const { retencionDias } = await deps.settings.get();
  const cutoff = (deps.now ?? Date.now)() - retencionDias * MS_PER_DAY;
  const compacted = await deps.uow.repos.runs.compactFinishedBefore(cutoff);
  for (const runId of compacted) await deps.artifacts?.remove(runId);
  if (compacted.length > 0) deps.logger.info({ compactados: compacted.length, retencionDias }, 'ejecuciones antiguas compactadas');
  // Los artefactos de runs que ya no existen (p. ej. de un proyecto borrado) también se van.
  await deps.artifacts?.pruneOrphans(async (runId) => (await deps.uow.repos.runs.get(runId)) !== null);
  return compacted.length;
}

/**
 * Archiva las tareas HECHAS sin tocar hace más de `archivarHechasDias`: salen del tablero y quedan en el
 * módulo Archivo (reversible, a diferencia de la poda de runs). 0 = solo archivado manual.
 */
export async function archiveOldDone(deps: { uow: UnitOfWork; settings: SettingsService; logger: Logger; now?: () => number }): Promise<number> {
  const { archivarHechasDias } = await deps.settings.get();
  if (archivarHechasDias <= 0) return 0;
  const now = (deps.now ?? Date.now)();
  const archived = await deps.uow.repos.tasks.archiveDoneBefore(now - archivarHechasDias * MS_PER_DAY);
  if (archived > 0) deps.logger.info({ archived, archivarHechasDias }, 'tareas hechas archivadas');
  return archived;
}
