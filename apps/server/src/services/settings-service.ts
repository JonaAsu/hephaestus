import {
  SETTING_DEFS,
  SETTING_KEYS,
  parseStoredSettings,
  serializeSetting,
  validateSettingsPatch,
  type Settings,
  type UnitOfWork,
} from '@aisd/core';
import { ValidationError } from './errors';

export type SettingsListener = (settings: Settings) => void;

export class SettingsService {
  private readonly listeners = new Set<SettingsListener>();

  constructor(private readonly uow: UnitOfWork) {}

  /** Ajustes vigentes: lo guardado, completado con los valores por defecto. */
  async get(): Promise<Settings> {
    return parseStoredSettings(await this.uow.repos.settings.all());
  }

  /** Valida y guarda un cambio parcial de forma atómica (todo o nada), y avisa a quien escucha. */
  async update(patch: Record<string, unknown>): Promise<Settings> {
    const result = validateSettingsPatch(patch);
    if (!result.ok) {
      const detail = Object.entries(result.errors)
        .map(([key, message]) => `${SETTING_DEFS[key as keyof typeof SETTING_DEFS]?.etiqueta ?? key}: ${message}`)
        .join('; ');
      throw new ValidationError(`Ajustes inválidos — ${detail}.`);
    }

    await this.uow.transaction(async (tx) => {
      for (const key of SETTING_KEYS) {
        const value = result.value[key];
        if (value !== undefined) await tx.settings.set(key, serializeSetting(value));
      }
    });

    const updated = await this.get();
    for (const listener of [...this.listeners]) {
      try {
        listener(updated);
      } catch {
        // un oyente roto no debe impedir que el cambio se aplique ni avisar a los demás
      }
    }
    return updated;
  }

  onChange(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
