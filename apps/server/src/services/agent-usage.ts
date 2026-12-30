import { buildAgentEnv, facturacionOf, NotFoundError, type AgentUsage, type Logger, type PlanUsage, type UnitOfWork } from '@aisd/core';
import type { AdapterEntry } from './adapters';
import { sumUsage } from './report-service';
import type { SettingsService } from './settings-service';
import { startOfLocalDay } from './worker';

/** Cuánto se reutiliza una consulta de límites: abrir la pantalla seguido no arranca un CLI cada vez. */
export const PLAN_CACHE_MS = 60_000;
const DAY_MS = 86_400_000;
const MS_PER_MINUTE = 60_000;

type PlanResult = Pick<AgentUsage, 'plan' | 'planMotivo' | 'planError'>;

export interface AgentUsageDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  settings: SettingsService;
  logger: Logger;
  processEnv: Readonly<Record<string, string | undefined>>;
  now?: () => number;
}

/**
 * El panel de uso de cada agente en Agentes: cuánto le queda del plan de su suscripción (lo informa el propio agente),
 * cuánto corrió desde Hephaestus y los topes del tablero.
 */
export class AgentUsageService {
  private readonly cache = new Map<string, { at: number; result: Promise<PlanResult> }>();
  private readonly now: () => number;

  constructor(private readonly deps: AgentUsageDeps) {
    this.now = deps.now ?? Date.now;
  }

  async usage(agentId: string, options: { refrescar?: boolean } = {}): Promise<AgentUsage> {
    const entry = this.deps.adapters.get(agentId);
    if (entry === undefined) throw new NotFoundError('agente', agentId);
    const now = this.now();
    const hoyDesde = startOfLocalDay(now);
    const { repos } = this.deps.uow;
    const [plan, hoy, semana, settings, usoDiarioMs] = await Promise.all([
      this.plan(entry, options.refrescar === true),
      repos.runs.usageSummary({ desde: hoyDesde }),
      repos.runs.usageSummary({ desde: hoyDesde - 6 * DAY_MS }),
      this.deps.settings.get(),
      repos.runs.wallTimeSince(hoyDesde, now),
    ]);
    const propias = <T extends { agentId: string }>(rows: readonly T[]) => rows.filter((r) => r.agentId === agentId);
    return {
      agentId,
      ...plan,
      hoy: sumUsage(propias(hoy)),
      semana: sumUsage(propias(semana)),
      topes: {
        presupuestoDiarioMin: settings.presupuestoDiarioMin,
        usoDiarioMin: Math.round((usoDiarioMs / MS_PER_MINUTE) * 10) / 10,
      },
    };
  }

  private plan(entry: AdapterEntry, refrescar: boolean): Promise<PlanResult> {
    const cached = this.cache.get(entry.config.id);
    if (!refrescar && cached !== undefined && this.now() - cached.at < PLAN_CACHE_MS) return cached.result;
    const result = this.fetchPlan(entry);
    this.cache.set(entry.config.id, { at: this.now(), result });
    return result;
  }

  private async fetchPlan({ adapter, config }: AdapterEntry): Promise<PlanResult> {
    // Con una clave de API no hay plan que medir: se paga por uso.
    if (facturacionOf(config) === 'api') return { plan: null, planMotivo: 'api', planError: null };
    if (adapter.planUsage === undefined) return { plan: null, planMotivo: 'no-soportado', planError: null };
    try {
      // El entorno de un run con la suscripción: sin ninguna clave, para que la consulta mida el plan y no una API.
      const plan: PlanUsage | null = await adapter.planUsage(buildAgentEnv(this.deps.processEnv));
      return plan === null ? { plan: null, planMotivo: 'sin-datos', planError: null } : { plan, planMotivo: null, planError: null };
    } catch (error) {
      this.deps.logger.warn({ err: error, agentId: config.id }, 'no se pudieron consultar los límites del plan');
      return { plan: null, planMotivo: 'error', planError: error instanceof Error ? error.message : String(error) };
    }
  }
}
