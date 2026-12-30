import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SettingKey } from '@aisd/core';
import { api, ApiError, type AgentSummary, type SettingDefinition } from '../../api/client';
import { useAgents, useSettings } from '../../api/hooks';
import { getLocale, msg, t } from '../../i18n';
import { HelpHeading } from './Help';
import { SETTINGS_TABS, splitInTwo, tabOfSetting, type SettingsSubgroup, type SettingsTabId } from './settings-groups';
import { diffDraft, draftFrom, type Draft } from './settings-model';
import { Select } from '../../components/Select';
import { Toggle } from '../../components/Toggle';
import { CARD, COLUMNS_2, FIELD } from './ui';

/** Cuánto se ve «Ajustes guardados.» antes de irse solo. */
export const SAVED_NOTICE_MS = 4_000;

export interface SettingsFormStatus {
  /** Pestañas con cambios sin guardar. */
  dirty: ReadonlySet<SettingsTabId>;
  /** Pestañas con algún valor inválido. */
  invalid: ReadonlySet<SettingsTabId>;
}

/**
 * Los ajustes guardados en el servidor, agrupados en pestañas y subgrupos (`settings-groups.ts`). Es UN formulario
 * para todas las pestañas: se queda montado al cambiar de pestaña (las otras se ocultan), así lo editado no se pierde
 * y un único «Guardar ajustes» manda todo junto. Sin `tab` muestra todas.
 */
export function SettingsForm({ tab, onStatus }: { tab?: SettingsTabId; onStatus?: (status: SettingsFormStatus) => void }) {
  const queryClient = useQueryClient();
  const query = useSettings();
  const agents = useAgents();
  const [draft, setDraft] = useState<Draft>({});
  const [errors, setErrors] = useState<Partial<Record<SettingKey, string>>>({});
  // La pestaña donde se guardó: el aviso se ve SOLO ahí, se va solo y no vuelve al cambiar de pestaña.
  const [savedOn, setSavedOn] = useState<SettingsTabId | 'todas' | null>(null);
  const currentTab = tab ?? 'todas';

  useEffect(() => {
    if (savedOn === null) return;
    const timer = setTimeout(() => setSavedOn(null), SAVED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [savedOn]);

  useEffect(() => {
    setSavedOn((current) => (current === currentTab ? current : null));
  }, [currentTab]);

  // El borrador se (re)inicializa cuando llegan o cambian los valores guardados.
  useEffect(() => {
    if (query.data) setDraft(draftFrom(query.data.valores));
  }, [query.data]);

  const save = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateSettings>[0]) => api.updateSettings(patch),
    onSuccess: (response) => {
      queryClient.setQueryData(['settings'], response);
      void queryClient.invalidateQueries({ queryKey: ['queue'] });
    },
  });

  const result = query.data === undefined ? null : diffDraft(draft, query.data.valores, query.data.definiciones);
  const dirtyKeys = useMemo(() => (result?.ok ? (Object.keys(result.patch) as SettingKey[]) : []), [result]);
  const dirty = result !== null && (!result.ok || dirtyKeys.length > 0);

  const status = useMemo<SettingsFormStatus>(() => {
    const tabs = (keys: readonly SettingKey[]) => new Set(keys.map(tabOfSetting).filter((id): id is SettingsTabId => id !== null));
    return { dirty: tabs(dirtyKeys), invalid: tabs(Object.keys(errors) as SettingKey[]) };
  }, [dirtyKeys, errors]);
  const statusKey = `${[...status.dirty].join()}|${[...status.invalid].join()}`;
  useEffect(() => {
    onStatus?.(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se avisa solo cuando cambia el contenido, no la identidad
  }, [statusKey]);

  if (query.isLoading) return <p className="text-sm text-ink-mute">{t('Cargando ajustes…')}</p>;
  if (query.isError || !query.data) return <p role="alert" className="text-sm text-bad">{t('No se pudieron cargar los ajustes.')}</p>;

  const { valores, definiciones } = query.data;
  // Un ajuste nuevo del servidor que todavía no tiene grupo no desaparece: va a «Otros», en la primera pestaña.
  const grouped = new Set(SETTINGS_TABS.flatMap((tabDef) => tabDef.subgrupos ?? []).flatMap((g) => g.keys));
  const ungrouped = (Object.keys(definiciones) as SettingKey[]).filter((k) => !grouped.has(k));

  function submit(): void {
    const outcome = diffDraft(draft, valores, definiciones);
    if (!outcome.ok) return setErrors(outcome.errors);
    setErrors({});
    setSavedOn(null);
    const savedFrom = currentTab;
    if (Object.keys(outcome.patch).length > 0) save.mutate(outcome.patch, { onSuccess: () => setSavedOn(savedFrom) });
  }

  const field = (key: SettingKey, group: string) => (
    <SettingField
      key={key}
      settingKey={key}
      def={definiciones[key]}
      group={group}
      value={draft[key]}
      error={errors[key]}
      choices={choicesFor(definiciones[key], draft, agents.data ?? [])}
      inactivo={inactiveReason(definiciones[key], draft)}
      onChange={(value) => {
        // Al cambiar de agente, el modelo elegido del anterior ya no aplica: vuelve a «el primero del agente».
        const dependents = (Object.keys(definiciones) as SettingKey[]).filter((k) => {
          const d = definiciones[k];
          return d.tipo === 'text' && d.agenteDe === key;
        });
        setDraft({ ...draft, [key]: value, ...Object.fromEntries(dependents.map((k) => [k, ''])) });
      }}
    />
  );

  return (
    <form
      aria-label={t('Ajustes de ejecución')}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {SETTINGS_TABS.filter((tabDef) => tabDef.subgrupos !== undefined).map((tabDef, index) => {
        const groups: SettingsSubgroup[] = [...(tabDef.subgrupos ?? []), ...(index === 0 && ungrouped.length > 0 ? [{ id: 'otros', titulo: msg('Otros'), ayuda: msg('Ajustes sin grupo asignado todavía.'), keys: ungrouped }] : [])];
        return (
          <section key={tabDef.id} aria-label={t(tabDef.titulo)} hidden={tab !== undefined && tab !== tabDef.id} className="space-y-5">
            <HelpHeading level={2} title={t(tabDef.titulo)} help={t(tabDef.ayuda)} />
            {/*
              Dos columnas FIJAS, repartidas de antemano por la cantidad de ajustes (no por la altura que tengan al
              dibujarse): abrir una ayuda («?») agranda su tarjeta pero ninguna otra cambia de columna ni de lugar.
            */}
            <div className={COLUMNS_2}>
              {splitInTwo(
                groups.filter((g) => g.keys.some((k) => k in definiciones)),
                (g) => 1 + g.keys.filter((k) => k in definiciones).length,
              ).map((column, columnIndex) => (
                <div key={columnIndex} className="min-w-0 space-y-5">
                  {column.map((g) => (
                    <fieldset key={g.id} aria-label={t(g.titulo)} className={`space-y-5 ${CARD}`}>
                      <HelpHeading level={3} title={t(g.titulo)} help={t(g.ayuda)} />
                      <div className="space-y-6 border-t border-line pt-5">{g.keys.filter((k) => k in definiciones).map((key) => field(key, t(g.titulo)))}</div>
                    </fieldset>
                  ))}
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {/* Barra fija: se ve desde cualquier pestaña de ajustes, y avisa si hay cambios en otra. */}
      <div className="sticky bottom-0 z-10 mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel/95 px-4 py-3 backdrop-blur">
        <button
          type="submit"
          disabled={save.isPending || !dirty}
          className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          {save.isPending ? t('Guardando…') : t('Guardar ajustes')}
        </button>
        {dirty && !save.isPending && (
          <span className="text-xs text-ink-soft">
            {t('Cambios sin guardar en: {pestañas}', { pestañas: [...status.dirty, ...status.invalid].filter((v, i, a) => a.indexOf(v) === i).map((id) => tabTitle(id)).join(', ') })}
          </span>
        )}
        {save.isError && (
          <p role="alert" className="text-sm text-bad">
            {save.error instanceof ApiError ? save.error.message : t('No se pudieron guardar los ajustes.')}
          </p>
        )}
        {savedOn !== null && savedOn === currentTab && !dirty && !save.isPending && (
          <p role="status" className="text-sm text-ok">
            {t('Ajustes guardados.')}
          </p>
        )}
      </div>
    </form>
  );
}

const tabTitle = (id: SettingsTabId): string => {
  const titulo = SETTINGS_TABS.find((x) => x.id === id)?.titulo;
  return titulo === undefined ? '' : t(titulo);
};

const inputBase = 'rounded-lg border bg-card px-3.5 py-2.5 font-mono text-sm outline-none focus:border-amber';

/** Por qué un ajuste no aplica ahora (depende de otro, `soloSi`); undefined = aplica. */
export function inactiveReason(def: SettingDefinition, draft: Draft): string | undefined {
  if (def.tipo === 'int' || def.soloSi === undefined) return undefined;
  const empty = draft[def.soloSi.ajuste] === '' || draft[def.soloSi.ajuste] === undefined;
  return empty === def.soloSi.vacio ? undefined : t(def.soloSi.motivo);
}

interface Choices {
  options: Array<{ valor: string; etiqueta: string }>;
  /** Sin nada para elegir (p. ej. modelos sin agente elegido). */
  disabled?: boolean;
}

/**
 * Los valores posibles de un ajuste de texto con selector: una lista cerrada (`opciones`), los agentes configurados
 * (`formato: 'agente'`; vacío = lo que diga el placeholder) o los modelos del agente elegido en otro ajuste (`modelo`).
 * Un valor guardado que ya no está en la lista se muestra igual, marcado, para no cambiarlo a escondidas.
 */
export function choicesFor(def: SettingDefinition, draft: Draft, agents: readonly AgentSummary[]): Choices | undefined {
  if (def.tipo !== 'text') return undefined;
  if (def.opciones !== undefined) return { options: def.opciones.map((o) => ({ valor: o.valor, etiqueta: t(o.etiqueta) })) };
  if (def.formato === 'agente') return { options: [{ valor: '', etiqueta: def.placeholder === undefined ? t('ninguno') : t(def.placeholder) }, ...agents.map((a) => ({ valor: a.id, etiqueta: a.nombre }))] };
  if (def.formato !== 'modelo' || def.agenteDe === undefined) return undefined;
  const agentId = draft[def.agenteDe];
  const agent = agents.find((a) => a.id === agentId);
  if (agent === undefined) return { options: [{ valor: '', etiqueta: agentId === '' ? t('no aplica: no hay un agente elegido') : t('elegí un agente arriba') }], disabled: true };
  const first = agent.modelos[0];
  return { options: [{ valor: '', etiqueta: first === undefined ? t('el del agente') : t('el primero del agente ({modelo})', { modelo: first }) }, ...agent.modelos.map((m) => ({ valor: m, etiqueta: m }))] };
}

/** Un ajuste: etiqueta con su «?» y el control. Números y casillas van a la derecha; los textos (rutas, URLs), debajo a lo ancho. */
function SettingField({
  settingKey,
  def,
  group,
  value,
  error,
  choices,
  inactivo,
  onChange,
}: {
  settingKey: SettingKey;
  def: SettingDefinition;
  /** Título del subgrupo: si la etiqueta empieza con él («Obsidian: vault»), en pantalla se muestra solo lo que sigue. */
  group: string;
  value: string | boolean | undefined;
  error: string | undefined;
  choices?: Choices | undefined;
  /** Motivo por el que el ajuste no aplica ahora: se atenúa y se deshabilita (el valor se conserva). */
  inactivo?: string | undefined;
  onChange: (value: string | boolean) => void;
}) {
  const id = `setting-${settingKey}`;
  const helpId = `${id}-help`;
  const border = error ? 'border-bad' : 'border-line-strong';
  const etiqueta = t(def.etiqueta);
  const { prefix, rest } = splitLabel(etiqueta, group);
  const label = (
    <label htmlFor={id} className="text-sm font-semibold leading-snug">
      {/* El nombre completo sigue siendo el accesible; a la vista, sin repetir el grupo. */}
      {prefix !== '' && <span className="sr-only">{prefix}</span>}
      {prefix === '' ? rest : <span className="inline-block first-letter:uppercase">{rest}</span>}
    </label>
  );

  if (def.tipo === 'text' && choices !== undefined) {
    const current = typeof value === 'string' ? value : '';
    const options = choices.options.some((o) => o.valor === current) ? choices.options : [...choices.options, { valor: current, etiqueta: t('{valor} (no disponible)', { valor: current }) }];
    return (
      <div className="space-y-2">
        <HelpHeading level="campo" title={label} name={etiqueta} help={t(def.ayuda)} helpId={helpId} />
        <Select
          id={id}
          label={etiqueta}
          className={`${FIELD} ${error ? 'border-bad' : ''}`}
          value={current}
          options={options.map((o) => ({ value: o.valor, label: o.etiqueta }))}
          disabled={choices.disabled === true}
          onChange={onChange}
          invalid={error !== undefined}
          describedBy={helpId}
        />
        {error && <p className="text-xs text-bad">{error}</p>}
      </div>
    );
  }

  if (def.tipo === 'text') {
    return (
      <div className={`space-y-2 ${inactivo === undefined ? '' : 'opacity-50'}`}>
        <HelpHeading level="campo" title={label} name={etiqueta} help={t(def.ayuda)} helpId={helpId} />
        <input
          id={id}
          disabled={inactivo !== undefined}
          className={`${inputBase} ${border} w-full disabled:cursor-not-allowed`}
          value={typeof value === 'string' ? value : ''}
          placeholder={def.placeholder === undefined ? '' : t(def.placeholder)}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error !== undefined}
          aria-describedby={helpId}
        />
        {inactivo !== undefined && <p className="text-xs text-ink-mute">{inactivo}</p>}
        {error && <p className="text-xs text-bad">{error}</p>}
      </div>
    );
  }

  const control =
    def.tipo === 'bool' ? (
      <Toggle id={id} label={etiqueta} checked={value === true} onChange={onChange} describedBy={helpId} disabled={inactivo !== undefined} />
    ) : (
      <span className="flex items-center gap-2">
        <input
          id={id}
          inputMode="numeric"
          className={`${inputBase} ${border} w-20 text-right`}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error !== undefined}
          aria-describedby={helpId}
        />
        <span className="w-9 text-xs text-ink-mute">{def.unidad === undefined ? '' : t(def.unidad)}</span>
      </span>
    );

  return (
    <div className={inactivo === undefined ? '' : 'opacity-50'}>
      <HelpHeading level="campo" title={label} name={etiqueta} help={t(def.ayuda)} helpId={helpId}>
        {control}
      </HelpHeading>
      {inactivo !== undefined && <p className="mt-1 text-xs text-ink-mute">{inactivo}</p>}
      {error && <p className="mt-1 text-right text-xs text-bad">{error}</p>}
    </div>
  );
}

/** «Obsidian: vault» dentro del grupo «Obsidian» → prefijo «Obsidian: » y resto «vault» (la mayúscula la pone el CSS). */
export function splitLabel(etiqueta: string, group: string): { prefix: string; rest: string } {
  const sep = etiqueta.indexOf(': ');
  if (sep <= 0) return { prefix: '', rest: etiqueta };
  const head = etiqueta.slice(0, sep);
  if (!group.toLocaleLowerCase(getLocale()).startsWith(head.toLocaleLowerCase(getLocale()))) return { prefix: '', rest: etiqueta };
  return { prefix: `${head}: `, rest: etiqueta.slice(sep + 2) };
}
