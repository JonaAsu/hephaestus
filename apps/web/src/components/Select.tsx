import type { ReactNode } from 'react';
import { SearchSelect } from './SearchSelect';

export interface SelectOption {
  value: string;
  label: string;
  /** Contexto a la derecha (p. ej. el dominio); también cuenta para la búsqueda. */
  hint?: string;
  color?: string;
  icon?: ReactNode;
}

interface SelectProps {
  options: readonly SelectOption[];
  value: string;
  onChange: (value: string) => void;
  /** Nombre accesible del campo. */
  label: string;
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
  /** Ver `SearchSelect`: posición y ancho de la lista. */
  listClassName?: string;
}

const BASE = 'w-full rounded-lg bg-card px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber disabled:opacity-40';

/**
 * Lista desplegable con buscador (estilo select2, sin librerías): escribís y se filtra ignorando mayúsculas y acentos.
 * Reemplaza a todo `<select>` del sistema. Es el modo «selector» de `SearchSelect` con las opciones en forma de valor.
 */
export function Select({ options, value, onChange, label, placeholder, id, disabled, invalid = false, describedBy, className, listClassName }: SelectProps) {
  return (
    <SearchSelect
      options={options.map(({ value: optionValue, ...rest }) => ({ id: optionValue, ...rest }))}
      value={value}
      onPick={onChange}
      label={label}
      placeholder={placeholder ?? label}
      {...(id === undefined ? {} : { id })}
      {...(disabled === undefined ? {} : { disabled })}
      {...(describedBy === undefined ? {} : { describedBy })}
      {...(listClassName === undefined ? {} : { listClassName })}
      invalid={invalid}
      className={className ?? `${BASE} border ${invalid ? 'border-bad' : 'border-line-strong'}`}
    />
  );
}
