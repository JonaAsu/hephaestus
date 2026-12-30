import { Select } from '../../components/Select';
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, ApiError, type AgentSummary, type DispatchInput, type ProjectSummary } from '../../api/client';
import { useAgents, useProjects, useSessions } from '../../api/hooks';
import { formatRelative, shortPath } from '../../lib/format';
import { t } from '../../i18n';

const MAX_SESSIONS = 40;

const field = 'w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-sm text-ink outline-none focus:border-amber';
const label = 'mb-1 block text-xs font-semibold text-ink-soft';

/** Proyectos agrupados por dominio, en el orden en que llegan. */
function groupByDomain(projects: ProjectSummary[]): Array<[string, ProjectSummary[]]> {
  const groups = new Map<string, ProjectSummary[]>();
  for (const project of projects) {
    const key = project.dominio?.nombre ?? t('Sin dominio');
    groups.set(key, [...(groups.get(key) ?? []), project]);
  }
  return [...groups.entries()];
}

/** Valida lo mínimo en el cliente; el servidor valida de verdad (esto solo evita viajes inútiles). */
export function buildDispatchInput(values: {
  projectId: string;
  agentId: string;
  prompt: string;
  modelo: string;
  esfuerzo: string;
  sessionRef: string;
  budget: string;
}): { ok: true; input: DispatchInput } | { ok: false; error: string } {
  if (values.projectId === '') return { ok: false, error: t('Elegí un proyecto.') };
  if (values.agentId === '') return { ok: false, error: t('Elegí un agente.') };
  if (values.modelo.trim() === '') return { ok: false, error: t('Indicá el modelo.') };
  if (values.prompt.trim() === '') return { ok: false, error: t('Escribí qué tiene que hacer el agente.') };

  let budgetUsd: number | undefined;
  if (values.budget.trim() !== '') {
    budgetUsd = Number(values.budget);
    if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) return { ok: false, error: t('El presupuesto debe ser un número mayor que 0.') };
  }

  return {
    ok: true,
    input: {
      projectId: values.projectId,
      agentId: values.agentId,
      prompt: values.prompt,
      modelo: values.modelo.trim(),
      ...(values.esfuerzo === '' ? {} : { esfuerzo: values.esfuerzo }),
      ...(values.sessionRef === '' ? {} : { sessionRef: values.sessionRef }),
      ...(budgetUsd === undefined ? {} : { budgetUsd }),
    },
  };
}

/**
 * Despacho directo. Con `nueva` es el formulario de «Nueva sesión» (módulo Sesiones): siempre abre una sesión nueva en el
 * directorio del proyecto, sin elegir una existente, y `proyectoInicial` lo deja preelegido.
 */
export function DispatchForm({ onStarted, nueva = false, proyectoInicial = '', embebido = false }: { onStarted: (runId: string) => void; embebido?: boolean; nueva?: boolean; proyectoInicial?: string }) {
  const agents = useAgents();
  const projects = useProjects();

  const [projectId, setProjectId] = useState(proyectoInicial);
  const [agentId, setAgentId] = useState('');
  const [modelo, setModelo] = useState('');
  const [esfuerzo, setEsfuerzo] = useState('');
  const [sessionRef, setSessionRef] = useState('');
  const [prompt, setPrompt] = useState('');
  const [budget, setBudget] = useState('');
  const [clientError, setClientError] = useState<string | null>(null);

  const agent: AgentSummary | undefined = agents.data?.find((a) => a.id === agentId);
  const sessions = useSessions(agentId);
  const recentSessions = [...(sessions.data ?? [])].sort((a, b) => b.ultimaActividad - a.ultimaActividad).slice(0, MAX_SESSIONS);

  const dispatch = useMutation({
    mutationFn: api.dispatch,
    onSuccess: ({ runId }) => {
      setPrompt('');
      onStarted(runId);
    },
  });

  function pickAgent(id: string): void {
    setAgentId(id);
    setSessionRef('');
    setEsfuerzo('');
    const next = agents.data?.find((a) => a.id === id);
    setModelo(next?.modelos[0] ?? '');
    // Sin informe de costos no se puede imponer un tope en USD: se descarta el que hubiera.
    if (next?.capacidades.reporteCosto === false) setBudget('');
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    const result = buildDispatchInput({ projectId, agentId, prompt, modelo, esfuerzo, sessionRef, budget });
    if (!result.ok) return setClientError(result.error);
    setClientError(null);
    dispatch.mutate(result.input);
  }

  const serverError = dispatch.error instanceof ApiError ? dispatch.error : null;

  return (
    <form onSubmit={submit} className={nueva || embebido ? 'space-y-3' : 'space-y-3 rounded-xl border border-line bg-panel p-4'} aria-label={nueva ? t('Nueva sesión') : t('Despachar tarea')}>
      {!nueva && !embebido && <h2 className="text-base font-bold">{t('Despachar tarea')}</h2>}

      <div>
        <label htmlFor="d-project" className={label}>{t('Proyecto')}</label>
        <Select
          id="d-project"
          label={t('Proyecto')}
          placeholder={t('Elegí un proyecto…')}
          className={field}
          value={projectId}
          onChange={setProjectId}
          // El dominio va como contexto de cada proyecto (y también se busca por él), en vez de agrupar con <optgroup>.
          options={groupByDomain(projects.data ?? []).flatMap(([dominio, items]) => items.map((p) => ({ value: p.id, label: p.nombre, hint: dominio })))}
        />
        {projects.data?.length === 0 && <p className="mt-1 text-xs text-ink-mute">{t('No hay proyectos: cargá seeds.json.')}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="d-agent" className={label}>{t('Agente')}</label>
          <Select id="d-agent" label={t('Agente')} placeholder={t('Elegí…')} className={field} value={agentId} onChange={pickAgent} options={(agents.data ?? []).map((a) => ({ value: a.id, label: a.nombre }))} />
        </div>
        <div>
          <label htmlFor="d-effort" className={label}>{t('Esfuerzo')}</label>
          <Select
            id="d-effort"
            label={t('Esfuerzo')}
            className={field}
            value={esfuerzo}
            onChange={setEsfuerzo}
            disabled={!agent || agent.esfuerzos.length === 0}
            options={[{ value: '', label: t('Por defecto') }, ...(agent?.esfuerzos ?? []).map((level) => ({ value: level, label: level }))]}
          />
        </div>
      </div>

      <div>
        <label htmlFor="d-model" className={label}>{t('Modelo')}</label>
        <input id="d-model" className={`${field} font-mono`} list="d-model-list" value={modelo} onChange={(e) => setModelo(e.target.value)} placeholder="sonnet" /* i18n-ignore: ejemplo de nombre de modelo */ />
        <datalist id="d-model-list">
          {agent?.modelos.map((m) => <option key={m} value={m} />)}
        </datalist>
      </div>

      {!nueva && (
        <div>
          <label htmlFor="d-session" className={label}>{t('Sesión')}</label>
          <Select
            id="d-session"
            label={t('Sesión')}
            className={field}
            value={sessionRef}
            onChange={setSessionRef}
            disabled={agentId === ''}
            options={[
              { value: '', label: t('Sesión nueva (en el directorio del proyecto)') },
              ...recentSessions.map((s) => ({ value: s.sessionRef, label: (s.titulo ?? s.sessionRef).slice(0, 50), hint: `${shortPath(s.cwd)} · ${formatRelative(s.ultimaActividad)}` })),
            ]}
          />
          {sessions.isError && <p className="mt-1 text-xs text-bad">{t('No se pudieron listar las sesiones.')}</p>}
        </div>
      )}

      <div>
        <label htmlFor="d-prompt" className={label}>{t('Tarea')}</label>
        <textarea id="d-prompt" className={`${field} min-h-28 resize-y`} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t('Qué tiene que hacer el agente…')} />
      </div>

      {agent?.capacidades.reporteCosto === false ? (
        <p className="text-xs text-ink-mute">{t('{agente} no informa su costo mientras corre, así que no admite un tope en USD: el único tope es el tiempo máximo por run (Configuración).', { agente: agent.nombre })}</p>
      ) : (
        <div>
          <label htmlFor="d-budget" className={label}>{t('Presupuesto máximo (USD, opcional)')}</label>
          <input id="d-budget" className={`${field} font-mono`} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="1.00" />
        </div>
      )}

      {clientError && <p role="alert" className="text-sm text-bad">{clientError}</p>}
      {serverError && (
        <div role="alert" className="text-sm text-bad">
          <p>{serverError.message}</p>
          {serverError.detalles?.map((d) => <p key={d.campo} className="text-xs">• {d.campo}: {d.mensaje}</p>)}
        </div>
      )}

      <button
        type="submit"
        disabled={dispatch.isPending}
        className="w-full rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50"
      >
        {dispatch.isPending ? (nueva ? t('Iniciando…') : t('Despachando…')) : nueva ? t('Iniciar sesión') : t('Despachar')}
      </button>
    </form>
  );
}
