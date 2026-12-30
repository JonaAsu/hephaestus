import { z } from 'zod';
import type { Facturacion } from './entities';
import { PERMISO_MODOS } from './ports/agent-adapter';

export class ConfigError extends Error {
  constructor(
    readonly source: string,
    readonly problems: string[],
  ) {
    super(`Configuración inválida en ${source}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

function problemsFrom(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(raíz)';
    return `${path}: ${issue.message}`;
  });
}

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'debe ser un slug en minúsculas (letras, números y guiones; empieza con letra)');

const envVarName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'debe ser un nombre de variable de entorno (MAYÚSCULAS_Y_GUIONES_BAJOS)');

const auth = z
  .strictObject({
    modo: z.enum(['suscripcion', 'login-chatgpt', 'api-key', 'ninguna']).optional(),
    // Se guarda el NOMBRE de la variable, jamás su valor.
    envKey: envVarName.optional(),
  })
  .default({});

/**
 * Segunda conexión de un agente que se puede usar por CLI **o** por API (Claude, Codex): `auth` describe la conexión
 * CLI (suscripción / login) y `api` la de clave. Ambas conviven en el archivo y `conexion` elige a cuál apunta el agente.
 */
const apiConnection = z.strictObject({
  /** Se guarda el NOMBRE de la variable, jamás su valor. */
  envKey: envVarName,
  /** Modelos de esta conexión; si se omite, valen los de `modelos`. */
  modelos: z.array(z.string().min(1)).optional(),
});

const dualConnection = {
  api: apiConnection.optional(),
  conexion: z.enum(['cli', 'api']).optional(),
};

const agentBase = {
  id: slug,
  nombre: z.string().min(1),
  // Modelos y esfuerzos son SUGERENCIAS (la UI acepta texto libre y probe() descubre los reales).
  modelos: z.array(z.string().min(1)).default([]),
  esfuerzos: z.array(z.string().min(1)).default([]),
  rolDefault: slug.optional(),
  /** Valores con los que arranca una tarea nueva con este agente (se cambian en cada tarea). */
  modeloDefault: z.string().min(1).optional(),
  esfuerzoDefault: z.string().min(1).optional(),
  permisosDefault: z.enum(PERMISO_MODOS).optional(),
  /** Agente que retoma un paso si este falla (una sola vez por paso). */
  respaldo: slug.optional(),
  /** Ruta al binario del CLI (por defecto el que esté en PATH o el empaquetado del SDK). */
  ejecutable: z.string().min(1).optional(),
  auth,
};

export const AGENT_TIPOS = ['claude', 'codex', 'qwen', 'opencode'] as const;
export type AgentTipo = (typeof AGENT_TIPOS)[number];

const agentSchema = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('claude'), ...agentBase, ...dualConnection }),
  z.strictObject({
    tipo: z.literal('codex'),
    ...agentBase,
    ...dualConnection,
    /** Cargar el `config.toml` de Codex del usuario (MCP, plugins…). Por defecto no: ver `CodexAdapterOptions`. */
    usarConfigUsuario: z.boolean().optional(),
  }),
  z.strictObject({ tipo: z.literal('qwen'), ...agentBase }),
  z.strictObject({
    tipo: z.literal('opencode'),
    ...agentBase,
    runner: z.strictObject({
      provider: z.string().min(1),
      baseURL: z.url().optional(),
    }),
  }),
]);

const agentsConfigSchema = z
  .strictObject({
    agentes: z.array(agentSchema).min(1, 'debe declarar al menos un agente'),
  })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    config.agentes.forEach((agente, index) => {
      if (seen.has(agente.id)) {
        ctx.addIssue({ code: 'custom', path: ['agentes', index, 'id'], message: `id duplicado: "${agente.id}"` });
      }
      seen.add(agente.id);

      if ('api' in agente || 'conexion' in agente) {
        if (agente.conexion === 'api' && agente.api === undefined) {
          ctx.addIssue({ code: 'custom', path: ['agentes', index, 'conexion'], message: 'conexion "api" requiere el bloque "api" con su envKey' });
        }
        if (agente.api !== undefined && agente.auth.modo === 'api-key') {
          ctx.addIssue({
            code: 'custom',
            path: ['agentes', index, 'auth'],
            message: 'con un bloque "api", "auth" describe la conexión CLI: no puede ser "api-key" (la clave va en "api.envKey")',
          });
        }
      }

      // Suscripción + clave de API es contradictorio y cambia la facturación sin avisar.
      if (agente.auth.modo === 'suscripcion' && agente.auth.envKey !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['agentes', index, 'auth'],
          message: 'modo "suscripcion" no admite envKey (una clave de API cambiaría la facturación a pago por uso)',
        });
      }
    });
  });

export type AgentConfig = z.infer<typeof agentSchema>;
export type AgentsConfig = z.infer<typeof agentsConfigSchema>;

export type ConnectionId = 'cli' | 'api';

export interface ResolvedConnection {
  /** Conexión a la que apunta el agente hoy. */
  activa: ConnectionId;
  /** Cuáles están configuradas ('cli' siempre; 'api' solo si hay bloque `api`). */
  disponibles: ConnectionId[];
  auth: AgentConfig['auth'];
  modelos: string[];
}

/** Autenticación y modelos EFECTIVOS de un agente según la conexión activa. Todo el sistema consulta esto, no `auth`/`modelos` crudos. */
export function resolveConnection(agent: AgentConfig): ResolvedConnection {
  const api = 'api' in agent ? agent.api : undefined;
  const wanted = 'conexion' in agent ? agent.conexion : undefined;
  if (api !== undefined && wanted === 'api') {
    return { activa: 'api', disponibles: ['cli', 'api'], auth: { modo: 'api-key' as const, envKey: api.envKey }, modelos: api.modelos ?? agent.modelos };
  }
  return { activa: 'cli', disponibles: api === undefined ? ['cli'] : ['cli', 'api'], auth: agent.auth, modelos: agent.modelos };
}

/**
 * Cómo se paga lo que consume el agente con su conexión activa: `suscripcion` (Claude Pro/Max, ChatGPT: el costo de
 * un run es el equivalente en precio de API, no plata gastada) o `api` (pago por uso). null = no se sabe o no se paga
 * (modelo local, `ninguna`).
 */
export function facturacionOf(agent: AgentConfig): Facturacion | null {
  const { auth } = resolveConnection(agent);
  if (auth.modo === 'api-key') return 'api';
  if (auth.modo === 'suscripcion' || auth.modo === 'login-chatgpt') return 'suscripcion';
  // Sin modo declarado, Claude Code y Codex usan el login de su CLI (la suscripción).
  if (auth.modo === undefined && auth.envKey === undefined && (agent.tipo === 'claude' || agent.tipo === 'codex')) return 'suscripcion';
  return null;
}

export function parseAgentsConfig(raw: unknown, source = 'agents.json'): AgentsConfig {
  // Un `tipo` desconocido merece un mensaje que liste los soportados, no el error genérico de la unión.
  if (typeof raw === 'object' && raw !== null && 'agentes' in raw && Array.isArray(raw.agentes)) {
    const problems: string[] = [];
    raw.agentes.forEach((entry: unknown, index: number) => {
      const tipo = typeof entry === 'object' && entry !== null && 'tipo' in entry ? entry.tipo : undefined;
      if (tipo === undefined || !AGENT_TIPOS.includes(tipo as AgentTipo)) {
        problems.push(
          `agentes.${index}.tipo: "${String(tipo)}" no es un tipo soportado (soportados: ${AGENT_TIPOS.join(', ')})`,
        );
      }
    });
    if (problems.length > 0) throw new ConfigError(source, problems);
  }

  const result = agentsConfigSchema.safeParse(raw);
  if (!result.success) throw new ConfigError(source, problemsFrom(result.error));
  return result.data;
}

// --- Seeds ------------------------------------------------------------------

const componentSchema = z.strictObject({
  nombre: z.string().min(1),
  tipo: z.enum(['api', 'front', 'otro']),
  cwd: z.string().min(1),
  // URL de la app en ejecución. Solo destinos locales; se valida al usarla, no al guardar.
  url: z.url().optional(),
  // Comando que comprueba que el componente funciona (lo corren los pasos de verificación de un pipeline).
  verificacion: z.string().min(1).max(500).optional(),
});

const projectSchema = z.strictObject({
  nombre: z.string().min(1),
  descripcion: z.string().optional(),
  componentes: z.array(componentSchema).default([]),
});

const domainSchema = z.strictObject({
  nombre: z.string().min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'debe ser un color hex #RRGGBB'),
  proyectos: z.array(projectSchema).default([]),
});

const seedsSchema = z
  .strictObject({ dominios: z.array(domainSchema).min(1, 'debe declarar al menos un dominio') })
  .superRefine((seeds, ctx) => {
    const dominios = new Set<string>();
    seeds.dominios.forEach((dominio, d) => {
      if (dominios.has(dominio.nombre)) {
        ctx.addIssue({ code: 'custom', path: ['dominios', d, 'nombre'], message: `dominio duplicado: "${dominio.nombre}"` });
      }
      dominios.add(dominio.nombre);
      const proyectos = new Set<string>();
      dominio.proyectos.forEach((proyecto, p) => {
        if (proyectos.has(proyecto.nombre)) {
          ctx.addIssue({
            code: 'custom',
            path: ['dominios', d, 'proyectos', p, 'nombre'],
            message: `proyecto duplicado en "${dominio.nombre}": "${proyecto.nombre}"`,
          });
        }
        proyectos.add(proyecto.nombre);
      });
    });
  });

export type SeedsConfig = z.infer<typeof seedsSchema>;

export function parseSeedsConfig(raw: unknown, source = 'seeds.json'): SeedsConfig {
  const result = seedsSchema.safeParse(raw);
  if (!result.success) throw new ConfigError(source, problemsFrom(result.error));
  return result.data;
}
