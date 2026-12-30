import { isFlagSafe } from './flags';

/**
 * Ajustes del dashboard. Viven en la tabla `settings` (clave/valor, siempre texto) y esta es la ÚNICA
 * definición de qué claves existen, su tipo, su valor por defecto y sus límites.
 */

interface IntDef {
  tipo: 'int';
  def: number;
  min: number;
  max: number;
  etiqueta: string;
  ayuda: string;
  unidad?: string;
}

/** Solo aplica si otro ajuste está vacío (`vacio: true`) o no; si no aplica, la UI lo atenúa y explica por qué. */
interface SoloSi {
  ajuste: string;
  vacio: boolean;
  motivo: string;
}

interface BoolDef {
  tipo: 'bool';
  def: boolean;
  etiqueta: string;
  ayuda: string;
  soloSi?: SoloSi;
}

interface TextDef {
  tipo: 'text';
  def: string;
  maxLen: number;
  etiqueta: string;
  ayuda: string;
  /** Pista dentro del campo cuando está vacío. */
  placeholder?: string;
  /**
   * Validación extra del valor no vacío: URL http(s), ruta absoluta sin `..` ni caracteres de control, o carpeta
   * relativa (letras, números, espacio, `_.-` y `/`, sin `.`/`..` ni carpetas ocultas). `agente`: id de un agente
   * configurado (la UI ofrece la lista); `modelo`: nombre de modelo apto para pasarse como flag a un CLI (la UI ofrece
   * los del agente que indica `agenteDe`). Que el agente exista se comprueba al usarlo: los agentes no son del core.
   */
  formato?: 'url' | 'ruta' | 'carpeta' | 'agente' | 'modelo' | 'patron-rama' | 'autor-git';
  /** Con `formato: 'modelo'`: el ajuste que dice de qué agente son los modelos. */
  agenteDe?: string;
  /** Lista cerrada de valores (la UI muestra un selector). */
  opciones?: ReadonlyArray<{ valor: string; etiqueta: string }>;
  soloSi?: SoloSi;
}

function formatError(formato: TextDef['formato'], value: string): string | null {
  if (value === '' || formato === undefined) return null;
  if (formato === 'patron-rama') {
    if (!/^[A-Za-z0-9._/{}-]+$/.test(value)) return 'solo letras sin acentos, números, «. _ - /» y variables entre llaves';
    if (value.startsWith('/') || value.startsWith('-') || value.endsWith('/') || value.includes('..') || value.includes('//')) return 'no puede empezar con «/» o «-», terminar en «/» ni tener «..» o «//»';
    return null;
  }
  if (formato === 'autor-git') return /^[^<>\n]+ <[^<>\s@]+@[^<>\s]+>$/.test(value) ? null : 'debe ser «Nombre <email@dominio>»';
  if (formato === 'agente') return /^[a-z][a-z0-9-]{0,31}$/.test(value) ? null : 'debe ser el id de un agente (minúsculas, números y guiones)';
  if (formato === 'modelo') return isFlagSafe(value) ? null : 'no puede empezar con "-", tener espacios ni caracteres de control';
  if (formato === 'url') {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return 'debe ser una URL completa (http://… o https://…)';
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'debe empezar con http:// o https://';
    if (url.username !== '' || url.password !== '') return 'no puede llevar usuario ni contraseña en la URL';
    return null;
  }
  if (formato === 'carpeta') {
    if (!/^[\p{L}\p{N} _.-]+(\/[\p{L}\p{N} _.-]+)*$/u.test(value)) return 'debe ser una carpeta relativa (p. ej. tablero o proyectos/tablero), sin / al principio';
    if (value.split('/').some((part) => part.startsWith('.'))) return 'no puede tener «.», «..» ni carpetas ocultas';
    return null;
  }
  // eslint-disable-next-line no-control-regex -- justamente se buscan caracteres de control
  if (/[\u0000-\u001f\u007f]/.test(value)) return 'no puede tener caracteres de control';
  if (!value.startsWith('/')) return 'debe ser una ruta absoluta (empieza con /)';
  if (value.split('/').includes('..')) return 'no puede tener «..»';
  return null;
}

export const SETTING_DEFS = {
  paralelismo: {
    tipo: 'int',
    def: 3,
    min: 1,
    max: 16,
    etiqueta: 'Runs en paralelo',
    ayuda: 'Máximo de runs simultáneos entre proyectos distintos. Un mismo proyecto nunca corre dos a la vez. Los límites de tu suscripción son compartidos: conviene un valor bajo.',
  },
  presupuestoDiarioMin: {
    tipo: 'int',
    def: 0,
    min: 0,
    max: 1440,
    unidad: 'min',
    etiqueta: 'Presupuesto diario de tiempo de ejecución',
    ayuda: 'Minutos de ejecución por día, sumando todos los runs. Al agotarse la cola se pausa hasta mañana. 0 = sin límite. Es lo que realmente consume la ventana de uso de tu suscripción.',
  },
  preciosOpenAI: {
    tipo: 'bool',
    def: true,
    etiqueta: 'Consultar los precios de OpenAI',
    ayuda: 'Codex informa tokens, no dólares: su valor se calcula con la lista pública de precios que mantiene LiteLLM en GitHub, que se descarga una vez por día. Solo se descarga: no se envía nada tuyo. Apagado, se usan los últimos precios descargados (o los que trae esta versión).',
  },
  retencionDias: {
    tipo: 'int',
    def: 30,
    min: 1,
    max: 3650,
    unidad: 'días',
    etiqueta: 'Retención de ejecuciones',
    ayuda: 'De los runs terminados más viejos que esto se borran los eventos de la consola y el diff. El run, con su prompt y su respuesta final, se conserva en el historial del proyecto; las tareas tampoco se tocan.',
  },
  archivarHechasDias: {
    tipo: 'int',
    def: 30,
    min: 0,
    max: 3650,
    unidad: 'días',
    etiqueta: 'Archivar tareas hechas',
    ayuda: 'Las tareas en Hecha sin tocar hace más de esto se archivan solas: salen del tablero y quedan en el módulo Archivo (se pueden desarchivar). 0 = solo archivado manual.',
  },
  aprobacionExpiraSeg: {
    tipo: 'int',
    def: 60,
    min: 5,
    max: 3600,
    unidad: 's',
    etiqueta: 'Expiración de aprobaciones',
    ayuda: 'Cuánto espera un agente la respuesta a una solicitud de permiso antes de que se deniegue.',
  },
  handoffMaxLineas: {
    tipo: 'int',
    def: 400,
    min: 20,
    max: 5000,
    unidad: 'líneas',
    etiqueta: 'Diff que se pasa al paso siguiente',
    ayuda: 'En un pipeline, cuántas líneas del diff del paso anterior se incluyen en el prompt del siguiente. El diff completo se guarda en un archivo y su ruta se le indica al agente.',
  },
  aislarEnlaces: {
    tipo: 'text',
    def: 'node_modules, vendor, .env',
    maxLen: 300,
    etiqueta: 'Tareas aisladas: qué enlazar en la copia',
    ayuda: 'Una tarea aislada corre en una copia del repositorio (git worktree), que solo trae lo versionado. Los nombres de esta lista (separados por coma) que existan en la carpeta del componente y git ignore se enlazan en la copia, para que los tests y el build funcionen sin reinstalar. Ojo: son enlaces, lo que el agente escriba ahí cambia el original. Vacío = no enlazar nada.',
  },
  leccionesContexto: {
    tipo: 'bool',
    def: true,
    etiqueta: 'Darles a los agentes las lecciones del proyecto',
    ayuda: 'Cada paso de agente recibe las lecciones guardadas del proyecto (Proyectos → Sesiones y políticas): las correcciones que pediste antes, para que no se repitan. Apagado, se conservan pero no viajan.',
  },
  verificacionVueltas: {
    tipo: 'int',
    def: 2,
    min: 0,
    max: 5,
    unidad: 'vueltas',
    etiqueta: 'Correcciones automáticas tras una verificación fallida',
    ayuda: 'Cuando un paso de verificación falla, cuántas veces se le devuelve la salida al agente para que lo corrija antes de dejar la tarea en Revisión. 0 = nunca: una verificación fallida va directo a Revisión.',
  },
  revisionVueltas: {
    tipo: 'int',
    def: 2,
    min: 0,
    max: 5,
    unidad: 'vueltas',
    etiqueta: 'Correcciones automáticas cuando un revisor pide cambios',
    ayuda: 'En un paso de revisión con veredicto, cuántas veces se le devuelve el trabajo al agente anterior cuando el revisor pide cambios, antes de dejar la tarea en Revisión para que decidas vos. 0 = nunca: un «cambios» va directo a Revisión.',
  },
  verificacionTimeoutMin: {
    tipo: 'int',
    def: 15,
    min: 1,
    max: 240,
    unidad: 'min',
    etiqueta: 'Tiempo máximo de un comando de verificación',
    ayuda: 'Un comando de verificación (tests, lint, build) que tarda más que esto se corta y la tarea queda en Revisión.',
  },
  aprobacionInteractiva: {
    tipo: 'bool',
    def: true,
    etiqueta: 'Preguntar antes de usar herramientas no aprobadas',
    ayuda: 'Si un agente (por ahora solo Claude) quiere usar una herramienta que ninguna política auto-aprueba, se te pide permiso. Si nadie responde a tiempo se deniega y el run continúa. Apagado, lo no aprobado se deniega al instante (útil para colas sin supervisión).',
  },
  colaPausada: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Cola pausada',
    ayuda: 'Los runs en curso terminan, pero no arranca ninguno nuevo.',
  },
  tareaAgente: {
    tipo: 'text',
    def: '',
    maxLen: 32,
    formato: 'agente',
    placeholder: 'Ninguno (elegirlo en cada tarea)',
    etiqueta: 'Agente por defecto',
    ayuda: 'El agente que viene elegido al crear una tarea. También se fija desde la pantalla Agentes («Usar por defecto») o con «Usar como predeterminado» en la propia tarea. Su modelo, esfuerzo, permisos y plantilla por defecto se editan en Agentes. Siempre se puede cambiar en cada tarea.',
  },
  gitCommit: {
    tipo: 'text',
    def: '',
    maxLen: 12,
    opciones: [
      { valor: '', etiqueta: 'Apagado' },
      { valor: 'manual', etiqueta: 'Con un botón en la tarea' },
      { valor: 'al-aprobar', etiqueta: 'Al aprobar la revisión (y con el botón)' },
    ],
    etiqueta: 'Git: guardar el trabajo de cada tarea en una rama',
    ayuda: 'Hace un commit con SOLO los archivos que cambió la tarea, en una rama propia, sin checkout: tu carpeta, tu índice y lo que tengas sin commitear en otros archivos no se tocan, así que contenedores y servidores siguen viendo los cambios. Antes de cada commit se abre un diálogo con la rama, el mensaje y los archivos, todo editable. Si editaste a mano alguno de esos archivos, tu versión entra en el commit. No corre los hooks de commit del repo ni hace push.',
  },
  gitRama: {
    tipo: 'text',
    def: 'hephaestus/{tarea}-{id}',
    maxLen: 120,
    formato: 'patron-rama',
    soloSi: { ajuste: 'gitCommit', vacio: false, motivo: 'Los commits en rama están apagados.' },
    etiqueta: 'Git: nombre de la rama',
    ayuda: 'Patrón del nombre. Variables: {tarea} (título en minúsculas y con guiones), {id} (8 caracteres de la tarea), {proyecto}, {agente} (el del último paso) y {fecha} (AAAAMMDD). Por ejemplo feature/{proyecto}/{tarea}. Si la rama ya existe y es de la misma tarea, el commit nuevo se suma encima; si es de otra cosa, hay que elegir otro nombre.',
  },
  gitAsunto: {
    tipo: 'text',
    def: '{titulo}',
    maxLen: 200,
    soloSi: { ajuste: 'gitCommit', vacio: false, motivo: 'Los commits en rama están apagados.' },
    etiqueta: 'Git: asunto del commit',
    ayuda: 'La primera línea del mensaje. Variables: {titulo}, {proyecto}, {agente}, {id} y {fecha}. Por ejemplo «feat: {titulo}».',
  },
  gitCuerpo: {
    tipo: 'text',
    def: 'resumen',
    maxLen: 12,
    opciones: [
      { valor: 'resumen', etiqueta: 'La respuesta final del agente' },
      { valor: 'descripcion', etiqueta: 'La descripción de la tarea' },
      { valor: 'ambos', etiqueta: 'Descripción y respuesta' },
      { valor: '', etiqueta: 'Nada (solo el asunto)' },
    ],
    soloSi: { ajuste: 'gitCommit', vacio: false, motivo: 'Los commits en rama están apagados.' },
    etiqueta: 'Git: cuerpo del commit',
    ayuda: 'Qué va debajo del asunto. La respuesta es la del último run que cambió archivos. En el diálogo se puede reescribir.',
  },
  gitPie: {
    tipo: 'text',
    def: '',
    maxLen: 300,
    placeholder: 'Ninguna',
    soloSi: { ajuste: 'gitCommit', vacio: false, motivo: 'Los commits en rama están apagados.' },
    etiqueta: 'Git: línea final del commit',
    ayuda: 'Se agrega al final del mensaje, separada por una línea en blanco. Por ejemplo «Co-Authored-By: Claude <noreply@anthropic.com>». Variable: {agente}.',
  },
  gitAutor: {
    tipo: 'text',
    def: '',
    maxLen: 200,
    formato: 'autor-git',
    placeholder: 'La identidad de git de cada repositorio',
    soloSi: { ajuste: 'gitCommit', vacio: false, motivo: 'Los commits en rama están apagados.' },
    etiqueta: 'Git: autor de los commits',
    ayuda: 'Vacío: el user.name y user.email que git usa en ese repositorio (su configuración local o la global). Con un valor, «Nombre <email>», se usa ese en todos.',
  },
  revisarCambios: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Revisar los cambios antes de dar una tarea por hecha',
    ayuda: 'Viene marcado en cada tarea nueva (se puede cambiar en la tarea). Si algún run de la tarea cambió archivos, al terminar queda en Revisión con los diffs, para aprobarla o pedir cambios, en vez de pasar directo a Hecha. Sin cambios en los archivos pasa a Hecha igual.',
  },
  mejoraAgente: {
    tipo: 'text',
    def: '',
    maxLen: 32,
    formato: 'agente',
    placeholder: 'Servidor local (LM Studio, Ollama…)',
    etiqueta: 'Mejora de prompts: con qué',
    ayuda: 'Quién convierte la descripción en un prompt: el servidor local (LM Studio, Ollama: la descripción no sale de esta máquina) o uno de tus agentes, con su propia suscripción o clave (Claude, Codex…). Con un agente, la descripción viaja a su proveedor como cualquier tarea; corre en una carpeta temporal vacía, sin herramientas ni acceso a tus proyectos, y no queda como sesión.',
  },
  mejoraAgenteModelo: {
    tipo: 'text',
    def: '',
    maxLen: 200,
    formato: 'modelo',
    agenteDe: 'mejoraAgente',
    etiqueta: 'Mejora de prompts: modelo del agente',
    ayuda: 'Modelo del agente elegido para mejorar prompts. Vacío = el primero que declara el agente. Uno chico y rápido (p. ej. Haiku o Sonnet en Claude) alcanza y gasta menos de tu cuota.',
  },
  mejoraUrl: {
    tipo: 'text',
    def: 'http://127.0.0.1:1234',
    maxLen: 200,
    soloSi: { ajuste: 'mejoraAgente', vacio: true, motivo: 'No se usa: la mejora la hace el agente elegido arriba.' },
    etiqueta: 'Mejora de prompts: servidor local',
    ayuda: 'Servidor OpenAI-compatible que convierte la descripción de una tarea en un prompt. LM Studio: http://127.0.0.1:1234 · Ollama: http://127.0.0.1:11434. Solo se aceptan direcciones locales: la descripción nunca sale de esta máquina.',
  },
  mejoraModelo: {
    tipo: 'text',
    def: '',
    maxLen: 200,
    placeholder: 'el que esté cargado',
    soloSi: { ajuste: 'mejoraAgente', vacio: true, motivo: 'No se usa: la mejora la hace el agente elegido arriba.' },
    etiqueta: 'Mejora de prompts: modelo local',
    ayuda: 'Modelo del servidor local (p. ej. qwen2.5:3b en Ollama). Vacío = el que el servidor tenga cargado (LM Studio lo permite; Ollama exige nombrarlo). Alcanza con un modelo chico (3B–8B).',
  },
  notasApp: {
    tipo: 'text',
    def: 'obsidian',
    maxLen: 20,
    opciones: [
      { valor: 'obsidian', etiqueta: 'Obsidian' },
      { valor: 'logseq', etiqueta: 'Logseq' },
      { valor: 'markdown', etiqueta: 'Carpeta Markdown (Foam, Zettlr, VS Code, Dendron…)' },
    ],
    etiqueta: 'Notas: aplicación',
    ayuda: 'Con qué abrís las notas. Obsidian: el vault debe tener .obsidian y el contexto se busca en proyectos/. Logseq: el grafo debe tener la carpeta logseq/ y las notas van dentro de pages/. Carpeta Markdown: cualquier carpeta existente con notas .md y enlaces [[…]] (Foam, Zettlr, Dendron, VS Code); no exige marca, así que revisá bien la ruta. En todas: frontmatter YAML, enlaces [[nota]] y etiquetas #tag.',
  },
  obsidianVault: {
    tipo: 'text',
    def: '',
    maxLen: 500,
    formato: 'ruta',
    placeholder: 'apagado',
    etiqueta: 'Notas: vault o carpeta raíz',
    ayuda: 'Ruta absoluta de tu vault (Obsidian), grafo (Logseq) o carpeta de notas. Cada tarea se refleja en una nota con frontmatter y enlace a [[proyecto-…]], y un índice moc-tablero.md. El tablero solo reescribe su bloque de cada nota: lo que escribas fuera se conserva. Nunca borra notas. Vacío = apagado.',
  },
  obsidianCarpeta: {
    tipo: 'text',
    def: 'tablero',
    maxLen: 200,
    formato: 'carpeta',
    etiqueta: 'Notas: carpeta',
    ayuda: 'Carpeta dentro del vault donde van las notas de tareas (se crea si no existe). En Logseq es relativa a pages/.',
  },
  obsidianContexto: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Notas: contexto del proyecto',
    ayuda: 'Al ejecutar, el agente recibe también la nota proyecto-<nombre>.md (hasta 8000 caracteres): en Obsidian bajo proyectos/, en Logseq bajo pages/, en una carpeta Markdown bajo proyectos/ o en la raíz. Ojo: esa nota viaja al proveedor del agente.',
  },
  memoriaFuentes: {
    tipo: 'text',
    def: '',
    maxLen: 10,
    opciones: [
      { valor: '', etiqueta: 'Apagada' },
      { valor: 'runs', etiqueta: 'Runs del dashboard' },
      { valor: 'terminal', etiqueta: 'Sesiones de terminal y editor' },
      { valor: 'ambas', etiqueta: 'Ambas' },
    ],
    etiqueta: 'Memoria: de qué sesiones',
    ayuda: 'Qué se guarda solo. Runs del dashboard: al terminar cada run se actualiza la memoria de su sesión. Sesiones de terminal y editor: cada 6 horas (y al arrancar) se leen las sesiones que cambiaron y pertenecen a un proyecto, antes de que el agente las borre (Claude Code lo hace a los 30 días). Con cualquiera de las dos, también se guarda antes de eliminar una sesión. El botón «Guardar memoria» de Sesiones funciona siempre.',
  },
  memoriaResumen: {
    tipo: 'bool',
    def: true,
    soloSi: { ajuste: 'memoriaFuentes', vacio: false, motivo: 'La memoria está apagada.' },
    etiqueta: 'Memoria: resumen destilado',
    ayuda: 'Además de la bitácora (lo que se pidió y respondió, sin costo), un modelo destila decisiones, reglas y pendientes. Usa el motor de «Mejora de prompts»: con el servidor local no sale nada de esta máquina ni cuesta cuota; con un agente, la conversación viaja a su proveedor y consume su cuota.',
  },
  memoriaVault: {
    tipo: 'bool',
    def: true,
    soloSi: { ajuste: 'obsidianVault', vacio: false, motivo: 'Configurá primero el vault en Integraciones → Notas.' },
    etiqueta: 'Memoria: también en el vault',
    ayuda: 'Cada memoria se escribe además como nota sesion-<id>.md en la subcarpeta sesiones/ de la carpeta de notas, con enlace al proyecto. Solo se reescribe su bloque: lo que agregues debajo se conserva. La base siempre la guarda.',
  },
  memoriaContexto: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Memoria: dársela a las sesiones nuevas',
    ayuda: 'Cuando una tarea arranca una sesión nueva, el agente recibe los resúmenes de las últimas sesiones del proyecto (hasta 8000 caracteres) en lugar de empezar de cero. No se agrega al continuar una sesión: ese historial ya lo tiene. Ojo: ese texto viaja al proveedor del agente.',
  },
  sugerenciasTarea: {
    tipo: 'bool',
    def: true,
    etiqueta: 'Tareas: pedir pasos siguientes al agente',
    ayuda: 'Viene marcado en cada tarea nueva (se puede quitar en la tarea). El agente termina su respuesta proponiendo los pasos siguientes en un bloque aparte, y desde la respuesta los podés crear en el backlog. Nada se crea solo. Va aparte del pedido y suma unas líneas al prompt.',
  },
  componentesLectura: {
    tipo: 'bool',
    def: true,
    etiqueta: 'Componentes: el agente puede leer los demás del proyecto',
    ayuda: 'Además de la carpeta donde trabaja, el agente recibe las de los otros componentes del proyecto para leer su código y documentación, sin que se las tengas que pasar. Con Claude se bloquea editarlas y leer archivos con pinta de secreto (.env, claves); con Codex, su sandbox no deja escribir fuera de la carpeta de trabajo. Ojo: en modo automático un comando de terminal igual podría escribir ahí, y lo que lea viaja al proveedor del agente.',
  },
  mapaProyecto: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Mapa del proyecto: marcado en cada tarea nueva',
    ayuda: 'Cada componente del proyecto se escanea (archivos, imports, rutas, tablas) y el agente recibe un índice corto más la ruta del mapa completo, que lee solo si la tarea lo necesita. Viene marcado en cada tarea nueva (se puede quitar en la tarea) y se genera solo al crear un componente o al lanzar la primera sesión. Se regenera cuando cambia el último commit del repo; también podés hacerlo a mano desde el proyecto, y verlo ahí. Ojo: los nombres de archivos, rutas y funciones de tu código viajan al proveedor del agente.',
  },
  mapaDescripciones: {
    tipo: 'bool',
    def: false,
    etiqueta: 'Mapa del proyecto: descripciones con un agente',
    ayuda: 'Además de la estructura, un modelo escribe una línea sobre qué hace cada archivo (lotes de 12, hasta 120 archivos por vez, empezando por los más importados). Solo describe lo nuevo o cambiado: una descripción se reutiliza mientras el contenido del archivo no cambie, aunque lo muevas o renombres. Usa el motor de «Mejora de prompts»: con el servidor local no sale nada de esta máquina; con un agente, fragmentos de tus archivos viajan a su proveedor y consumen su cuota.',
  },
  mapaVault: {
    tipo: 'bool',
    def: false,
    soloSi: { ajuste: 'obsidianVault', vacio: false, motivo: 'Configurá primero el vault en Integraciones → Notas.' },
    etiqueta: 'Mapa del proyecto: también en el vault',
    ayuda: 'Cada mapa se escribe además como nota mapa-<proyecto>-<componente>.md en la subcarpeta mapas/ de la carpeta de notas. Solo se reescribe su bloque: lo que agregues debajo se conserva. La base siempre lo guarda.',
  },
  webhookUrl: {
    tipo: 'text',
    def: '',
    maxLen: 500,
    formato: 'url',
    placeholder: 'apagado',
    etiqueta: 'Avisos: webhook',
    ayuda: 'URL que recibe un POST firmado (HMAC-SHA256, cabecera X-AISD-Firma; el secreto lo muestra `pnpm webhook`) cada vez que se crea una tarea, cambia de estado o un agente queda esperando un permiso: útil para un bot (p. ej. de Grok o Telegram) o para otra PC. Vacío = apagado. Si el destino no responde se reintenta 3 veces; los avisos perdidos se recuperan consultando la API o el MCP.',
  },
} as const satisfies Record<string, IntDef | BoolDef | TextDef>;

export type SettingKey = keyof typeof SETTING_DEFS;

export type Settings = {
  [K in SettingKey]: (typeof SETTING_DEFS)[K] extends BoolDef ? boolean : (typeof SETTING_DEFS)[K] extends TextDef ? string : number;
};

export const SETTING_KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

export function defaultSettings(): Settings {
  return Object.fromEntries(SETTING_KEYS.map((key) => [key, SETTING_DEFS[key].def])) as Settings;
}

/** Texto guardado → valor tipado. Tolerante: lo ausente o corrupto cae al valor por defecto (nunca rompe el arranque). */
export function parseStoredSettings(stored: Readonly<Record<string, string>>): Settings {
  const result = defaultSettings() as Record<string, number | boolean | string>;
  for (const key of SETTING_KEYS) {
    const raw = stored[key];
    if (raw === undefined) continue;
    const def = SETTING_DEFS[key];
    if (def.tipo === 'bool') {
      if (raw === 'true' || raw === 'false') result[key] = raw === 'true';
    } else if (def.tipo === 'text') {
      const opciones = 'opciones' in def ? def.opciones : undefined;
      if (raw.length <= def.maxLen && (opciones === undefined || opciones.some((o) => o.valor === raw))) result[key] = raw;
    } else {
      const value = Number(raw);
      if (Number.isInteger(value) && value >= def.min && value <= def.max) result[key] = value;
    }
  }
  return result as Settings;
}

export type SettingsPatchResult = { ok: true; value: Partial<Settings> } | { ok: false; errors: Partial<Record<SettingKey, string>> };

/** Valida un cambio parcial viniendo de la API (valores desconocidos o fuera de rango se rechazan, no se corrigen). */
export function validateSettingsPatch(patch: Readonly<Record<string, unknown>>): SettingsPatchResult {
  const value: Record<string, number | boolean | string> = {};
  const errors: Partial<Record<SettingKey, string>> = {};

  for (const [key, raw] of Object.entries(patch)) {
    if (!(key in SETTING_DEFS)) {
      // Una clave desconocida suele ser un typo: se rechaza en vez de guardarse en silencio.
      (errors as Record<string, string>)[key] = 'ajuste desconocido';
      continue;
    }
    const def = SETTING_DEFS[key as SettingKey];
    if (def.tipo === 'bool') {
      if (typeof raw === 'boolean') value[key] = raw;
      else (errors as Record<string, string>)[key] = 'debe ser verdadero o falso';
    } else if (def.tipo === 'text') {
      if (typeof raw !== 'string') (errors as Record<string, string>)[key] = 'debe ser un texto';
      else if (raw.length > def.maxLen) (errors as Record<string, string>)[key] = `admite hasta ${def.maxLen} caracteres`;
      else {
        const opciones = 'opciones' in def ? def.opciones : undefined;
        const problem =
          opciones !== undefined && !opciones.some((o) => o.valor === raw.trim())
            ? `debe ser uno de: ${opciones.map((o) => o.valor).join(', ')}`
            : formatError('formato' in def ? def.formato : undefined, raw.trim());
        if (problem === null) value[key] = raw.trim();
        else (errors as Record<string, string>)[key] = problem;
      }
    } else if (typeof raw !== 'number' || !Number.isInteger(raw)) {
      (errors as Record<string, string>)[key] = 'debe ser un número entero';
    } else if (raw < def.min || raw > def.max) {
      (errors as Record<string, string>)[key] = `debe estar entre ${def.min} y ${def.max}`;
    } else {
      value[key] = raw;
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: value as Partial<Settings> };
}

export const serializeSetting = (value: number | boolean | string): string => String(value);
