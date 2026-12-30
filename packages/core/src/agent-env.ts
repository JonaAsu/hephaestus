/**
 * Entorno de los procesos de agente, construido DESDE CERO.
 *
 * Heredar `process.env` sería peligroso: una `ANTHROPIC_API_KEY` exportada en el shell que lanzó el
 * dashboard haría que Claude Code facturara por API en vez de usar la suscripción, y cualquier otro
 * secreto del entorno quedaría al alcance de un agente (y de lo que este ejecute).
 * Solo pasa una lista blanca mínima más las variables que el agente declare explícitamente.
 */

const BASE_KEYS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TERM', 'TZ'] as const;

export interface AgentEnvOptions {
  /** Nombres de variables a copiar del entorno base (p. ej. la `envKey` declarada del agente). */
  passthrough?: readonly string[];
  /** Variables fijas a agregar o pisar (tienen prioridad). */
  set?: Readonly<Record<string, string>>;
}

export function buildAgentEnv(
  base: Readonly<Record<string, string | undefined>>,
  options: AgentEnvOptions = {},
): Record<string, string> {
  const env: Record<string, string> = {};

  for (const key of [...BASE_KEYS, ...(options.passthrough ?? [])]) {
    const value = base[key];
    if (value !== undefined && value !== '') env[key] = value;
  }
  for (const [key, value] of Object.entries(options.set ?? {})) env[key] = value;

  return env;
}
