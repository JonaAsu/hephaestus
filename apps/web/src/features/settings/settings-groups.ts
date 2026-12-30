import type { SettingKey } from '@aisd/core';
import { msg } from '../../i18n/core';

/** Pestañas de la pantalla Configuración. Las de `subgrupos` muestran ajustes; las demás, su propio módulo. */
export type SettingsTabId = 'ejecucion' | 'datos' | 'basedatos' | 'integraciones' | 'permisos' | 'plantillas' | 'servidor';

export interface SettingsSubgroup {
  id: string;
  titulo: string;
  ayuda: string;
  keys: readonly SettingKey[];
}

export interface SettingsTab {
  id: SettingsTabId;
  titulo: string;
  /** Una línea debajo del nombre en el menú. */
  resumen: string;
  ayuda: string;
  subgrupos?: readonly SettingsSubgroup[];
}

export const SETTINGS_TABS: readonly SettingsTab[] = [
  {
    id: 'ejecucion',
    titulo: msg('Ejecución'),
    resumen: msg('Cola, tiempos y permisos'),
    ayuda: msg('Cómo corre la cola de tareas: cuántos runs a la vez, cuánto pueden durar y qué pasa cuando un agente pide permiso.'),
    subgrupos: [
      {
        id: 'tareas-nuevas',
        titulo: msg('Tareas nuevas'),
        ayuda: msg('Con qué viene armada una tarea nueva. El modelo, el esfuerzo, los permisos y la plantilla de cada agente se configuran en Agentes (o con «Usar como predeterminado» al crear una tarea).'),
        keys: ['tareaAgente', 'revisarCambios', 'sugerenciasTarea'],
      },
      {
        id: 'cola',
        titulo: msg('Cola'),
        ayuda: msg('Cuántas tareas se ejecutan en paralelo y si la cola acepta arrancar tareas nuevas. Pausarla no corta lo que ya está corriendo.'),
        keys: ['paralelismo', 'colaPausada'],
      },
      {
        id: 'limites',
        titulo: msg('Límites de tiempo'),
        ayuda: msg('Tope para que una cola larga no consuma toda la ventana de uso de tu suscripción. Un run no tiene tiempo máximo: si se cuelga, se cancela desde Ejecuciones.'),
        keys: ['presupuestoDiarioMin'],
      },
      {
        id: 'costos',
        titulo: msg('Costos'),
        ayuda: msg('De dónde sale el valor en USD de cada run. Con una suscripción es el equivalente en precio de API: lo que habría costado, no lo que pagaste.'),
        keys: ['preciosOpenAI'],
      },
      {
        id: 'aprobaciones',
        titulo: msg('Permisos durante la ejecución'),
        ayuda: msg('Qué pasa cuando un agente quiere usar una herramienta que ninguna política auto-aprueba: preguntarte, y cuánto esperar la respuesta.'),
        keys: ['aprobacionInteractiva', 'aprobacionExpiraSeg'],
      },
      {
        id: 'pipelines',
        titulo: msg('Pipelines'),
        ayuda: msg('En una tarea de varios pasos, cuánto del trabajo del paso anterior recibe el siguiente y qué pasa cuando una verificación falla.'),
        keys: ['handoffMaxLineas', 'verificacionVueltas', 'verificacionTimeoutMin', 'revisionVueltas', 'aislarEnlaces'],
      },
    ],
  },
  {
    id: 'datos',
    titulo: msg('Datos'),
    resumen: msg('Retención, archivado y memoria'),
    ayuda: msg('Cuánto se guarda, cuándo se limpia solo y qué se rescata de cada sesión. La limpieza y el barrido de sesiones corren al arrancar y cada 6 horas.'),
    subgrupos: [
      {
        id: 'retencion',
        titulo: msg('Ejecuciones'),
        ayuda: msg('Pasado este tiempo, de cada run se borra lo pesado (los eventos de la consola y el diff). El prompt, la respuesta final, el costo y el estado se conservan: el historial de cada proyecto no se pierde.'),
        keys: ['retencionDias'],
      },
      {
        id: 'archivado',
        titulo: msg('Tareas hechas'),
        ayuda: msg('Las tareas en Hecha se archivan solas: salen del tablero y quedan en el módulo Archivo.'),
        keys: ['archivarHechasDias'],
      },
      {
        id: 'memoria',
        titulo: msg('Memoria de sesiones'),
        ayuda: msg('Lo que se pidió y decidió en cada sesión, guardado en la base (y en tus notas) para no perderlo cuando el agente borre la transcripción, sin tener que guardar las transcripciones enteras. Se ve y se guarda a mano desde Sesiones.'),
        keys: ['memoriaFuentes', 'memoriaResumen', 'memoriaVault', 'memoriaContexto', 'leccionesContexto'],
      },
      {
        id: 'mapa',
        titulo: msg('Mapa del proyecto'),
        ayuda: msg('Un escaneo de cada repo (archivos, imports, rutas, tablas) para que el agente no tenga que explorarlo desde cero en cada run.'),
        keys: ['componentesLectura', 'mapaProyecto', 'mapaDescripciones', 'mapaVault'],
      },
    ],
  },
  {
    id: 'basedatos',
    titulo: msg('Base de datos'),
    resumen: msg('SQLite o PostgreSQL y traslado'),
    ayuda: msg('El motor donde vive todo (tareas, ejecuciones, configuración) y el traslado entre SQLite y PostgreSQL.'),
  },
  {
    id: 'integraciones',
    titulo: msg('Integraciones'),
    resumen: msg('Notas, avisos, mejora de prompts y git'),
    ayuda: msg('Conexiones con otras herramientas. Todas arrancan apagadas: se encienden completando su campo principal. Guía completa en docs/INTEGRACIONES.md.'),
    subgrupos: [
      {
        id: 'notas',
        titulo: msg('Notas (Obsidian, Logseq…)'),
        ayuda: msg('Tus notas como cerebro central: cada tarea se refleja en una nota con frontmatter y enlace al proyecto, más un índice moc-tablero.md. Funciona con Obsidian, Logseq o cualquier carpeta de Markdown con enlaces [[…]] (Foam, Zettlr, Dendron). El tablero solo reescribe su bloque de cada nota y nunca borra.'),
        keys: ['notasApp', 'obsidianVault', 'obsidianCarpeta', 'obsidianContexto',
        ],
      },
      {
        id: 'webhook',
        titulo: msg('Avisos (webhook)'),
        ayuda: msg('Un POST firmado cada vez que una tarea se crea o cambia de estado, para un bot (Grok, Telegram) u otra PC. Para que además consulten o encolen tareas, usá el MCP en /mcp.'),
        keys: ['webhookUrl'],
      },
      {
        id: 'mejora',
        titulo: msg('Mejora de prompts'),
        ayuda: msg('El botón «Mejorar prompt» de las tareas convierte la descripción en un prompt claro. Puede hacerlo un modelo local (LM Studio, Ollama, llama.cpp: la descripción nunca sale de esta máquina) o uno de tus agentes con su suscripción y el modelo que elijas.'),
        keys: ['mejoraAgente', 'mejoraAgenteModelo', 'mejoraUrl', 'mejoraModelo'],
      },
      {
        id: 'git',
        titulo: msg('Git'),
        ayuda: msg('Guardar el trabajo de cada tarea en una rama propia: un commit con solo los archivos que cambió la tarea, sin checkout, así tu carpeta, tus contenedores y lo que tengas sin commitear siguen igual. La rama, el mensaje y el autor salen de estos patrones y se pueden cambiar en cada commit. No hace push.'),
        keys: ['gitCommit', 'gitRama', 'gitAsunto', 'gitCuerpo', 'gitPie', 'gitAutor'],
      },
    ],
  },
  {
    id: 'permisos',
    titulo: msg('Permisos'),
    resumen: msg('Políticas de auto-aprobación'),
    ayuda: msg('Herramientas que un agente puede usar sin pedir permiso. Todo lo que no esté en una política se pregunta (o se deniega). Si varias aplican, gana la más específica: agente + proyecto, luego proyecto, luego agente, luego global.'),
  },
  {
    id: 'plantillas',
    titulo: msg('Plantillas'),
    resumen: msg('El prompt de cada paso: implementar, seguridad…'),
    ayuda: msg('El marco del prompt de un paso, elegido en «Plantilla» al crear una tarea. Con variables ({{titulo}}, {{descripcion}}…) envuelve el pedido; sin variables es un texto fijo (arquitectura, seguridad…) y el pedido va debajo. Por el MCP se usan por su nombre. Con «Sin plantilla» el agente recibe la descripción tal cual.'),
  },
  {
    id: 'servidor',
    titulo: msg('Servidor'),
    resumen: msg('Versión y estado'),
    ayuda: msg('Datos del servidor que corre el tablero.'),
  },
];

export const isSettingsTab = (value: string | null): value is SettingsTabId => SETTINGS_TABS.some((t) => t.id === value);

/** Secciones que se fusionaron en otra: los enlaces viejos (`?seccion=roles`) siguen llevando al lugar correcto. */
const MERGED_TABS: Readonly<Record<string, SettingsTabId>> = { roles: 'plantillas', prompts: 'plantillas' };

/** La pestaña que corresponde a `?seccion=…` (la primera si no hay ninguna o es desconocida). */
export function resolveSettingsTab(value: string | null): SettingsTabId {
  if (value !== null && Object.hasOwn(MERGED_TABS, value)) return MERGED_TABS[value]!;
  return isSettingsTab(value) ? value : 'ejecucion';
}

/** La pestaña donde vive cada ajuste (para marcar la que tiene cambios sin guardar o errores). */
export function tabOfSetting(key: SettingKey): SettingsTabId | null {
  return SETTINGS_TABS.find((t) => t.subgrupos?.some((g) => g.keys.includes(key)))?.id ?? null;
}

/**
 * Reparte `items` (en orden) en dos columnas contiguas lo más parejas posible según su peso. Se decide con datos
 * estáticos —no con la altura dibujada— para que abrir una ayuda no pase ninguna tarjeta de una columna a la otra.
 * Con un solo elemento, la segunda columna queda vacía; en pantallas angostas se apilan en el mismo orden.
 */
export function splitInTwo<T>(items: readonly T[], weightOf: (item: T) => number): [T[], T[]] {
  const total = items.reduce((sum, item) => sum + weightOf(item), 0);
  let left = 0;
  let best = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let cut = 0; cut <= items.length; cut += 1) {
    const diff = Math.abs(total - 2 * left);
    if (diff <= bestDiff) {
      bestDiff = diff;
      best = cut;
    }
    if (cut < items.length) left += weightOf(items[cut] as T);
  }
  return [items.slice(0, best), items.slice(best)];
}
