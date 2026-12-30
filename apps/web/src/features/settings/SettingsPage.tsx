import { useState } from 'react';
import { useHealth } from '../../api/hooks';
import { DatabasePage } from '../database/DatabasePage';
import { t } from '../../i18n';
import { navigate } from '../../app/router';
import { HelpHeading } from './Help';
import { PoliciesEditor } from './PoliciesEditor';
import { SettingsForm, type SettingsFormStatus } from './SettingsForm';
import { TemplatesEditor } from './TemplatesEditor';
import { resolveSettingsTab, SETTINGS_TABS, type SettingsTabId } from './settings-groups';
import { CARD, PANEL } from './ui';


const tabHelp = (id: SettingsTabId): string => {
  const ayuda = SETTINGS_TABS.find((x) => x.id === id)?.ayuda;
  return ayuda === undefined ? '' : t(ayuda);
};

export function SettingsPage({ seccion }: { seccion?: string | null } = {}) {
  const health = useHealth();

  const [dirtyTabs, setDirtyTabs] = useState<SettingsFormStatus>({ dirty: new Set(), invalid: new Set() });
  const tab = resolveSettingsTab(seccion ?? null);
  const isFormTab = SETTINGS_TABS.find((x) => x.id === tab)?.subgrupos !== undefined;

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5">
      <div className="mx-auto grid max-w-[110rem] grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label={t('Secciones de configuración')} className="lg:sticky lg:top-0 lg:self-start">
          <h1 className="mb-3 text-lg font-bold max-md:sr-only">{t('Configuración')}</h1>
          <ul className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0 lg:flex-col lg:overflow-visible lg:pb-0">
            {SETTINGS_TABS.map((item) => {
              const active = item.id === tab;
              const marker = dirtyTabs.invalid.has(item.id) ? 'bad' : dirtyTabs.dirty.has(item.id) ? 'dirty' : null;
              return (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => navigate('configuracion', { seccion: item.id })}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full rounded-lg px-3 py-2 text-left ${active ? 'bg-overlay text-ink' : 'text-ink-soft hover:bg-overlay hover:text-ink'}`}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      {t(item.titulo)}
                      {marker !== null && (
                        <span
                          className={`size-2 rounded-full ${marker === 'bad' ? 'bg-bad' : 'bg-amber'}`}
                          role="img"
                          aria-label={marker === 'bad' ? t('con errores') : t('con cambios sin guardar')}
                        />
                      )}
                    </span>
                    <span className="hidden text-xs text-ink-mute lg:block">{t(item.resumen)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className={PANEL}>
          {/* Siempre montado: lo editado sobrevive al cambio de pestaña. */}
          <div hidden={!isFormTab}>
            <SettingsForm tab={isFormTab ? tab : 'ejecucion'} onStatus={setDirtyTabs} />
          </div>

          {/* Solo montada mientras se ve: consulta el estado del motor y no tiene nada a medio editar que conservar. */}
          {tab === 'basedatos' && <DatabasePage embedded />}

          <div hidden={tab !== 'permisos'}>
            <PoliciesEditor />
          </div>

          <div hidden={tab !== 'plantillas'}>
            <TemplatesEditor />
          </div>

          <section aria-label={t('Estado del servidor')} hidden={tab !== 'servidor'} className={`space-y-5 ${PANEL}`}>
            <HelpHeading level={2} title={t('Servidor')} help={tabHelp('servidor')} />
            <div className={`max-w-2xl ${CARD}`}>
              {health.data ? (
                <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-3 text-sm">
                  <dt className="text-ink-mute">{t('Versión')}</dt>
                  <dd className="font-mono">{health.data.version}</dd>
                  <dt className="text-ink-mute">{t('Esquema de base')}</dt>
                  <dd className="font-mono">{health.data.schemaVersion ?? '—'}</dd>
                  <dt className="text-ink-mute">{t('Runs activos')}</dt>
                  <dd className="font-mono">{health.data.runsActivos}</dd>
                </dl>
              ) : (
                <p className="text-sm text-ink-mute">{health.isError ? t('No se pudo consultar el servidor.') : t('Consultando…')}</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
