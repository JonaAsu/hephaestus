import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { redactSecrets, type RunChanges } from '@aisd/core';
import { diffSnapshots, openAppend, snapshotWorkingTree, uniqueRepoRoots, type RepoDiff, type RepoSnapshot } from './git';

/** Largo máximo de una línea de diff mostrada o pasada a un agente. */
const MAX_LINE_CHARS = 2_000;
const CHANGES_FILE = 'changes.json';
const DIFF_FILE = 'diff.patch';

/** Estado de los directorios vigilados al arrancar un run: fotos de sus repositorios y los que no se pueden medir. */
export interface Baseline {
  bases: RepoSnapshot[];
  sinRepo: string[];
}

export const EMPTY_BASELINE: Baseline = { bases: [], sinRepo: [] };

/** Primeras `maxLineas` líneas de un archivo (sin leerlo entero) y si había más. */
export async function readHead(path: string, maxLineas: number, knownSecrets: readonly string[] = []): Promise<{ texto: string; truncado: boolean }> {
  const lines: string[] = [];
  let truncado = false;
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      if (lines.length >= maxLineas) {
        truncado = true;
        break;
      }
      // Lo que sale de acá va a la UI y al prompt de OTRO agente: se redactan secretos y se acota la línea
      // (un archivo minificado de una sola línea gigante no debe agotar la memoria).
      lines.push(redactSecrets(line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…[línea recortada]` : line, knownSecrets));
    }
  } finally {
    reader.close();
  }
  return { texto: lines.join('\n'), truncado };
}

/**
 * Lo que un run deja en disco para el handoff y para revisarlo: el diff completo (`diff.patch`) y un resumen
 * de qué cambió (`changes.json`). Vive en `<raíz>/<runId>/`; los directorios cuyo run ya no existe se podan.
 */
export class RunArtifacts {
  constructor(
    private readonly root: string,
    private readonly secrets: () => readonly string[] = () => [],
  ) {}

  dirFor(runId: string): string {
    return join(this.root, runId);
  }

  /** Fotos del árbol de trabajo de los repositorios de estos directorios; los que no están en uno quedan en `sinRepo`. */
  async snapshot(cwds: readonly string[]): Promise<Baseline> {
    const { roots, sinRepo } = await uniqueRepoRoots(cwds);
    return { bases: await Promise.all(roots.map((raiz) => snapshotWorkingTree(raiz))), sinRepo };
  }

  /** Compara contra las fotos tomadas al arrancar y guarda diff + resumen. Sin repos o sin cambios: resumen vacío. */
  async capture(runId: string, { bases, sinRepo }: Baseline): Promise<RunChanges> {
    const dir = this.dirFor(runId);
    await mkdir(dir, { recursive: true });
    const diffPath = join(dir, DIFF_FILE);

    const repos: RepoDiff[] = [];
    const out = openAppend(diffPath);
    try {
      for (const base of bases) {
        const after = await snapshotWorkingTree(base.raiz);
        const diff = await diffSnapshots(base, after, out);
        if (diff !== null) repos.push(diff);
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }

    const changes: RunChanges = { repos, rutaDiff: repos.length > 0 ? diffPath : null, sinRepo };
    if (repos.length === 0) await rm(diffPath, { force: true });
    await writeFile(join(dir, CHANGES_FILE), JSON.stringify(changes, null, 2));
    return changes;
  }

  async load(runId: string): Promise<RunChanges | null> {
    try {
      return JSON.parse(await readFile(join(this.dirFor(runId), CHANGES_FILE), 'utf8')) as RunChanges;
    } catch {
      return null;
    }
  }

  /** Marca los cambios de un run como deshechos (dejan de ofrecerse para commitear o deshacer otra vez). */
  async markUndone(runId: string, at: number): Promise<void> {
    const changes = await this.load(runId);
    if (changes === null) return;
    await writeFile(join(this.dirFor(runId), CHANGES_FILE), JSON.stringify({ ...changes, deshechoAt: at }, null, 2));
  }

  /** Primeras líneas del diff completo de un run (para mostrarlo); null si el run no dejó diff. */
  async diffHead(runId: string, maxLineas: number): Promise<{ texto: string; truncado: boolean } | null> {
    const changes = await this.load(runId);
    return changes?.rutaDiff == null ? null : readHead(changes.rutaDiff, maxLineas, this.secrets()).catch(() => null);
  }

  async remove(runId: string): Promise<void> {
    await rm(this.dirFor(runId), { recursive: true, force: true });
  }

  /** Borra los directorios de runs que ya no existen en la base (podados o eliminados en cascada). */
  async pruneOrphans(exists: (runId: string) => Promise<boolean>): Promise<number> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const name of names) {
      if (await exists(name)) continue;
      await this.remove(name);
      removed++;
    }
    return removed;
  }
}
