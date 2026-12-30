import type { AgentView } from '@aisd/core';
import type { RoleSummary } from '../../api/client';
import { SearchSelect } from '../../components/SearchSelect';
import { Toggle } from '../../components/Toggle';
import { permisoOptions, permisosFor, stepDefaults } from '../../lib/agent-defaults';
import { agentColor, tint } from '../../lib/agent-style';
import { roleOptions } from '../../lib/roles';
import { t } from '../../i18n';
import { isVerificationExtra, MAX_STEPS, VERIFICATION_EXTRA, type ExtraStep } from './task-form';

// Las opciones de permisos viven en lib (también las usan Agentes y la tarea nueva).
export { PERMISO_OPTIONS, permisoOptions } from '../../lib/agent-defaults';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber disabled:opacity-40';

const iconButton = 'rounded border border-line-strong px-1.5 py-0.5 text-xs text-ink-soft hover:bg-panel hover:text-ink disabled:opacity-30';

interface PipelineEditorProps {
  extras: ExtraStep[];
  agents: readonly AgentView[];
  roles: readonly RoleSummary[];
  /** Agente del paso 1: los pasos nuevos arrancan con otro agente si hay (lo habitual es implementar → revisar). */
  firstAgentId: string;
  /** Comandos de verificación de los componentes que toca la tarea (lo que ejecutaría un paso de verificación). */
  verificaciones?: ReadonlyArray<{ componente: string; comando: string }>;
  error?: string | undefined;
  onChange: (extras: ExtraStep[]) => void;
}

/** Pasos 2..n de un pipeline: cada uno con su agente, rol, modelo y esfuerzo; recibe el resultado del anterior. */
export function PipelineEditor({ extras, agents, roles, firstAgentId, verificaciones = [], error, onChange }: PipelineEditorProps) {
  const total = extras.length + 1;

  function add(): void {
    const agent = agents.find((a) => a.id !== firstAgentId) ?? agents.find((a) => a.id === firstAgentId);
    const rol = roles.find((r) => r.rol === 'revisar')?.rol ?? roles[0]?.rol ?? '';
    const { modelo, esfuerzo } = stepDefaults(agent);
    // Un paso que revisa arranca con el veredicto encendido: si pide cambios, vuelven solos al agente anterior.
    onChange([...extras, { ...(rol === 'revisar' ? { tipo: 'revision' as const } : {}), agentId: agent?.id ?? '', rol, modelo, esfuerzo, permisos: permisosFor(agent, rol) }]);
  }

  const update = (index: number, patch: Partial<ExtraStep>): void => onChange(extras.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const remove = (index: number): void => onChange(extras.filter((_, i) => i !== index));
  function move(index: number, delta: -1 | 1): void {
    const next = [...extras];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  }

  function pickAgent(index: number, agentId: string): void {
    const agent = agents.find((a) => a.id === agentId);
    // Modelo, esfuerzo y permisos dependen del agente: vuelven a los suyos por defecto al cambiarlo.
    const { modelo, esfuerzo } = stepDefaults(agent);
    update(index, { agentId, modelo, esfuerzo, permisos: permisosFor(agent, extras[index]?.rol ?? '') });
  }

  function pickRol(index: number, rol: string): void {
    // Una plantilla que solo revisa arranca en solo lectura; las demás, con los permisos del agente.
    update(index, { rol, permisos: permisosFor(agents.find((a) => a.id === extras[index]?.agentId), rol) });
  }

  return (
    <fieldset className="space-y-3 rounded-xl border border-line bg-card p-4">
      <legend className="px-1 text-xs font-semibold text-ink-soft">{t('Pasos siguientes (pipeline)')}</legend>
      <p className="text-xs text-ink-mute">
        {t('Cada paso recibe el resultado del anterior: el resumen, los archivos modificados y el diff. Si uno falla, se reintenta desde ese paso.')}
      </p>

      <ol className="space-y-3">
        {extras.map((step, index) => {
          const n = index + 2;
          const agent = agents.find((a) => a.id === step.agentId);
          if (isVerificationExtra(step)) {
            return (
              <li key={index} className="space-y-2 rounded-lg border border-ok/40 bg-panel p-3" aria-label={t('Paso {n}', { n })}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-ink-mute">{t('Paso {n}', { n })}</span>
                  <span className="rounded-md border border-ok/50 px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold text-ok">{t('verificación')}</span>
                  <span className="flex-grow" />
                  <button type="button" className={iconButton} onClick={() => move(index, -1)} disabled={index === 0} aria-label={t('Subir paso {n}', { n })}>↑</button>
                  <button type="button" className={iconButton} onClick={() => move(index, 1)} disabled={index === extras.length - 1} aria-label={t('Bajar paso {n}', { n })}>↓</button>
                  <button type="button" className={`${iconButton} hover:border-bad hover:text-bad`} onClick={() => remove(index)} aria-label={t('Quitar paso {n}', { n })}>{t('Quitar')}</button>
                </div>
                <p className="text-xs text-ink-soft">
                  {t('Sin modelo: ejecuta el comando de verificación de cada componente de la tarea. Si falla, le devuelve la salida al agente del paso anterior para que lo corrija y vuelve a verificar.')}
                </p>
                {verificaciones.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {verificaciones.map((v) => (
                      <li key={v.componente} className="flex flex-wrap gap-x-2">
                        <span className="text-ink-mute">{v.componente}</span>
                        <code className="break-all font-mono text-ink">{v.comando}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p role="status" className="text-xs text-amber-soft">
                    {t('Ningún componente de la tarea tiene un comando de verificación: cargalo en Proyectos → Componentes para poder encolarla.')}
                  </p>
                )}
              </li>
            );
          }
          return (
            <li key={index} className="space-y-2 rounded-lg border border-line-strong bg-panel p-3" aria-label={t('Paso {n}', { n })}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-ink-mute">{t('Paso {n}', { n })}</span>
                {agent && (
                  <span className="rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold" style={tint(agentColor(agent.id, agent.tipo))}>
                    {agent.id}
                  </span>
                )}
                <span className="flex-grow" />
                <button type="button" className={iconButton} onClick={() => move(index, -1)} disabled={index === 0} aria-label={t('Subir paso {n}', { n })}>↑</button>
                <button type="button" className={iconButton} onClick={() => move(index, 1)} disabled={index === extras.length - 1} aria-label={t('Bajar paso {n}', { n })}>↓</button>
                <button type="button" className={`${iconButton} hover:border-bad hover:text-bad`} onClick={() => remove(index)} aria-label={t('Quitar paso {n}', { n })}>{t('Quitar')}</button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                <SearchSelect
                  label={t('Agente del paso {n}', { n })}
                  placeholder={t('Agente…')}
                  value={step.agentId}
                  className={field}
                  options={[{ id: '', label: t('Agente…') }, ...agents.map((a) => ({ id: a.id, label: a.nombre }))]}
                  onPick={(agentId) => pickAgent(index, agentId)}
                />
                <SearchSelect
                  label={t('Plantilla del paso {n}', { n })}
                  placeholder={t('Plantilla…')}
                  value={step.rol}
                  className={field}
                  options={roleOptions(roles)}
                  onPick={(rol) => pickRol(index, rol)}
                />
                <SearchSelect
                  label={t('Modelo del paso {n}', { n })}
                  placeholder={t('modelo')}
                  value={step.modelo}
                  className={`${field} font-mono`}
                  disabled={!agent}
                  options={(agent?.modelos ?? []).map((m) => ({ id: m, label: m }))}
                  onPick={(modelo) => update(index, { modelo })}
                />
                <SearchSelect
                  label={t('Esfuerzo del paso {n}', { n })}
                  placeholder={t('Por defecto')}
                  value={step.esfuerzo}
                  className={field}
                  disabled={!agent || agent.esfuerzos.length === 0}
                  options={[{ id: '', label: t('Por defecto') }, ...(agent?.esfuerzos ?? []).map((level) => ({ id: level, label: level }))]}
                  onPick={(esfuerzo) => update(index, { esfuerzo })}
                />
                <SearchSelect
                  label={t('Permisos del paso {n}', { n })}
                  placeholder={t('Manual (preguntar)')}
                  value={step.permisos}
                  className={field}
                  disabled={!agent || (agent.capacidades.modosPermiso?.length ?? 0) === 0}
                  options={permisoOptions(agent?.capacidades.modosPermiso ?? [])}
                  onPick={(permisos) => update(index, { permisos })}
                />
              </div>
              <label className="flex items-start gap-3 text-sm">
                <Toggle size="sm" className="mt-0.5" label={t('Su veredicto decide (paso {n})', { n })} checked={step.tipo === 'revision'} onChange={(on) => update(index, { tipo: on ? 'revision' : 'agente' })} />
                <span>
                  {t('Su veredicto decide')}
                  <span className="block text-xs text-ink-mute">
                    {t('El agente termina con «aprobado» o «cambios». Si pide cambios, vuelven solos al agente del paso anterior para que los corrija, y después se revisa de nuevo.')}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ol>

      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-dashed border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-panel hover:text-ink disabled:opacity-50" onClick={add} disabled={total >= MAX_STEPS}>
          {t('+ Agregar paso')}
        </button>
        <button
          type="button"
          className="rounded-lg border border-dashed border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-panel hover:text-ink disabled:opacity-50"
          onClick={() => onChange([...extras, { ...VERIFICATION_EXTRA }])}
          disabled={total >= MAX_STEPS}
          title={t('Corre los tests, el lint o el build del componente y, si falla, se lo devuelve al agente')}
        >
          {t('+ Agregar verificación')}
        </button>
      </div>
    </fieldset>
  );
}
