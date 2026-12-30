import type { AgentAdapter, AgentConfig } from '@aisd/core';

/** Un agente configurado junto con su adaptador. */
export interface AdapterEntry {
  adapter: AgentAdapter;
  config: AgentConfig;
}
