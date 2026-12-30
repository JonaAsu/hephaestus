import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { t, tn } from '../../i18n';
import { useAgents, usePolicies, useProjects } from '../../api/hooks';
import { Modal } from '../../components/Modal';
import { Select } from '../../components/Select';
import { HelpHeading } from './Help';
import { formatTools, parseTools, scopeLabel, sortBySpecificity } from './policy-model';
import { SETTINGS_TABS } from './settings-groups';
import { BTN_PRIMARY, BTN_SECONDARY, CARD, FIELD, LABEL, PANEL } from './ui';

const FORM_ID = 'politica-form';

/** Políticas de auto-aprobación: la lista, y el alta o la edición en un diálogo. */
export function PoliciesEditor() {
  const queryClient = useQueryClient();
  const agents = useAgents();
  const projects = useProjects();
  const policies = usePolicies();

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [tools, setTools] = useState('');
  const [error, setError] = useState<string | null>(null);

  const names = {
    agent: (id: string) => agents.data?.find((a) => a.id === id)?.nombre ?? id,
    project: (id: string) => projects.data?.find((p) => p.id === id)?.nombre ?? id,
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['policies'] });
  const close = () => {
    setOpen(false);
    setEditingId(null);
    setAgentId('');
    setProjectId('');
    setTools('');
    setError(null);
  };
  const save = useMutation({
    mutationFn: () => api.setPolicy({ autoApprove: parseTools(tools), ...(agentId === '' ? {} : { agentId }), ...(projectId === '' ? {} : { projectId }) }),
    onSuccess: async () => {
      close();
      await refresh();
    },
    onError: (e) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.removePolicy(id),
    onSuccess: refresh,
    onError: (e) => setError(e.message),
  });

  const helpText = SETTINGS_TABS.find((x) => x.id === 'permisos')?.ayuda;
  const help = helpText === undefined ? '' : t(helpText);

  return (
    <section aria-label={t('Políticas de permisos')} className={`space-y-5 ${PANEL}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <HelpHeading level={2} title={t('Políticas de permisos')} help={help} />
        </div>
        <button type="button" onClick={() => setOpen(true)} className={BTN_PRIMARY}>
          {t('+ Nueva política')}
        </button>
      </div>

      {policies.isError && <p role="alert" className="text-sm text-bad">{t('No se pudieron cargar las políticas.')}</p>}
      {error && !open && <p role="alert" className="text-sm text-bad">{error}</p>}
      {policies.isSuccess && policies.data.length === 0 && (
        <p className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber-soft">
          {tn('No hay ninguna política: los agentes no podrán editar archivos ni ejecutar comandos. Una base razonable para empezar es una política global con {read}, {edit} y {write}.', {
            // i18n-ignore: nombres de herramientas
            read: <code className="font-mono">Read</code>,
            // i18n-ignore: nombre de herramienta o ejemplo de código
            edit: <code className="font-mono">Edit</code>,
            // i18n-ignore: nombre de herramienta o ejemplo de código
            write: <code className="font-mono">Write</code>,
          })}
        </p>
      )}

      <section aria-label={t('Políticas vigentes')} className={`space-y-4 ${CARD}`}>
        <HelpHeading level={3} title={t('Vigentes')} help={t('Ordenadas de la más específica a la más general. Editar no cambia el alcance (agente y proyecto identifican la política): para otro alcance, creá una nueva.')} />
        <ul className="space-y-3 border-t border-line pt-5">
          {sortBySpecificity(policies.data ?? []).map((policy) => (
            <li key={policy.id} className="flex flex-wrap items-start gap-4 rounded-xl border border-line bg-card px-5 py-4">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-[0.9375rem] font-semibold">{scopeLabel(policy, names)}</p>
                <p className="mt-2 flex flex-wrap gap-2">
                  {policy.autoApprove.length === 0 && <span className="text-xs text-ink-mute">{t('no auto-aprueba nada')}</span>}
                  {policy.autoApprove.map((tool) => (
                    <code key={tool} className="rounded border border-line-strong bg-panel px-2 py-0.5 font-mono text-xs text-ink-soft">
                      {tool}
                    </code>
                  ))}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(policy.id);
                    setAgentId(policy.agentId ?? '');
                    setProjectId(policy.projectId ?? '');
                    setTools(formatTools(policy.autoApprove));
                    setError(null);
                    setOpen(true);
                  }}
                  className="rounded-lg border border-line-strong px-3.5 py-1.5 text-xs font-semibold hover:bg-overlay"
                  aria-label={t('Editar política: {alcance}', { alcance: scopeLabel(policy, names) })}
                >
                  {t('Editar')}
                </button>
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(policy.id)}
                  className="rounded-lg border border-bad/50 px-3.5 py-1.5 text-xs font-semibold text-bad hover:bg-bad/10 disabled:opacity-40"
                  aria-label={t('Eliminar política: {alcance}', { alcance: scopeLabel(policy, names) })}
                >
                  {t('Eliminar')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {open && (
        <Modal
          title={editingId ? t('Editar política') : t('Nueva política')}
          onClose={close}
          widthClass="max-w-2xl"
          footer={
            <>
              <button type="button" onClick={close} className={BTN_SECONDARY}>
                {t('Cancelar')}
              </button>
              <button type="submit" form={FORM_ID} disabled={save.isPending} className={BTN_PRIMARY}>
                {save.isPending ? t('Guardando…') : editingId ? t('Guardar cambios') : t('Guardar política')}
              </button>
            </>
          }
        >
          <form
            id={FORM_ID}
            className="space-y-5"
            aria-label={editingId ? t('Editar política') : t('Nueva política')}
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate();
            }}
          >
            <p className="text-sm leading-relaxed text-ink-soft">
              {tn('Elegí a quién aplica («Cualquiera» = todos) y qué herramientas se aprueban solas. Se aceptan patrones como {patron}. Una base razonable: {read}, {edit} y {write}; evitá {bash} global.', {
                // i18n-ignore: nombres de herramientas y patrón de ejemplo
                patron: <code className="font-mono">Bash(npm test:*)</code>,
                // i18n-ignore: nombre de herramienta o ejemplo de código
                read: <code className="font-mono">Read</code>,
                // i18n-ignore: nombre de herramienta o ejemplo de código
                edit: <code className="font-mono">Edit</code>,
                // i18n-ignore: nombre de herramienta o ejemplo de código
                write: <code className="font-mono">Write</code>,
                // i18n-ignore: nombre de herramienta o ejemplo de código
                bash: <code className="font-mono">Bash</code>,
              })}
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="pol-agent" className={LABEL}>{t('Agente')}</label>
                <Select
                  id="pol-agent"
                  label={t('Agente')}
                  className={FIELD}
                  value={agentId}
                  onChange={setAgentId}
                  disabled={editingId !== null}
                  options={[{ value: '', label: t('Cualquiera') }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.nombre }))]}
                />
              </div>
              <div>
                <label htmlFor="pol-project" className={LABEL}>{t('Proyecto')}</label>
                <Select
                  id="pol-project"
                  label={t('Proyecto')}
                  className={FIELD}
                  value={projectId}
                  onChange={setProjectId}
                  disabled={editingId !== null}
                  options={[{ value: '', label: t('Cualquiera') }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.nombre, ...(p.dominio ? { hint: p.dominio.nombre, color: p.dominio.color } : {}) }))]}
                />
              </div>
            </div>
            <div>
              <label htmlFor="pol-tools" className={LABEL}>{t('Herramientas auto-aprobadas (una por línea o separadas por coma)')}</label>
              <textarea
                id="pol-tools"
                data-autofocus
                rows={8}
                className={`${FIELD} min-h-[12rem] resize-y font-mono text-[0.8125rem] leading-relaxed`}
                value={tools}
                onChange={(e) => setTools(e.target.value)}
                // i18n-ignore: nombres de herramientas de ejemplo
                placeholder={'Read\nEdit\nWrite\nBash(npm test:*)'}
              />
            </div>
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
          </form>
        </Modal>
      )}
    </section>
  );
}
