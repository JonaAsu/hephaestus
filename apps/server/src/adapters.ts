import { ClaudeAdapter, CodexAdapter, normalizeProviderBlock, OPENAI_COMPATIBLE_PACKAGE, OpenCodeAdapter, QwenAdapter, type ProviderBlock } from '@aisd/adapters';
import type { AgentConfig, AgentsConfig, Logger } from '@aisd/core';
import type { OpenCodeProviders } from './config/files';
import type { AdapterEntry } from './services/run-service';

type OpenCodeAgent = Extract<AgentConfig, { tipo: 'opencode' }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Bloque de proveedor que se le inyecta a OpenCode para un agente, a partir de `opencode.json` y de lo declarado
 * en `agents.json` (`runner.baseURL`, `modelos`, `esfuerzos`, `auth.envKey`), en el formato de OpenCode 2
 * (`package` + `settings`). Es lo que permite sumar un proveedor OpenAI-compatible sin tocar código: alcanza con
 * declarar el agente.
 *
 * - Sin bloque ni `baseURL`: proveedor de fábrica de OpenCode (p. ej. `deepseek`) → no se inyecta nada.
 * - Con `baseURL` y sin bloque: se sintetiza uno OpenAI-compatible.
 * - Los `modelos` declarados que falten en un bloque personalizado se agregan (OpenCode solo conoce los listados),
 *   con los `esfuerzos` del agente como variantes (`modelo#esfuerzo`).
 */
export function resolveProviderBlock(agent: OpenCodeAgent, providers: OpenCodeProviders): ProviderBlock | undefined {
  const declared = providers[agent.runner.provider];
  const baseURL = agent.runner.baseURL;
  if (declared === undefined && baseURL === undefined) return undefined;

  const block: ProviderBlock = declared === undefined ? { package: OPENAI_COMPATIBLE_PACKAGE, name: agent.nombre } : normalizeProviderBlock(declared);
  const settings: Record<string, unknown> = isRecord(block['settings']) ? { ...block['settings'] } : {};
  if (baseURL !== undefined) settings['baseURL'] = baseURL;
  if (settings['apiKey'] === undefined && agent.auth.envKey !== undefined) settings['apiKey'] = `{env:${agent.auth.envKey}}`;
  block['settings'] = settings;

  const models: Record<string, unknown> = isRecord(block['models']) ? { ...block['models'] } : {};
  const variants = agent.esfuerzos.map((id) => ({ id, settings: { reasoningEffort: id } }));
  for (const modelo of agent.modelos) if (models[modelo] === undefined) models[modelo] = { name: modelo, ...(variants.length === 0 ? {} : { variants }) };
  block['models'] = models;
  return block;
}

/**
 * Instancia un adaptador por cada agente declarado. Los tipos cuyo adaptador todavía no existe se
 * omiten con una advertencia (en vez de impedir el arranque): la configuración puede declarar de más.
 */
export function createAdapters(config: AgentsConfig, logger: Logger, providers: OpenCodeProviders = {}): Map<string, AdapterEntry> {
  const adapters = new Map<string, AdapterEntry>();
  const executable = (agent: AgentConfig) => (agent.ejecutable === undefined ? {} : { executablePath: agent.ejecutable });

  for (const agent of config.agentes) {
    switch (agent.tipo) {
      case 'claude':
        adapters.set(agent.id, { config: agent, adapter: new ClaudeAdapter({ id: agent.id, ...executable(agent) }) });
        break;
      case 'codex':
        adapters.set(agent.id, {
          config: agent,
          adapter: new CodexAdapter({ id: agent.id, ...executable(agent), ...(agent.esfuerzos.length === 0 ? {} : { esfuerzos: agent.esfuerzos }), ...(agent.usarConfigUsuario === undefined ? {} : { usarConfigUsuario: agent.usarConfigUsuario }) }),
        });
        break;
      case 'qwen':
        adapters.set(agent.id, { config: agent, adapter: new QwenAdapter({ id: agent.id, ...executable(agent) }) });
        break;
      case 'opencode': {
        const block = resolveProviderBlock(agent, providers);
        adapters.set(agent.id, {
          config: agent,
          adapter: new OpenCodeAdapter({
            id: agent.id,
            ...executable(agent),
            provider: agent.runner.provider,
            esfuerzos: agent.esfuerzos,
            ...(block === undefined ? {} : { providerBlock: block }),
          }),
        });
        break;
      }
    }
  }
  logger.info({ agentes: [...adapters.keys()] }, 'agentes instanciados');
  return adapters;
}
