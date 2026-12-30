import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveConnection, silentLogger, type AgentConfig, type ProbeResult } from '@aisd/core';
import { createAdapters } from '../adapters';
import { isPortFree } from '../port';
import { readEnv } from './env';
import { loadAgentsConfig, loadOpenCodeProviders } from './files';

/**
 * Pasos EXACTOS para dejar listo cada tipo de agente. Los comandos de instalación salen de la documentación de cada
 * proyecto; lo que no se pudo confirmar contra el programa real lo dice: no se inventan flags.
 */
export function setupHints(agent: Pick<AgentConfig, 'tipo' | 'auth'> & { runner?: { provider: string; baseURL?: string | undefined } }): string[] {
  switch (agent.tipo) {
    case 'claude':
      return [
        'Iniciá sesión UNA vez con Claude Code (`claude`, luego `/login`): el SDK reutiliza esa sesión (modo "suscripcion").',
        'Sin suscripción: poné ANTHROPIC_API_KEY en .env y usá "auth": { "modo": "api-key", "envKey": "ANTHROPIC_API_KEY" }.',
        'Confirmalo con `pnpm e2e:claude` (gasta centavos).',
      ];
    case 'codex':
      return [
        'Instalá: `npm install -g @openai/codex` (o Homebrew / instalador oficial; Node ≥ 20 para npm).',
        'Iniciá sesión: `codex login` (ChatGPT) o poné OPENAI_API_KEY con "modo": "api-key".',
        'Verificá que tu versión soporte `codex exec --json` y `codex exec resume` con `codex exec --help` (no confirmado contra el CLI real).',
        'Confirmalo con `E2E_MODEL=<modelo> pnpm e2e:codex`.',
      ];
    case 'qwen':
      return [
        'Instalá: `npm install -g @qwen-code/qwen-code@latest` (Node ≥ 20) y comprobá con `qwen --version`.',
        'Iniciá sesión: corré `qwen` y usá `/auth` (Qwen OAuth), o definí una clave y usá "modo": "api-key" con su "envKey".',
        'El esquema de `~/.qwen/settings.json` varía según la versión: confirmalo en la documentación oficial de Qwen Code.',
        'Confirmalo con `E2E_MODEL=<modelo> pnpm e2e:qwen`.',
      ];
    case 'opencode': {
      const provider = agent.runner?.provider ?? '<proveedor>';
      const local = agent.runner?.baseURL !== undefined && /^https?:\/\/(localhost|127\.0\.0\.1)/.test(agent.runner.baseURL);
      return [
        'Instalá OpenCode: `npm install -g opencode-ai` (el paquete se llama opencode-ai) o Homebrew; comprobá con `opencode --version`.',
        local
          ? `El proveedor "${provider}" es local: arrancá su servidor (p. ej. \`ollama serve\`) y descargá el modelo (\`ollama pull <modelo>\`).`
          : `Autenticá el proveedor "${provider}": \`opencode auth login\`, o definí su variable (envKey) en .env.`,
        'Confirmalo con `E2E_PROVIDER=<proveedor> E2E_MODEL=<modelo> pnpm e2e:opencode`.',
      ];
    }
  }
}

export interface AgentCheck {
  id: string;
  tipo: string;
  nombre: string;
  /** El agente se puede usar ahora (el binario o el proveedor responden). */
  listo: boolean;
  version: string | null;
  detalle: string | null;
  /** Variable de clave declarada y ausente del entorno (null si no aplica o está). */
  claveFaltante: string | null;
  pistas: string[];
}

export interface DoctorInput {
  nodeVersion: string;
  files: { env: boolean; agents: boolean; seeds: boolean; opencode: boolean };
  /** Error al leer agents.json (si lo hay): el resto del diagnóstico se omite. */
  agentsError: string | null;
  agents: Array<{ config: AgentConfig; probe: ProbeResult; keyPresent: boolean | null }>;
  portFree: boolean;
  port: number;
  uiBuilt: boolean;
}

export interface DoctorReport {
  ok: boolean;
  /** Problemas que impiden arrancar o usar nada. */
  errores: string[];
  /** Cosas a revisar que no impiden arrancar. */
  avisos: string[];
  agentes: AgentCheck[];
}

const nodeMajor = (version: string): number => Number(/^v?(\d+)/.exec(version)?.[1] ?? 0);

/** Convierte lo observado en un diagnóstico. Pura: no toca el disco ni la red. */
export function buildDoctorReport(input: DoctorInput): DoctorReport {
  const errores: string[] = [];
  const avisos: string[] = [];

  if (nodeMajor(input.nodeVersion) < 22) errores.push(`Node ${input.nodeVersion}: hace falta Node 22 o superior.`);
  if (!input.files.agents) errores.push('Falta agents.json: corré `pnpm configurar` (copia agents.example.json).');
  if (input.agentsError !== null) errores.push(`agents.json inválido: ${input.agentsError}`);
  if (!input.files.env) avisos.push('No hay .env: corré `pnpm configurar` (copia .env.example). Sin él el dev server de Vite no podrá usar la API.');
  if (!input.files.seeds) avisos.push('No hay seeds.json: no hay dominios ni proyectos precargados. Corré `pnpm configurar` y editá tus proyectos.');
  if (!input.portFree) avisos.push(`El puerto ${input.port} está ocupado: cambiá PORT en .env o cerrá lo que lo usa (¿ya está corriendo el dashboard?).`);
  if (!input.uiBuilt) avisos.push('La UI no está compilada: `pnpm build` (o usá `pnpm dev:web` para desarrollo).');

  const agentes = input.agents.map(({ config, probe, keyPresent }): AgentCheck => {
    const conn = resolveConnection(config);
    const claveFaltante = conn.auth.envKey !== undefined && keyPresent === false ? conn.auth.envKey : null;
    const runner = config.tipo === 'opencode' ? config.runner : undefined;
    const listo = probe.saludable && claveFaltante === null;
    const pistas = listo ? [] : [...(claveFaltante === null ? [] : [`Falta la variable ${claveFaltante}: definila en .env (el dashboard solo le pasa a este agente esa variable).`]), ...setupHints({ tipo: config.tipo, auth: conn.auth, ...(runner === undefined ? {} : { runner }) })];
    return { id: config.id, tipo: config.tipo, nombre: config.nombre, listo, version: probe.version ?? null, detalle: probe.detalle ?? null, claveFaltante, pistas };
  });

  if (input.agentsError === null && input.files.agents && !agentes.some((a) => a.listo)) {
    avisos.push('Ningún agente está listo todavía: el dashboard arranca igual, pero no podrá despachar tareas hasta que configures al menos uno (empezá por el que tengas).');
  }
  return { ok: errores.length === 0, errores, avisos, agentes };
}

export function formatReport(report: DoctorReport): string {
  const lines: string[] = ['Hephaestus — diagnóstico', ''];
  for (const a of report.agentes) {
    lines.push(`${a.listo ? '✓' : '✗'} ${a.nombre} (${a.id}, ${a.tipo})${a.version === null ? '' : ` — ${a.version}`}`);
    if (!a.listo && a.detalle !== null) lines.push(`    ${a.detalle}`);
    for (const pista of a.pistas) lines.push(`    → ${pista}`);
  }
  if (report.agentes.length > 0) lines.push('');
  for (const e of report.errores) lines.push(`✗ ${e}`);
  for (const w of report.avisos) lines.push(`! ${w}`);
  lines.push('', report.ok ? 'Listo para arrancar: pnpm start (o pnpm dev:server + pnpm dev:web).' : 'Hay errores que corregir antes de arrancar.');
  return lines.join('\n');
}

/** Observa la máquina real (archivos, binarios, puerto) y arma el diagnóstico. */
export async function runDoctor(baseDir: string, processEnv: NodeJS.ProcessEnv = process.env): Promise<DoctorReport> {
  const env = readEnv(processEnv, baseDir);
  const exists = (path: string): boolean => existsSync(resolve(baseDir, path));
  const files = { env: exists('.env'), agents: existsSync(env.agentsConfigPath), seeds: existsSync(env.seedsConfigPath), opencode: existsSync(env.opencodeConfigPath) };

  let agents: DoctorInput['agents'] = [];
  let agentsError: string | null = null;
  if (files.agents) {
    try {
      const config = await loadAgentsConfig(env.agentsConfigPath);
      const adapters = createAdapters(config, silentLogger, await loadOpenCodeProviders(env.opencodeConfigPath));
      agents = await Promise.all(
        config.agentes.map(async (agent) => {
          const probe = await adapters.get(agent.id)!.adapter.probe().catch((error: unknown) => ({ saludable: false, detalle: String(error) }));
          const key = resolveConnection(agent).auth.envKey;
          return { config: agent, probe, keyPresent: key === undefined ? null : (processEnv[key] ?? '') !== '' };
        }),
      );
    } catch (error) {
      agentsError = error instanceof Error ? error.message : String(error);
    }
  }

  return buildDoctorReport({
    nodeVersion: process.version,
    files,
    agentsError,
    agents,
    portFree: await isPortFree(env.port),
    port: env.port,
    uiBuilt: existsSync(resolve(env.webDist, 'index.html')),
  });
}
