/**
 * Medidas compartidas de Configuración. Las columnas se deciden por el ancho del PROPIO panel (consultas de
 * contenedor: el padre lleva `@container`), no por el de la ventana: con el menú colapsado hay más lugar y se pasa a
 * dos columnas sin tocar nada. Nunca más de dos: cada tarjeta tiene que dar espacio a sus textos y ayudas.
 */

/** Padre de las tarjetas: habilita las variantes `@…` de abajo. */
export const PANEL = 'min-w-0 @container';

/** Dos columnas solo cuando el panel mide 64rem o más; por debajo, una sola y a todo el ancho. */
export const GRID_2 = 'grid items-start gap-5 @5xl:grid-cols-2';
/** Contenedor de dos columnas FIJAS (cada columna es un `div` propio): ver `splitInTwo`. */
export const COLUMNS_2 = 'grid items-start gap-5 @5xl:grid-cols-2';

export const CARD = 'rounded-2xl border border-line bg-panel p-5 @3xl:p-6';
export const CARD_NEW = 'rounded-2xl border border-dashed border-line-strong bg-panel p-5 @3xl:p-6';

export const LABEL = 'mb-1.5 block text-[0.8125rem] font-semibold text-ink-soft';
export const FIELD = 'w-full rounded-lg border border-line-strong bg-card px-3.5 py-2.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber';

/** Plantillas y prompts: áreas de texto amplias (largas, con listas y bloques), que crecen hacia abajo si hace falta. */
export const TEXTAREA = `${FIELD} min-h-[22rem] resize-y font-mono text-[0.8125rem] leading-relaxed`;
export const TEXTAREA_NEW = `${FIELD} min-h-[14rem] resize-y font-mono text-[0.8125rem] leading-relaxed`;

/** Botón principal (acción que crea o guarda) y secundario, para encabezados y pies de diálogo. */
export const BTN_PRIMARY = 'rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:cursor-not-allowed disabled:opacity-50';
export const BTN_SECONDARY = 'rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50';
