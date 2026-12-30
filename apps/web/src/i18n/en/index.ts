import board from './board';
import catalog from './catalog';
import common from './common';
import reports from './reports';
import settings from './settings';
import shell from './shell';

/** Las partes se mantienen por carpeta de la interfaz; `i18n.test.ts` verifica que ninguna clave se defina dos veces distinta. */
export const PARTS = { common, shell, board, settings, catalog, reports,
} as const;

const en: Readonly<Record<string, string>> = Object.assign({}, ...Object.values(PARTS));

export default en;
