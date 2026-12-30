interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Nombre accesible del interruptor (siempre obligatorio: no hay casilla con texto propio). */
  label: string;
  id?: string;
  disabled?: boolean;
  /** Id del elemento que lo describe (p. ej. su ayuda). */
  describedBy?: string;
  /** `sm` para filas densas (selección en una tarjeta). */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Interruptor (switch) accesible: reemplaza a TODA casilla del sistema. Es un `<button role="switch">`, así que se
 * activa con clic, Espacio o Enter y los lectores de pantalla anuncian «activado/desactivado».
 */
export function Toggle({ checked, onChange, label, id, disabled = false, describedBy, size = 'md', className = '' }: ToggleProps) {
  const track = size === 'sm' ? 'h-5 w-9 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[""]' : 'h-6 w-11'; // el `after` agranda el área de toque del chico sin agrandarlo
  const knob = size === 'sm' ? 'size-4' : 'size-5';
  const shift = size === 'sm' ? 'translate-x-4' : 'translate-x-5';
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-40 ${track} ${
        checked ? 'border-amber bg-amber' : 'border-field bg-raised'
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute left-0.5 rounded-full shadow transition-transform duration-150 motion-reduce:transition-none ${knob} ${checked ? `${shift} bg-on-amber` : 'translate-x-0 bg-ink-soft'}`}
      />
    </button>
  );
}
