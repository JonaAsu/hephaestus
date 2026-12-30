import { Select } from '../../components/Select';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentUsage, AgentView, PermisoModo, UsageTotals } from '@aisd/core';
import { permisoLabel, permisoOptions } from '../../lib/agent-defaults';
import { api } from '../../api/client';
import { useAgents, useRoles, useSettings } from '../../api/hooks';
import { agentColor, tint } from '../../lib/agent-style';
import { formatDuration, formatNewTokens, formatRelative, formatUsdPair } from '../../lib/format';
import { msg, plural, t, tn } from '../../i18n';
import { capabilityLines, effectivePercent, formatModels, limitLabel, loadOpened, parseModels, saveOpened, planLabel, resetLabel, statusOf, withDetected, type Tone } from './agents-model';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber';
const label = 'mb-1 block text-xs font-semibold text-ink-soft';
const button = 'rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-overlay hover:text-ink disabled:opacity-50';

const TONE: Record<Tone, string> = {
  ok: 'border-ok/40 bg-ok/10 text-ok',
  bad: 'border-bad/40 bg-bad/10 text-bad',
  mute: 'border-line-strong bg-card text-ink-mute',
};

function Chip({ children }: { children: string }) {
  return <code className="rounded border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-[0.6875rem] text-ink-soft">{children}</code>;
}

export function AgentsPage() {
  const queryClient = useQueryClient();
  const agents = useAgents();
  const settings = useSettings();
  const defaultAgentId = settings.data?.valores.tareaAgente ?? '';
  const [error, setError] = useState<string | null>(null);
  // Qué tarjetas están abiertas. Mientras la persona no toque nada: todas. Después se recuerda lo que dejó (es una
  // comodidad de cada persona, en este navegador).
  const [opened, setOpened] = useState<ReadonlySet<string> | null>(loadOpened);
  const isOpen = (id: string): boolean => opened === null || opened.has(id);
  const updateOpened = (next: ReadonlySet<string>): void => {
    setOpened(next);
    saveOpened(next);
  };
  // El agente por defecto va primero (el resto conserva el orden del archivo).
  const ordered = [...(agents.data ?? [])].sort((x, y) => Number(y.id === defaultAgentId) - Number(x.id === defaultAgentId));
  const openIds = ordered.filter((a) => isOpen(a.id)).map((a) => a.id);
  const toggleCard = (id: string): void => updateOpened(new Set(isOpen(id) ? openIds.filter((x) => x !== id) : [...openIds, id]));
  const allOpen = ordered.length > 0 && openIds.length === ordered.length;

  // El "agente por defecto" (el preseleccionado al crear una tarea) se guarda en los ajustes; se puede fijar/quitar acá.
  const setDefaultAgent = useMutation({
    mutationFn: (id: string) => api.updateSettings({ tareaAgente: id }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => setError(e.message),
  });

  /** Reemplaza un agente en la caché con la respuesta del servidor (sin esperar otro pedido). */
  const replace = (updated: AgentView): void => {
    queryClient.setQueryData<AgentView[]>(['agents'], (current) => current?.map((a) => (a.id === updated.id ? updated : a)));
  };

  const probeAll = useMutation({
    mutationFn: api.probeAllAgents,
    onSuccess: (all) => {
      setError(null);
      queryClient.setQueryData(['agents'], all);
    },
    onError: (e) => setError(e.message),
  });

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5">
      <div className="mx-auto max-w-[100rem] space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1">
            <h1 className="text-lg font-bold max-md:sr-only">{t('Agentes')}</h1>
            <p className="text-sm text-ink-soft">{tn('Los agentes que declaraste en {archivo}, su estado real y lo que cada uno puede hacer.', { archivo: <code className="font-mono">{'agents.json'}</code> })}</p>
          </div>
          <button type="button" className={button} onClick={() => updateOpened(allOpen ? new Set() : new Set(ordered.map((a) => a.id)))} disabled={!agents.isSuccess || ordered.length === 0}>
            {allOpen ? t('Contraer todos') : t('Expandir todos')}
          </button>
          <button type="button" className={button} onClick={() => probeAll.mutate()} disabled={probeAll.isPending || !agents.isSuccess}>
            {probeAll.isPending ? t('Chequeando…') : t('Chequear todos')}
          </button>
        </div>

        {error && <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p>}
        {agents.isError && <p role="alert" className="text-sm text-bad">{t('No se pudieron cargar los agentes.')}</p>}
        {agents.isSuccess && agents.data.length === 0 && <p className="text-sm text-ink-soft">{t('No hay agentes configurados.')}</p>}

        <ul className="space-y-4">
          {ordered.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              isDefault={agent.id === defaultAgentId}
              savingDefault={setDefaultAgent.isPending}
              open={isOpen(agent.id)}
              onToggle={() => toggleCard(agent.id)}
              onToggleDefault={() => setDefaultAgent.mutate(agent.id === defaultAgentId ? '' : agent.id)}
              onChange={replace}
              onError={setError}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function AgentCard({ agent, isDefault, savingDefault, open, onToggle, onToggleDefault, onChange, onError }: { agent: AgentView; isDefault: boolean; savingDefault: boolean; open: boolean; onToggle: () => void; onToggleDefault: () => void; onChange: (a: AgentView) => void; onError: (message: string | null) => void }) {
  const roles = useRoles();
  const [editing, setEditing] = useState(false);
  const [nombre, setNombre] = useState(agent.nombre);
  const [modelos, setModelos] = useState(formatModels(agent.modelos));
  const [rolDefault, setRolDefault] = useState(agent.rolDefault ?? '');
  const [modeloDefault, setModeloDefault] = useState(agent.modeloDefault ?? '');
  const [esfuerzoDefault, setEsfuerzoDefault] = useState(agent.esfuerzoDefault ?? '');
  const [permisosDefault, setPermisosDefault] = useState<string>(agent.permisosDefault ?? '');
  const [respaldo, setRespaldo] = useState<string>(agent.respaldo ?? '');
  const otros = (useAgents().data ?? []).filter((a) => a.id !== agent.id);

  const probe = useMutation({
    mutationFn: () => api.probeAgent(agent.id),
    onSuccess: (updated) => {
      onError(null);
      onChange(updated);
    },
    onError: (e) => onError(e.message),
  });
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateAgent>[1]) => api.updateAgent(agent.id, patch),
    onSuccess: (updated) => {
      onError(null);
      onChange(updated);
      setEditing(false);
    },
    onError: (e) => onError(e.message),
  });

  // La clave es opcional en la edición: vacía = no se toca. Solo se ve mientras se escribe; después queda cifrada y no vuelve a mostrarse.
  const [clave, setClave] = useState('');
  const saveEdit = useMutation({
    mutationFn: async ({ patch, valor }: { patch: Parameters<typeof api.updateAgent>[1]; valor: string }) => {
      const updated = await api.updateAgent(agent.id, patch);
      return valor === '' ? updated : api.setAgentKey(agent.id, valor);
    },
    onSuccess: (updated) => {
      onError(null);
      setClave('');
      onChange(updated);
      setEditing(false);
    },
    onError: (e) => onError(e.message),
  });
  const clearKey = useMutation({
    mutationFn: () => api.clearAgentKey(agent.id),
    onSuccess: (updated) => {
      onError(null);
      onChange(updated);
    },
    onError: (e) => onError(e.message),
  });

  const status = statusOf(agent);
  const color = agentColor(agent.id, agent.tipo);
  const detected = agent.estado?.modelosDetectados ?? null;
  const missing = agent.discrepancias?.detectadosNoDeclarados ?? [];
  const unknown = agent.discrepancias?.declaradosNoDetectados ?? [];

  function startEdit(): void {
    setNombre(agent.nombre);
    setModelos(formatModels(agent.modelos));
    setRolDefault(agent.rolDefault ?? '');
    setModeloDefault(agent.modeloDefault ?? '');
    setEsfuerzoDefault(agent.esfuerzoDefault ?? '');
    setPermisosDefault(agent.permisosDefault ?? '');
    setRespaldo(agent.respaldo ?? '');
    setClave('');
    setEditing(true);
  }

  const bodyId = `agente-${agent.id}-cuerpo`;
  const nombreAgente = agent.nombre;

  return (
    <li className="overflow-hidden rounded-xl border border-l-4 border-line bg-panel" style={{ borderLeftColor: color }} aria-label={t('Agente {nombre}', { nombre: nombreAgente })}>
      {/* Cabecera: solo informa y pliega (toda ella es el botón). Las acciones viven dentro de la configuración. */}
      <h2 className="text-base font-bold">
        <button
          type="button"
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-left hover:bg-overlay/50"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={`${bodyId}-estado`}
          aria-label={t('Detalle de {nombre}', { nombre: nombreAgente })}
        >
          <span aria-hidden="true" className={`inline-block text-xs text-ink-mute transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className="rounded border px-2 py-0.5 font-mono text-[0.6875rem] font-bold uppercase" style={tint(color)}>{agent.tipo}</span>
          <span className="min-w-0 truncate" style={{ color }}>{nombreAgente}</span>
          <span id={`${bodyId}-estado`} className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className={`rounded-full border px-2.5 py-0.5 ${TONE[status.tone]}`}>{status.label}</span>
            {agent.clave !== null && <span className={`rounded-full border px-2.5 py-0.5 ${agent.clave.presente ? TONE.ok : agent.conexion.activa === 'api' ? TONE.bad : TONE.mute}`}>{agent.clave.presente ? t('API configurada') : t('Sin API configurada')}</span>}
            {agent.conexion.disponibles.length > 1 && (
              <span className="rounded-full border border-line-strong bg-card px-2.5 py-0.5 text-ink-soft">{agent.conexion.activa === 'cli' ? t('CLI (suscripción)') : t('API (clave)')}</span>
            )}
            {isDefault && <span className="rounded-full border border-amber/60 bg-amber/10 px-2.5 py-0.5 text-amber-soft">{t('★ Por defecto')}</span>}
          </span>
        </button>
      </h2>

      {/* Configuración y uso, del mismo alto (la grilla los estira). Cerrado, el formulario conserva lo escrito y el panel de uso no consulta nada. */}
      <div id={bodyId} className={`${open ? 'grid' : 'hidden'} grid-cols-[minmax(0,1fr)] gap-4 border-t border-line p-4 xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_26rem]`}>
    <section className="min-w-0 space-y-4 rounded-lg border border-line p-4" aria-label={t('Configuración de {nombre}', { nombre: nombreAgente })}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-44">
          <p className="font-mono text-xs text-ink-mute">
            {agent.id}
            {agent.estado?.version ? ` · ${agent.estado.version}` : ''}
            {agent.runner ? ` · ${t('proveedor {proveedor}', { proveedor: agent.runner.provider })}${agent.runner.baseURL ? ` (${agent.runner.baseURL})` : ''}` : ''}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={() => probe.mutate()} disabled={probe.isPending} aria-label={t('Chequear {nombre}', { nombre: nombreAgente })}>
            {probe.isPending ? t('Chequeando…') : t('Chequear')}
          </button>
          <button
            type="button"
            className={`${button} ${isDefault ? '' : 'hover:border-amber hover:text-amber-soft'}`}
            onClick={onToggleDefault}
            disabled={savingDefault}
            aria-pressed={isDefault}
            title={isDefault ? t('Dejar de usar {nombre} como agente por defecto de las tareas nuevas', { nombre: nombreAgente }) : t('Usar {nombre} como agente por defecto de las tareas nuevas', { nombre: nombreAgente })}
          >
            {isDefault ? t('Quitar por defecto') : t('Usar por defecto')}
          </button>
          {!editing && (
            <button type="button" className={button} onClick={startEdit} aria-label={t('Editar {nombre}', { nombre: nombreAgente })}>
              {t('Editar')}
            </button>
          )}
        </div>
      </div>

      {agent.estado?.detalle && <p className={`text-sm ${status.tone === 'bad' ? 'text-bad' : 'text-ink-soft'}`}>{agent.estado.detalle}</p>}
      {agent.estado?.ultimoProbeAt != null && <p className="text-xs text-ink-mute">{t('Chequeado {cuando}', { cuando: formatRelative(agent.estado.ultimoProbeAt) })}</p>}

      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs" aria-label={t('Capacidades')}>
        {capabilityLines(agent).map((line) => (
          <li key={line.texto} className={line.si ? 'text-ink-soft' : 'text-ink-mute line-through'}>
            <span aria-hidden="true">{line.si ? '✓' : '✗'} </span>
            {line.texto}
            <span className="sr-only"> {line.si ? t('(sí)') : t('(no)')}</span>
          </li>
        ))}
      </ul>

      {agent.conexion.disponibles.length > 1 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-card px-3 py-2" role="group" aria-label={t('Conexión de {nombre}', { nombre: nombreAgente })}>
          <span className="text-xs font-semibold text-ink-soft">{t('Apunta a')}</span>
          {(['cli', 'api'] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={agent.conexion.activa === c}
              disabled={save.isPending || agent.conexion.activa === c || (c === 'api' && agent.conexion.apiEnvKeyPresente === false)}
              title={c === 'api' && agent.conexion.apiEnvKeyPresente === false ? t('Cargá la clave de API desde Editar') : undefined}
              onClick={() => save.mutate({ conexion: c })}
              className={`rounded-lg border px-3 py-1 text-xs font-bold ${agent.conexion.activa === c ? 'border-amber bg-amber/15 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-panel hover:text-ink'}`}
            >
              {c === 'cli' ? t('CLI (suscripción)') : t('API (clave)')}
            </button>
          ))}
        </div>
      )}
      {agent.auth.modo !== null && agent.auth.envKey === null && <p className="text-sm text-ink-soft">{t('Autenticación: {modo}', { modo: agent.auth.modo })}</p>}
      {agent.ejecutable !== null && <p className="text-xs text-ink-mute">{tn('Binario: {ruta}', { ruta: <code className="font-mono">{agent.ejecutable}</code> })}</p>}

      {!editing && (
        <p className="text-xs text-ink-soft" aria-label={t('Valores por defecto de {nombre}', { nombre: agent.nombre })}>
          <span className="font-semibold">{t('Al elegir este agente:')}</span>{' '}
          <span className="font-mono">{agent.modeloDefault ?? agent.modelos[0] ?? '—'}</span>
          {agent.esfuerzos.length > 0 && ` · ${t('esfuerzo {nivel}', { nivel: agent.esfuerzoDefault ?? t('por defecto') })}`}
          {(agent.capacidades.modosPermiso?.length ?? 0) > 0 && ` · ${t('permisos: {modo}', { modo: permisoLabel(agent.permisosDefault ?? '') })}`}
          {` · ${agent.rolDefault === null ? t('sin plantilla') : (roles.data?.find((r) => r.rol === agent.rolDefault)?.titulo || agent.rolDefault)}`}
        </p>
      )}

      {!editing && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-ink-soft">{t('Modelos sugeridos')}{agent.conexion.disponibles.length > 1 ? ` (${agent.conexion.activa === 'api' ? 'API' : 'CLI'})` : ''}</p>
          <p className="flex flex-wrap gap-1.5">
            {agent.modelos.length === 0 && <span className="text-xs text-ink-mute">{t('ninguno (se escribe a mano al crear la tarea)')}</span>}
            {agent.modelos.map((m) => <Chip key={m}>{m}</Chip>)}
          </p>
          {unknown.length > 0 && (
            <p role="status" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">
              {t('Declarados pero el agente no los lista: {modelos}. Pueden estar mal escritos o haber sido retirados.', { modelos: unknown.join(', ') })}
            </p>
          )}
          {missing.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-xs text-ink-soft">
              <span className="min-w-0 flex-1 basis-60">{t('Disponibles sin declarar ({n}): {modelos}', { n: missing.length, modelos: `${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}` })}</span>
              <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate({ modelos: withDetected(agent.modelos, detected ?? []) })}>
                {t('Agregar a los sugeridos')}
              </button>
            </div>
          )}
        </div>
      )}

      {editing && (
        <form
          className="space-y-3 rounded-lg border border-line bg-card p-4"
          onSubmit={(event) => {
            event.preventDefault();
            saveEdit.mutate({
              patch: {
                nombre,
                modelos: parseModels(modelos),
                rolDefault: rolDefault === '' ? null : rolDefault,
                modeloDefault: modeloDefault.trim() === '' ? null : modeloDefault.trim(),
                ...(agent.esfuerzos.length > 0 ? { esfuerzoDefault: esfuerzoDefault === '' ? null : esfuerzoDefault } : {}),
                ...((agent.capacidades.modosPermiso?.length ?? 0) > 0 ? { permisosDefault: permisosDefault === '' ? null : (permisosDefault as PermisoModo) } : {}),
                ...(respaldo === (agent.respaldo ?? '') ? {} : { respaldo: respaldo === '' ? null : respaldo }),
              },
              valor: clave.trim(),
            });
          }}
        >
          <div>
            <label htmlFor={`n-${agent.id}`} className={label}>{t('Nombre')}</label>
            <input id={`n-${agent.id}`} className={field} value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`m-${agent.id}`} className={label}>{t('Modelos sugeridos (uno por línea)')}</label>
            <textarea id={`m-${agent.id}`} className={`${field} min-h-24 font-mono`} value={modelos} onChange={(e) => setModelos(e.target.value)} />
          </div>
          {otros.length > 0 && (
            <div>
              <label htmlFor={`rs-${agent.id}`} className={label}>{t('Agente de respaldo')}</label>
              <Select
                id={`rs-${agent.id}`}
                label={t('Agente de respaldo')}
                className={field}
                value={respaldo}
                onChange={setRespaldo}
                options={[{ value: '', label: t('Ninguno') }, ...otros.map((a) => ({ value: a.id, label: a.nombre, hint: a.id }))]}
              />
              <p className="mt-1 text-xs text-ink-mute">{t('Si un paso con este agente falla (límite alcanzado, CLI caído), se reintenta una vez con el de respaldo, con su modelo por defecto y en una sesión nueva.')}</p>
            </div>
          )}
          <fieldset className="space-y-3 rounded-lg border border-line p-3">
            <legend className="px-1 text-xs font-semibold text-ink-soft">{t('Por defecto en una tarea nueva')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`r-${agent.id}`} className={label}>{t('Plantilla por defecto')}</label>
                <Select
                  id={`r-${agent.id}`}
                  label={t('Plantilla por defecto')}
                  className={field}
                  value={rolDefault}
                  onChange={setRolDefault}
                  options={[{ value: '', label: t('Sin plantilla') }, ...(roles.data ?? []).map((r) => ({ value: r.rol, label: r.titulo || r.rol, hint: r.rol }))]}
                />
              </div>
              <div>
                <label htmlFor={`md-${agent.id}`} className={label}>{t('Modelo por defecto')}</label>
                <Select
                  id={`md-${agent.id}`}
                  label={t('Modelo por defecto')}
                  className={`${field} font-mono`}
                  value={modeloDefault}
                  onChange={setModeloDefault}
                  options={[{ value: '', label: t('El primero de la lista') }, ...parseModels(modelos).map((m) => ({ value: m, label: m }))]}
                />
              </div>
              {agent.esfuerzos.length > 0 && (
                <div>
                  <label htmlFor={`ed-${agent.id}`} className={label}>{t('Esfuerzo por defecto')}</label>
                  <Select
                    id={`ed-${agent.id}`}
                    label={t('Esfuerzo por defecto')}
                    className={field}
                    value={esfuerzoDefault}
                    onChange={setEsfuerzoDefault}
                    options={[{ value: '', label: t('El del agente') }, ...agent.esfuerzos.map((e) => ({ value: e, label: e }))]}
                  />
                </div>
              )}
              {(agent.capacidades.modosPermiso?.length ?? 0) > 0 && (
                <div>
                  <label htmlFor={`pd-${agent.id}`} className={label}>{t('Permisos por defecto')}</label>
                  <Select
                    id={`pd-${agent.id}`}
                    label={t('Permisos por defecto')}
                    className={field}
                    value={permisosDefault}
                    onChange={setPermisosDefault}
                    options={permisoOptions(agent.capacidades.modosPermiso ?? []).map((o) => ({ value: o.id, label: o.label, hint: o.hint }))}
                  />
                </div>
              )}
            </div>
          </fieldset>
          {agent.clave !== null && (
            <div>
              <label htmlFor={`k-${agent.id}`} className={label}>{tn('Clave de API {clave} (opcional)', { clave: <code className="font-mono font-normal">{agent.clave.envKey}</code> })}</label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={`k-${agent.id}`}
                  // Sin clave cargada se ve mientras se escribe (para comprobar el pegado); con una cargada queda enmascarada y no se muestra nunca.
                  type={agent.clave.presente ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={agent.clave.origen === 'guardada' ? t('Guardada y cifrada · escribí para reemplazarla') : agent.clave.presente ? t('Definida en .env · escribí para pisarla') : t('Pegá la clave')}
                  className={`${field} min-w-60 flex-1 font-mono`}
                  value={clave}
                  onChange={(e) => setClave(e.target.value)}
                />
                {agent.clave.origen === 'guardada' && (
                  <button type="button" className={button} disabled={clearKey.isPending} onClick={() => clearKey.mutate()}>
                    {t('Quitar clave guardada')}
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-ink-mute">{t('Vacío = no cambia. Se guarda cifrada y no se vuelve a mostrar.')}</p>
            </div>
          )}
          <p className="text-xs text-ink-mute">{tn('El binario y el proveedor se cambian en {agents} y {opencode}: no se editan desde acá a propósito.', { agents: <code className="font-mono">{'agents.json'}</code>, opencode: <code className="font-mono">{'opencode.json'}</code> })}</p>
          <div className="flex gap-2">
            <button type="submit" className="rounded-lg bg-amber px-3 py-1.5 text-xs font-bold text-on-amber disabled:opacity-50" disabled={saveEdit.isPending}>
              {saveEdit.isPending ? t('Guardando…') : t('Guardar')}
            </button>
            <button type="button" className={button} onClick={() => setEditing(false)}>{t('Cancelar')}</button>
          </div>
        </form>
      )}
    </section>
    {open && <AgentUsagePanel agent={agent} />}
      </div>
    </li>
  );
}

const meterTone = (pct: number): string => (pct >= 90 ? 'bg-bad' : pct >= 70 ? 'bg-amber' : 'bg-ok');

/** Valor en USD de un período: lo pagado por uso y el equivalente de las suscripciones (ver Informes). */
const usdOf = (u: UsageTotals): string => formatUsdPair(u.runsConCosto === 0 ? null : u.costoUsd, u.runsConEquivalente === 0 ? null : u.equivalenteUsd);

const PLAN_MOTIVO: Record<NonNullable<AgentUsage['planMotivo']>, string> = {
  api: msg('Con clave de API no hay límites de plan: se paga por uso.'),
  'no-soportado': msg('Este agente no informa los límites de su plan.'),
  'sin-datos': msg('Todavía no hay datos del plan: aparecen después de usar el agente.'),
  error: msg('No se pudieron consultar los límites del plan.'),
};

/** Cuánto le queda del plan, cuánto corrió desde el tablero y los topes del tablero. */
function AgentUsagePanel({ agent }: { agent: AgentView }) {
  const client = useQueryClient();
  const key = ['agent-usage', agent.id];
  const usage = useQuery({ queryKey: key, queryFn: () => api.agentUsage(agent.id), staleTime: 60_000 });
  const refresh = useMutation({ mutationFn: () => api.agentUsage(agent.id, true), onSuccess: (u) => client.setQueryData(key, u) });
  const u = usage.data;
  const now = Date.now();

  return (
    <section className="min-w-0 space-y-4 rounded-lg border border-line p-4" aria-label={t('Uso de {nombre}', { nombre: agent.nombre })}>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-bold">{t('Uso y límites')}</h3>
        <button type="button" className={button} onClick={() => refresh.mutate()} disabled={refresh.isPending || usage.isLoading} aria-label={t('Actualizar el uso de {nombre}', { nombre: agent.nombre })}>
          {refresh.isPending ? t('Actualizando…') : t('Actualizar')}
        </button>
      </div>
      {usage.isError && <p role="alert" className="text-xs text-bad">{t('No se pudo cargar el uso.')}</p>}
      {usage.isLoading && <p className="text-xs text-ink-mute">{t('Consultando…')}</p>}
      {u && (
        <>
          <div className="space-y-3" aria-label={t('Plan')}>
            {u.plan === null ? (
              <p className="text-xs text-ink-mute">
                {u.planMotivo === null ? '' : t(PLAN_MOTIVO[u.planMotivo])}
                {u.planError !== null && <span className="block text-bad">{u.planError}</span>}
              </p>
            ) : (
              <>
                <p className="text-xs text-ink-soft">
                  {planLabel(u.plan.plan) !== null && <span className="mr-1.5 rounded border border-line-strong px-1.5 py-0.5 font-semibold">{t('Plan {plan}', { plan: planLabel(u.plan.plan)! })}</span>}
                  {u.plan.origen === 'consulta'
                    ? t('medido {cuando}', { cuando: formatRelative(u.plan.medidoAt, now) })
                    : t('según la última sesión, {cuando}', { cuando: formatRelative(u.plan.medidoAt, now) })}
                </p>
                {u.plan.limites.length === 0 && <p className="text-xs text-ink-mute">{t('El plan no informó ventanas de uso.')}</p>}
                {u.plan.limites.map((limit) => {
                  const pct = effectivePercent(limit, now);
                  const nombre = limitLabel(limit);
                  return (
                    <div key={`${limit.clave}-${limit.detalle ?? ''}`} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink-soft">{nombre}</span>
                        <span className="font-mono text-ink">{Math.round(pct)}%</span>
                      </div>
                      <div role="meter" aria-label={nombre} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-2 overflow-hidden rounded-full bg-overlay">
                        <div className={`h-full rounded-full ${meterTone(pct)}`} style={{ width: `${pct}%` }} />
                      </div>
                      {limit.reiniciaAt !== null && <p className="text-[0.6875rem] text-ink-mute">{resetLabel(limit.reiniciaAt, now)}</p>}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-xs font-semibold text-ink-soft">{t('Desde Hephaestus')}</p>
            <table className="w-full text-xs" aria-label={t('Consumo de {nombre} desde Hephaestus', { nombre: agent.nombre })}>
              <tbody>
                {([[t('Hoy'), u.hoy], [t('7 días'), u.semana]] as const).map(([periodo, totals]) => (
                  <tr key={periodo} className="border-b border-line/60 last:border-0">
                    <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-ink-soft">{periodo}</th>
                    <td className="py-1.5 pr-2 text-ink-mute">{plural(totals.runs, '{n} run', '{n} runs')}</td>
                    <td className="py-1.5 pr-2 text-right font-mono text-ink-soft" title={t('Entrada nueva → salida (sin lo leído de la caché)')}>{totals.runs === 0 ? '—' : formatNewTokens(totals)}</td>
                    <td className="py-1.5 pr-2 text-right font-mono text-ink">{usdOf(totals)}</td>
                    <td className="py-1.5 text-right font-mono text-ink-mute">{totals.tiempoMs === 0 ? '—' : formatDuration(totals.tiempoMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="border-t border-line pt-3 text-[0.6875rem] text-ink-mute">
            {t('Tope del tablero (todos los agentes): ')}
            {u.topes.presupuestoDiarioMin === 0
              ? t('sin presupuesto diario')
              : t('presupuesto diario {usado} de {total} min', { usado: u.topes.usoDiarioMin, total: u.topes.presupuestoDiarioMin })}
          </p>
        </>
      )}
    </section>
  );
}
