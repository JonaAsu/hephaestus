import { useMemo, useState, type ReactNode } from 'react';
import { ROUTES } from '../../app/router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LanguageFlag } from '../../components/LanguageFlag';
import { Select } from '../../components/Select';
import { Toggle } from '../../components/Toggle';
import { getLang, LANGUAGES, msg, t } from '../../i18n';
import { browserZone, formatDate, formatTime } from '../../lib/dates';
import { choose } from '../../prefs/choose';
import { DEFAULTS, type PrefKey, type Prefs } from '../../prefs/model';
import { usePrefs } from '../../prefs/store';
import { Choice, Field, R, Section, Thumb } from './controls';
import { THEMES } from './themes';

const THUMBS = {
  fragua: <Thumb><rect x="1" y="1" width="62" height="38" rx="3" fill="var(--miniatura-fragua)" /><R x={4} y={4} w={56} h={6} accent o={0.9} /><R x={4} y={14} w={56} h={22} o={0.2} /></Thumb>,
  light: <Thumb><rect x="1" y="1" width="62" height="38" rx="3" fill="white" /><R x={4} y={4} w={30} h={5} accent o={0.8} /><rect x="4" y="14" width="56" height="22" rx="1.5" fill="black" opacity="0.1" /></Thumb>,
  dark: <Thumb><rect x="1" y="1" width="62" height="38" rx="3" fill="black" /><R x={4} y={4} w={30} h={5} accent o={0.8} /><rect x="4" y="14" width="56" height="22" rx="1.5" fill="white" opacity="0.14" /></Thumb>,
  system: <Thumb><rect x="1" y="1" width="31" height="38" fill="white" /><rect x="32" y="1" width="31" height="38" fill="black" /></Thumb>,
  lateral: <Thumb><R x={3} y={3} w={12} h={34} accent o={0.7} /><R x={19} y={6} w={40} h={4} /><R x={19} y={14} w={40} h={22} o={0.15} /></Thumb>,
  superior: <Thumb><R x={3} y={3} w={58} h={7} accent o={0.7} /><R x={3} y={14} w={58} h={23} o={0.15} /></Thumb>,
  abierto: <Thumb><R x={3} y={3} w={20} h={34} accent o={0.7} /><R x={27} y={3} w={34} h={34} o={0.15} /></Thumb>,
  cerrado: <Thumb><R x={3} y={3} w={6} h={34} accent o={0.7} /><R x={13} y={3} w={48} h={34} o={0.15} /></Thumb>,
  comoda: <Thumb>{[6, 16, 26].map((y) => <R key={y} x={4} y={y} w={56} h={7} o={0.3} />)}</Thumb>,
  compacta: <Thumb>{[5, 12, 19, 26, 33].map((y) => <R key={y} x={4} y={y} w={56} h={4} o={0.3} />)}</Thumb>,
  quieto: <Thumb><path d="M10 20h44" fill="none" stroke="var(--color-amber)" strokeWidth="2.5" strokeLinecap="round" /></Thumb>,
  ondulado: <Thumb><path d="M8 20 Q 15 10 22 20 T 36 20 T 50 20 T 58 18" fill="none" stroke="var(--color-amber)" strokeWidth="2.5" strokeLinecap="round" /></Thumb>,
};
const TextThumb = ({ children, size = 1 }: { children: ReactNode; size?: number }) => (
  <span aria-hidden="true" className="grid h-10 w-16 shrink-0 place-items-center rounded border border-line-strong font-semibold text-ink-mute" style={{ fontSize: `${size}rem` }}>{children}</span>
);

/** Módulos que pueden abrir la app. El tablero es el de siempre. */
const START_LABELS: Partial<Record<(typeof ROUTES)[number], string>> = {
  proyectos: msg('Proyectos'), sesiones: msg('Sesiones'), ejecuciones: msg('Ejecuciones'), informes: msg('Informes'), archivo: msg('Archivo'), agentes: msg('Agentes'), conexiones: msg('Conexiones'),
};

const APPEARANCE = ['theme', 'density'] as const;
const NAVIGATION = ['menuMode', 'sidebarCollapsed', 'homePath'] as const;
const ACCESSIBILITY = ['fontScale', 'reduceMotion', 'underlineLinks'] as const;
const REGION = ['locale', 'timeZone', 'dateFormat', 'timeFormat'] as const;

/** Preferencias de la persona: se aplican al instante, sin botón de guardar. «Configuración» es otra cosa: la del tablero. */
export function PreferencesPage() {
  const prefs = usePrefs();
  const global: { note?: string } = {};
  const [confirming, setConfirming] = useState(false);
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const [example] = useState(() => Date.now());
  const zone = browserZone();

  const set = (changes: Partial<Prefs>): void => choose(changes);
  const reset = (keys: readonly PrefKey[]) => () => set(Object.fromEntries(keys.map((key) => [key, DEFAULTS[key]])) as Partial<Prefs>);
  const time = (timeFormat: Prefs['timeFormat']): string => new Intl.DateTimeFormat('es', { hour: 'numeric', minute: '2-digit', hour12: timeFormat === '12h', timeZone: prefs.timeZone ?? zone }).format(example);

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5">
      <div className="@container mx-auto max-w-[96rem]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold">{t('Preferencias')}</h1>
            <p className="text-sm text-ink-mute">{t('Cómo ves la aplicación. Los cambios se aplican al instante.')}</p>
          </div>
          <button type="button" onClick={() => setConfirming(true)} className="min-h-11 rounded-lg border border-line-strong px-4 text-sm font-semibold text-ink-soft hover:bg-overlay pointer-fine:min-h-9">{t('Restablecer todo')}</button>
        </div>


        <div className="gap-4 @min-[56rem]:columns-2 @min-[84rem]:columns-3">
          <Section title={t('Apariencia')} onReset={reset(APPEARANCE)}>
            <Choice legend={t('Tema')} value={prefs.theme} onChange={(theme) => set({ theme })} options={THEMES.map(({ value, label }) => ({ value, label: t(label), thumb: THUMBS[value] }))} />
            <Choice
              legend={t('Densidad')}
              value={prefs.density}
              onChange={(density) => set({ density })}
              options={[
                { value: 'comoda', label: t('Cómoda'), thumb: THUMBS.comoda },
                { value: 'compacta', label: t('Compacta'), thumb: THUMBS.compacta },
              ]}
              note={t('La compacta vale con mouse: con el dedo, los botones quedarían chicos.')}
            />
          </Section>

          <Section title={t('Navegación')} onReset={reset(NAVIGATION)}>
            <Choice
              legend={t('Menú')}
              value={prefs.menuMode}
              onChange={(menuMode) => set({ menuMode })}
              options={[
                { value: 'sidebar', label: t('Lateral'), thumb: THUMBS.lateral },
                { value: 'header', label: t('Superior'), thumb: THUMBS.superior },
              ]}
              note={t('En pantallas chicas se usa el menú del celular.')}
            />
            {prefs.menuMode === 'sidebar' && (
              <Choice
                legend={t('Menú lateral')}
                value={prefs.sidebarCollapsed}
                onChange={(sidebarCollapsed) => set({ sidebarCollapsed })}
                options={[
                  { value: false, label: t('Abierto'), thumb: THUMBS.abierto },
                  { value: true, label: t('Cerrado'), thumb: THUMBS.cerrado },
                ]}
              />
            )}
            <Field label={t('Página de inicio')} note={t('La que se abre al entrar a la aplicación.')}>
              <Select
                label={t('Página de inicio')}
                value={prefs.homePath}
                onChange={(homePath) => set({ homePath })}
                options={[{ value: '', label: t('Tablero') }, ...ROUTES.flatMap((route) => (START_LABELS[route] === undefined ? [] : [{ value: `/${route}`, label: t(START_LABELS[route]) }]))]}
              />
            </Field>
          </Section>

          <Section title={t('Accesibilidad')} onReset={reset(ACCESSIBILITY)} {...global}>
            <Choice legend={t('Tamaño del texto')} value={prefs.fontScale} onChange={(fontScale) => set({ fontScale })} options={([90, 100, 115, 130] as const).map((n) => ({ value: n, label: `${n} %`, thumb: <TextThumb size={(n / 100) * (100 / prefs.fontScale)}>{'Aa'}</TextThumb> }))} />
            <Choice
              legend={t('Reducir movimiento')}
              value={prefs.reduceMotion}
              onChange={(reduceMotion) => set({ reduceMotion })}
              options={[
                { value: 'system', label: t('Según el sistema'), thumb: THUMBS.system },
                { value: 'on', label: t('Sí'), thumb: THUMBS.quieto },
                { value: 'off', label: t('No'), thumb: THUMBS.ondulado },
              ]}
            />
            <div className="flex min-h-11 items-center justify-between gap-3">
              <span className="text-sm font-medium" aria-hidden="true">{t('Subrayar enlaces')}</span>
              <Toggle label={t('Subrayar enlaces')} checked={prefs.underlineLinks} onChange={(underlineLinks) => set({ underlineLinks })} />
            </div>
          </Section>

          <Section title={t('Región')} onReset={reset(REGION)} {...global}>
            <Field label={t('Idioma')}>
              <Select label={t('Idioma')} value={prefs.locale ?? getLang()} onChange={(locale) => set({ locale: locale as 'es' | 'en' })} options={LANGUAGES.map((l) => ({ value: l.code, label: l.name, hint: l.short, icon: <LanguageFlag lang={l.code} /> }))} />
            </Field>
            <Field label={t('Zona horaria')}>
              <Select label={t('Zona horaria')} value={prefs.timeZone ?? ''} onChange={(value) => set({ timeZone: value === '' ? null : value })} options={[{ value: '', label: t('La del navegador ({zona})', { zona: zone }) }, ...zones.map((z) => ({ value: z, label: z.replaceAll('_', ' ') }))]} />
            </Field>
            <Choice
              legend={t('Formato de fecha')}
              value={prefs.dateFormat}
              onChange={(dateFormat) => set({ dateFormat })}
              options={[
                { value: 'dd/mm/yyyy', label: t('día/mes/año'), thumb: <TextThumb size={0.75}>{'31/12'}</TextThumb> },
                { value: 'yyyy-mm-dd', label: t('año-mes-día'), thumb: <TextThumb size={0.75}>{'12-31'}</TextThumb> },
              ]}
            />
            <Choice
              legend={t('Formato de hora')}
              value={prefs.timeFormat}
              onChange={(timeFormat) => set({ timeFormat })}
              options={[
                { value: '24h', label: time('24h'), thumb: <TextThumb>{'24 h'}</TextThumb> },
                { value: '12h', label: time('12h'), thumb: <TextThumb>{'12 h'}</TextThumb> },
              ]}
              note={t('Así se ve ahora: {ejemplo}', { ejemplo: `${formatDate(example)} ${formatTime(example)}` })}
            />
          </Section>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title={t('¿Restablecer todas las preferencias?')}
          message={t('Vuelven a los valores de siempre la apariencia, la navegación, la accesibilidad y la región. Tus datos y la configuración del tablero no cambian.')}
          confirmLabel={t('Restablecer todo')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            reset(Object.keys(DEFAULTS) as PrefKey[])();
          }}
        />
      )}
    </div>
  );
}
