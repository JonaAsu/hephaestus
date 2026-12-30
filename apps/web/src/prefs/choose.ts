import { notify } from '../components/Snackbar';
import { t } from '../i18n';
import type { Prefs } from './model';
import { setPrefs } from './store';

/** Hasta dónde vale una elección: esta aplicación o todas las de la persona. Solo importa si hay otro lugar donde guardarla. */
export type Scope = 'app' | 'todas';
export interface ChooseOptions {
  /** Omitido = lo que la persona tenga elegido. */
  alcance?: Scope;
  /** No hace falta confirmarla (abrir o cerrar el menú). */
  silencioso?: boolean;
}

/** Quien guarda además en otro lado que el navegador; `true` = se hizo cargo, también de avisar. */
type Keeper = (changes: Partial<Prefs>, options: ChooseOptions) => boolean;
let keeper: Keeper = () => false;
export const setKeeper = (next: Keeper): void => void (keeper = next);

/** Una elección de la persona: se ve al instante y queda en este navegador. */
export function choose(changes: Partial<Prefs>, options: ChooseOptions = {}): void {
  setPrefs(changes);
  if (!keeper(changes, options) && options.silencioso !== true) notify(t('Preferencias guardadas en este navegador.'));
}
