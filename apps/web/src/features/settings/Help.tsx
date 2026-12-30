import { useId, useState, type ReactNode } from 'react';
import { t } from '../../i18n';

/**
 * Título con un «?» que despliega su ayuda debajo. La ayuda queda oculta hasta que se pide, así las secciones son
 * compactas; igual se mantiene en el DOM para que `aria-describedby` la lea.
 */
export function HelpHeading({
  title,
  help,
  level,
  helpId,
  name,
  children,
}: {
  title: ReactNode;
  /** Nombre para el botón («Ayuda: <nombre>») cuando el título no es texto (p. ej. un <label>). */
  name?: string;
  help: ReactNode;
  level: 2 | 3 | 'campo';
  /** id del párrafo de ayuda (para `aria-describedby` de un campo); si no, se genera. */
  helpId?: string;
  /** Lo que va a la derecha del título (p. ej. el control de un ajuste). */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const generated = useId();
  const id = helpId ?? `ayuda-${generated}`;
  const label = name ?? (typeof title === 'string' ? title : t('esta sección'));
  const heading =
    level === 2 ? (
      <h2 className="text-lg font-bold">{title}</h2>
    ) : level === 3 ? (
      <h3 className="text-[0.9375rem] font-bold">{title}</h3>
    ) : (
      title
    );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2.5">
        {/* El control baja de renglón si no entra; el título y su «?» no se separan. */}
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
          {heading}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls={id}
            aria-label={t('Ayuda: {nombre}', { nombre: label })}
            title={t('Ayuda')}
            className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs font-bold leading-none ${
              open ? 'border-amber bg-amber/15 text-amber' : 'border-line-strong text-ink-mute hover:border-amber hover:text-amber'
            }`}
          >
            ?
          </button>
        </div>
        {children !== undefined && <div className="ml-auto">{children}</div>}
      </div>
      <p id={id} hidden={!open} className="mt-2 rounded-lg border border-line bg-card px-4 py-3 text-[0.8125rem] leading-relaxed text-ink-soft">
        {help}
      </p>
    </div>
  );
}
