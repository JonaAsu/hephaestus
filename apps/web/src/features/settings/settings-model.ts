import type { Settings, SettingKey } from '@aisd/core';
import type { SettingDefinition } from '../../api/client';
import { t } from '../../i18n/core';

/** Valor del campo tal como lo escribe la persona (texto para los números, para poder validar lo a medio escribir). */
export type Draft = Record<string, string | boolean>;

export function draftFrom(values: Settings): Draft {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, typeof value === 'boolean' ? value : String(value)]));
}

export type DraftResult = { ok: true; patch: Partial<Settings> } | { ok: false; errors: Partial<Record<SettingKey, string>> };

/**
 * Compara el borrador con lo guardado y arma SOLO lo que cambió. Valida el rango antes de ir al servidor
 * (el servidor vuelve a validar: esto solo ahorra un viaje y marca el campo exacto).
 */
export function diffDraft(draft: Draft, saved: Settings, definitions: Record<SettingKey, SettingDefinition>): DraftResult {
  const patch: Record<string, number | boolean | string> = {};
  const errors: Partial<Record<SettingKey, string>> = {};

  for (const key of Object.keys(definitions) as SettingKey[]) {
    const def = definitions[key];
    const raw = draft[key];
    if (raw === undefined) continue;

    if (def.tipo === 'bool') {
      if (raw !== saved[key]) patch[key] = Boolean(raw);
      continue;
    }

    if (def.tipo === 'text') {
      const text = String(raw).trim();
      if (text.length > def.maxLen) errors[key] = t('Admite hasta {max} caracteres.', { max: def.maxLen });
      else if (text !== saved[key]) patch[key] = text;
      continue;
    }

    const text = String(raw).trim();
    const value = Number(text);
    if (text === '' || !Number.isInteger(value)) errors[key] = t('Ingresá un número entero.');
    else if (value < def.min || value > def.max) errors[key] = t('Debe estar entre {min} y {max}.', { min: def.min, max: def.max });
    else if (value !== saved[key]) patch[key] = value;
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, patch: patch as Partial<Settings> };
}
