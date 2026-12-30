import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentView, PipelinePlan, PipelineStep } from '@aisd/core';
import { api } from '../../api/client';
import { Select } from '../../components/Select';
import { plural, t } from '../../i18n';
import { pipelineFromValues, valuesFromPipeline, type TaskFormValues } from './task-form';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber disabled:opacity-40';
const button = 'rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-panel hover:text-ink disabled:opacity-40';

interface PipelineToolsProps {
  values: TaskFormValues;
  agents: readonly AgentView[];
  /** Aplica al formulario el primer paso y los siguientes de un pipeline. */
  onApply: (patch: NonNullable<ReturnType<typeof valuesFromPipeline>>) => void;
}

const stepLabel = (step: PipelineStep): string => (step.tipo === 'verificacion' ? t('verificación') : `${step.agentId}${step.tipo === 'revision' ? ` (${t('con veredicto')})` : ''}`);

/**
 * Atajos para armar el pipeline de la tarea: aplicar uno guardado, pedirle a un modelo que proponga uno, o guardar el
 * que está en el formulario. Los tres solo llenan el formulario: nada se crea ni se ejecuta desde acá.
 */
export function PipelineTools({ values, agents, onApply }: PipelineToolsProps) {
  const queryClient = useQueryClient();
  const presets = useQuery({ queryKey: ['pipelines'], queryFn: api.pipelines });
  const [chosen, setChosen] = useState('');
  const [naming, setNaming] = useState(false);
  const [nombre, setNombre] = useState('');
  const [plan, setPlan] = useState<PipelinePlan | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const current = pipelineFromValues(values);
  const list = presets.data ?? [];
  const selected = list.find((p) => p.id === chosen);

  /** Un pipeline que nombra un agente que ya no está no se aplica a medias: se dice cuál falta. */
  function apply(pasos: readonly PipelineStep[]): boolean {
    const missing = [...new Set(pasos.filter((s) => s.tipo !== 'verificacion' && !agents.some((a) => a.id === s.agentId)).map((s) => s.agentId))];
    if (missing.length > 0) {
      setNotice(t('No se puede aplicar: {agentes} ya no está entre los agentes configurados.', { agentes: missing.join(', ') }));
      return false;
    }
    const patch = valuesFromPipeline(pasos);
    if (patch === null) return false;
    onApply(patch);
    setNotice(null);
    return true;
  }

  const propose = useMutation({
    mutationFn: () => api.proposePipeline({ projectId: values.projectId, titulo: values.titulo, descripcion: values.promptMejorado.trim() !== '' ? values.promptMejorado : values.descripcion, ...(values.criterios.trim() === '' ? {} : { criterios: values.criterios.trim() }), ...(values.componentIds.length === 0 ? {} : { componentIds: values.componentIds }) }),
    onSuccess: (result) => {
      setChosen('');
      setPlan(apply(result.pasos) ? result : null);
    },
  });
  const save = useMutation({
    mutationFn: () => api.savePipeline({ nombre: nombre.trim(), pasos: current }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      setChosen(saved.id);
      setNaming(false);
      setNombre('');
      setNotice(t('Pipeline «{nombre}» guardado.', { nombre: saved.nombre }));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deletePipeline(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      setChosen('');
    },
  });

  const canPropose = values.projectId !== '' && (values.titulo.trim() !== '' || values.descripcion.trim() !== '');
  const error = propose.error ?? save.error ?? remove.error;

  return (
    <fieldset className="space-y-3 rounded-xl border border-line bg-card p-4">
      <legend className="px-1 text-xs font-semibold text-ink-soft">{t('Armar el pipeline')}</legend>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1">
          <Select
            label={t('Pipeline guardado')}
            className={field}
            value={chosen}
            disabled={list.length === 0}
            onChange={(id) => {
              setChosen(id);
              setPlan(null);
              const preset = list.find((p) => p.id === id);
              if (preset !== undefined) apply(preset.pasos);
            }}
            options={[{ value: '', label: list.length === 0 ? t('Todavía no guardaste ninguno') : t('Aplicar un pipeline guardado…') }, ...list.map((p) => ({ value: p.id, label: `${p.nombre} · ${plural(p.pasos.length, '{n} paso', '{n} pasos')}` }))]}
          />
        </div>
        {selected !== undefined && (
          <button type="button" className={`${button} hover:border-bad hover:text-bad`} disabled={remove.isPending} onClick={() => remove.mutate(selected.id)} aria-label={t('Borrar el pipeline guardado {nombre}', { nombre: selected.nombre })}>
            {t('Borrar')}
          </button>
        )}
        <button type="button" className={button} disabled={!canPropose || propose.isPending} onClick={() => propose.mutate()} title={canPropose ? t('Un modelo lee la tarea y propone los pasos. No ejecuta nada: revisás y cambiás lo que quieras.') : t('Elegí el proyecto y escribí el título o la descripción.')}>
          {propose.isPending ? t('Proponiendo…') : t('Proponer pipeline')}
        </button>
        <button type="button" className={button} disabled={current.length === 0} onClick={() => setNaming(!naming)} title={t('Guarda los pasos de esta tarea (agentes, plantillas, modelos) para aplicarlos a otras')}>
          {t('Guardar este pipeline…')}
        </button>
      </div>

      {naming && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label={t('Nombre del pipeline')}
            autoFocus
            className={`${field} max-w-xs`}
            maxLength={60}
            placeholder={t('p. ej. Implementar, verificar y revisar')}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (nombre.trim() !== '' && !save.isPending) save.mutate();
              }
            }}
          />
          <button type="button" className={button} disabled={nombre.trim() === '' || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t('Guardando…') : t('Guardar')}
          </button>
          <span className="text-xs text-ink-mute">{current.map(stepLabel).join(' → ')}</span>
        </div>
      )}

      {plan !== null && (
        <div role="status" className="space-y-1 rounded-lg border border-amber/30 bg-amber/5 px-3 py-2 text-xs">
          <p className="font-semibold text-amber-soft">{t('Propuesta aplicada: {pasos}', { pasos: plan.pasos.map(stepLabel).join(' → ') })}</p>
          {plan.motivo !== '' && <p className="text-ink">{plan.motivo}</p>}
          {plan.avisos.map((aviso) => (
            <p key={aviso} className="text-amber-soft">{aviso}</p>
          ))}
          <p className="text-ink-mute">{t('Es una sugerencia: revisá los pasos de abajo y cambiá lo que quieras antes de guardar la tarea.')}</p>
        </div>
      )}
      {notice !== null && <p role="status" className="text-xs text-ink-soft">{notice}</p>}
      {error && <p role="alert" className="text-xs text-bad">{error.message}</p>}
    </fieldset>
  );
}
