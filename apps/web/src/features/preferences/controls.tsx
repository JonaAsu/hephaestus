import { useId, type ReactNode } from 'react';
import { t } from '../../i18n';

/* Miniaturas (64×40): esquema de la disposición, con el acento en lo que cambia. */
export const Thumb = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 64 40" className="h-10 w-16 shrink-0 text-ink-mute" aria-hidden="true">
    <rect x="0.5" y="0.5" width="63" height="39" rx="3" fill="none" stroke="currentColor" opacity="0.5" />
    {children}
  </svg>
);
export const R = ({ x, y, w, h, o = 0.35, accent = false }: { x: number; y: number; w: number; h: number; o?: number; accent?: boolean }) => (
  <rect x={x} y={y} width={w} height={h} rx="1.5" fill={accent ? 'var(--color-amber)' : 'currentColor'} opacity={o} />
);
export const grid = (accent: (x: number, y: number) => boolean) => [4, 24, 44].flatMap((x) => [5, 21].map((y) => <R key={`${x}-${y}`} x={x} y={y} w={16} h={14} accent={accent(x, y)} o={accent(x, y) ? 0.8 : 0.15} />));
interface Option<T> {
  value: T;
  label: string;
  thumb: ReactNode;
}
/** Grupo de opciones con miniatura: radios de verdad, se recorren con las flechas. */
export function Choice<T extends string | number | boolean>({ legend, value, options, onChange, note }: { legend: string; value: T; options: Array<Option<T>>; onChange: (value: T) => void; note?: string }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(11rem,100%),1fr))] gap-2">
        {options.map((option) => (
          <label
            key={String(option.value)}
            className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${option.value === value ? 'border-amber bg-amber-bg font-semibold text-ink' : 'border-line-strong bg-card text-ink-soft hover:border-field'}`}
          >
            <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} className="sr-only" />
            {option.thumb}
            <span className="min-w-0">{option.label}</span>
          </label>
        ))}
      </div>
      {note !== undefined && <p className="mt-2 text-sm text-ink-mute">{note}</p>}
    </fieldset>
  );
}

export function Section({ title, onReset, note, children }: { title: string; onReset?: () => void; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-4 flex min-w-0 break-inside-avoid flex-col gap-5 rounded-md border border-line bg-card p-4 sm:px-5">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-ink-mute">{title}</h2>
        {onReset !== undefined && (
          <button type="button" onClick={onReset} aria-label={t('Restablecer {grupo}', { grupo: title })} className="min-h-11 rounded-md px-2 text-sm font-medium text-ink-mute hover:bg-overlay hover:text-ink pointer-fine:min-h-9">
            {t('Restablecer')}
          </button>
        )}
      </div>
      {note !== undefined && <p className="-mt-3 text-sm text-ink-mute">{note}</p>}
      {children}
    </section>
  );
}

export function Field({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-sm font-medium" aria-hidden="true">{label}</span>
      {children}
      {note !== undefined && <p className="text-sm text-ink-mute">{note}</p>}
    </div>
  );
}
