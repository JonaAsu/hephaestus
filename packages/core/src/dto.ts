import type { AgentState, Approval, Run, StepTipo, Task, TaskCommit } from './entities';
import type { AgentCapabilities, PermisoModo, PlanUsage, SessionInfo } from './ports/agent-adapter';
import type { RunEstado, StepEstado, TaskEstado } from './states';

/**
 * Formas que viajan por la API. Viven en core para que servidor y UI compartan EXACTAMENTE el mismo
 * tipo: si cambia una, el compilador marca las dos puntas.
 */

export interface BoardStepConfig {
  id: string;
  tipo: StepTipo;
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo: string | null;
  sessionRef: string | null;
  budgetUsd: number | null;
  fork: boolean;
  permisos: PermisoModo | null;
}

export interface BoardStep extends BoardStepConfig {
  orden: number;
  estado: StepEstado;
  /** Cambios pedidos en una revisión (null = paso normal del pipeline). Editar la tarea no los conserva. */
  instrucciones: string | null;
  /** En un paso de verificación: veces que ya devolvió el trabajo al agente en esta ejecución. */
  vueltas: number;
  /** El paso va a repetirse (o se está repitiendo) para corregir lo que marcó una verificación. */
  corrigiendo: boolean;
}

/** Tarjeta del tablero: la tarea más lo necesario para dibujarla, sin que la UI haga N consultas. */
export interface BoardCard {
  id: string;
  titulo: string;
  descripcion: string;
  /** Prompt generado desde la descripción por el modelo local; si existe, es lo que recibe el agente. */
  promptMejorado: string | null;
  estado: TaskEstado;
  orden: number;
  enqueuedAt: number | null;
  /** La tarea no arranca antes de esta hora (y en Lista se encola sola al llegar). */
  programadaAt: number | null;
  /** Relación de dependencia a la que pertenece, con su posición y el total del grupo. */
  relacion: { id: string; orden: number; total: number } | null;
  createdAt: number;
  updatedAt: number;
  componentIds: string[];
  /** Revisar los cambios antes de darla por hecha. */
  revisarCambios: boolean;
  usarMapa: boolean;
  pedirSugerencias: boolean;
  /** Corre en una copia de trabajo propia (git worktree), sin tocar la carpeta del proyecto hasta que se aplique. */
  aislar: boolean;
  /** Criterios de aceptación de la tarea ('' = sin criterios). */
  criterios: string;
  /** Cada cuántos días se repite (null = no es recurrente). */
  repetirCadaDias: number | null;
  /** El plan del que salió, con su fase y su clave (`F1-T2`); null = tarea suelta. */
  plan: { id: string; nombre: string; fase: string; clave: string; orden: number } | null;
  proyecto: { id: string; nombre: string };
  dominio: { id: string; nombre: string; color: string } | null;
  /** El paso actual: el primero que todavía no terminó bien (o el último si ya terminaron todos). */
  paso: BoardStepConfig | null;
  totalPasos: number;
  /** Todos los pasos del pipeline, en orden, con su configuración completa y su estado. */
  pasos: BoardStep[];
  ultimoRun: Pick<Run, 'id' | 'agentId' | 'sessionRef' | 'estado' | 'costoUsd' | 'facturacion' | 'startedAt' | 'endedAt' | 'error'> | null;
}

export interface EnqueueResult {
  id: string;
  ok: boolean;
  error?: string;
}

export interface SessionView extends SessionInfo {
  agentId: string;
  /** Archivada EN EL DASHBOARD (el agente no lo sabe): se oculta de la lista sin tocar sus archivos. */
  archivada: boolean;
  /** La sesión está abierta en otro proceso (p. ej. una terminal): el dashboard no le despacha tareas. */
  ocupada?: { detalle: string };
  /**
   * Tokens de contexto que arrastra la sesión, según el último run del dashboard que la usó (lo que cada turno
   * vuelve a leer: es lo que más encarece un run). Ausente = ningún run lo midió.
   */
  contextoTokens?: number;
  /** Cuándo se guardó su memoria por última vez (epoch-ms). Ausente = nunca. */
  memoriaAt?: number;
  /** Proyectos a los que esta sesión está vinculada (puede ser más de uno: las sesiones son de grupo). */
  vinculos: Array<{
    bindingId: string;
    projectId: string;
    proyecto: string;
    dominio: { nombre: string; color: string } | null;
  }>;
}

// --- Cola ---------------------------------------------------------------------------------------

export type WaitReason =
  | 'proyecto-ocupado' //  hay un run activo (o una tarea anterior en espera) en el mismo proyecto
  | 'sesion-ocupada' //    otro run del dashboard usa esa sesión
  | 'sesion-terminal' //   la sesión está abierta en una terminal
  | 'capacidad' //         se alcanzó el paralelismo máximo
  | 'pausada' //           la cola está pausada a mano
  | 'presupuesto-diario' // se agotó el tiempo de ejecución del día
  | 'presupuesto-proyecto' // el proyecto gastó su presupuesto mensual
  | 'relacion' //          espera a una tarea relacionada anterior (encolada o ejecutándose)
  | 'programada'; //       programada para más adelante: no arranca antes de su hora

export interface QueueEntry {
  taskId: string;
  titulo: string;
  proyecto: { id: string; nombre: string };
  agentId: string | null;
  /** Posición (1..n) en el FIFO global de la cola. */
  posicion: number;
  razon: WaitReason | 'sin-destino';
  detalle?: string;
}

export interface ActiveRunInfo {
  runId: string;
  taskId: string;
  titulo: string;
  proyecto: { id: string; nombre: string };
  agentId: string;
  sessionRef: string | null;
  startedAt: number;
}

export interface QueueStatus {
  pausada: boolean;
  motivoPausa: 'manual' | 'presupuesto-diario' | null;
  paralelismo: number;
  activos: ActiveRunInfo[];
  esperando: QueueEntry[];
  /** Minutos de ejecución consumidos hoy y tope diario (0 = sin tope). */
  usoDiarioMin: number;
  presupuestoDiarioMin: number;
}

/** Diferencias entre los modelos declarados en `agents.json` y los que el agente dice tener de verdad. */
export interface ModelDiscrepancy {
  /** Declarados pero no detectados: probablemente mal escritos o retirados. */
  declaradosNoDetectados: string[];
  /** Detectados pero no declarados: disponibles que todavía no se sugieren en la UI. */
  detectadosNoDeclarados: string[];
}

/** Un agente tal como lo ve la pantalla Agentes: configuración + capacidades + último chequeo. */
export interface AgentView {
  id: string;
  tipo: string;
  nombre: string;
  modelos: string[];
  esfuerzos: string[];
  rolDefault: string | null;
  /** Con qué arranca una tarea nueva con este agente (null = el primer modelo / el esfuerzo del agente / preguntar). */
  modeloDefault: string | null;
  esfuerzoDefault: string | null;
  permisosDefault: PermisoModo | null;
  /** Agente que retoma un paso de este si falla (null = ninguno). */
  respaldo: string | null;
  capacidades: AgentCapabilities;
  /** Ruta al binario si se configuró una; null = el del PATH / el empaquetado. */
  ejecutable: string | null;
  /** Autenticación de la conexión ACTIVA. */
  auth: { modo: string | null; envKey: string | null; envKeyPresente: boolean | null };
  /** Conexión activa y cuáles hay: los agentes con CLI y API configuradas ofrecen un interruptor. */
  conexion: { activa: 'cli' | 'api'; disponibles: Array<'cli' | 'api'>; apiEnvKey: string | null; apiEnvKeyPresente: boolean | null };
  /**
   * Clave de API que este agente usa (la de la API en los de CLI+API). `origen`: cargada desde la pantalla
   * (`guardada`, cifrada), definida en `.env` o el entorno (`entorno`), o ninguna. El valor NUNCA viaja.
   */
  clave: { envKey: string; presente: boolean; origen: 'guardada' | 'entorno' | null } | null;
  runner: { provider: string; baseURL: string | null } | null;
  estado: AgentState | null;
  discrepancias: ModelDiscrepancy | null;
}

/** Lo único que se puede editar desde la UI. El binario (`ejecutable`) queda fuera a propósito; la clave de API tiene su propio endpoint (nunca se devuelve). */
export interface AgentPatch {
  nombre?: string;
  /** Modelos de la conexión ACTIVA. */
  modelos?: string[];
  rolDefault?: string | null;
  /** null = sin valor por defecto. */
  modeloDefault?: string | null;
  esfuerzoDefault?: string | null;
  permisosDefault?: PermisoModo | null;
  /** Id de otro agente, o null para quitarlo. */
  respaldo?: string | null;
  /** A qué conexión apunta el agente (requiere que la API esté configurada). */
  conexion?: 'cli' | 'api';
}

/** Una solicitud de permiso con el contexto para que la persona decida (de qué tarea, proyecto y agente viene). */
export interface ApprovalView extends Approval {
  run: { id: string; agentId: string; taskId: string };
  tarea: { id: string; titulo: string } | null;
  proyecto: { id: string; nombre: string } | null;
}

/** Cambios que dejó un run en los repositorios git de los componentes (base para el handoff y para revisar). */
export interface RunChanges {
  repos: Array<{
    /** Raíz del repositorio git. */
    raiz: string;
    archivos: Array<{ estado: string; ruta: string }>;
    /** Líneas del diff completo. */
    lineas: number;
    /** Árboles git de antes y después del run (para deshacer); ausentes en los `changes.json` anteriores. */
    base?: string;
    despues?: string;
  }>;
  /** Cuándo se deshicieron estos cambios («Deshacer los cambios» de la tarea). */
  deshechoAt?: number;
  /** Ruta del diff completo en disco (null si no hubo cambios ni repositorio). */
  rutaDiff: string | null;
  /**
   * Directorios vigilados que no se pudieron medir: no están en un repositorio git o el que los contiene los ignora.
   * Ausente en los `changes.json` anteriores a este campo (no se sabe qué se midió).
   */
  sinRepo?: string[];
}

/** Un run de la tarea que cambió archivos, con su diff (lo que se revisa antes de dar la tarea por hecha). */
export interface ReviewRun {
  run: Pick<Run, 'id' | 'estado' | 'agentId' | 'modelo' | 'startedAt' | 'endedAt' | 'resumen'>;
  /** El paso que lo produjo; `instrucciones` = fue un pedido de cambios de una revisión anterior. */
  paso: { orden: number; rol: string; instrucciones: string | null };
  cambios: RunChanges;
  /** Primeras líneas del diff (redactado); null si el archivo ya no está. */
  diff: string | null;
  truncado: boolean;
}

export interface TaskReview {
  /** Runs de la ejecución actual de la tarea que cambiaron archivos, del más viejo al más nuevo. */
  runs: ReviewRun[];
}

/** Tareas que compiten: la misma tarea con agentes distintos, cada una en su copia de trabajo. */
export interface CompetitionGroup {
  id: string;
  tareas: Array<{ id: string; titulo: string; estado: TaskEstado; archivada: boolean; agentId: string | null; modelo: string | null }>;
}

/** Un archivo adjunto a una tarea. `ruta` es donde lo lee el agente. */
export interface TaskAttachment {
  nombre: string;
  bytes: number;
  ruta: string;
  createdAt: number;
}

/** Resultados de la búsqueda global, pocos por grupo (es para saltar a la pantalla de cada cosa). */
export interface SearchResults {
  q: string;
  tareas: SearchTaskHit[];
  archivadas: SearchTaskHit[];
  proyectos: Array<{ id: string; nombre: string; dominio: string | null; /** Componente que coincidió, si no fue el nombre del proyecto. */ componente: string | null }>;
  ejecuciones: Array<{ id: string; taskId: string; tarea: string | null; projectId: string; proyecto: string; agentId: string; estado: RunEstado; startedAt: number; extracto: string | null }>;
}

export interface SearchTaskHit {
  id: string;
  titulo: string;
  estado: TaskEstado;
  projectId: string;
  proyecto: string;
  /** Dónde coincidió, si no fue en el título. */
  extracto: string | null;
}

/** Una fila del informe de eficacia: un agente + modelo, o una plantilla. */
export interface EffectivenessRow {
  /** Id del agente, o la plantilla ('' = sin plantilla). */
  clave: string;
  /** Modelo, en las filas por agente; null en las de plantilla. */
  detalle: string | null;
  runs: number;
  ok: number;
  /** Fallo, cancelado o interrumpido. */
  fallidos: number;
  /** Pasos ya terminados que empezó esta fila. */
  pasos: number;
  /** De esos pasos, los que quedaron bien con una sola ejecución (sin fallo, corrección ni reintento). */
  aLaPrimera: number;
  duracionMediaMs: number | null;
  /** Promedio de los runs que informaron costo (API o equivalente de suscripción). */
  costoMedioUsd: number | null;
}

export interface EffectivenessReport {
  desde: number | null;
  hasta: number | null;
  porModelo: EffectivenessRow[];
  porPlantilla: EffectivenessRow[];
}

/** Presupuesto mensual de un proyecto y lo gastado en el mes en curso (API + equivalente de suscripción). */
export interface ProjectBudget {
  /** Tope en dólares; null = sin tope. */
  limiteUsd: number | null;
  gastadoUsd: number;
  /** Desde cuándo se cuenta (inicio del mes local), epoch-ms. */
  desde: number;
  agotado: boolean;
}

/** Lo que «Deshacer los cambios» devolvería a como estaba, por repositorio. */
export interface UndoPreview {
  disponible: boolean;
  /** Por qué no se puede, si no se puede. */
  motivo: string | null;
  repos: Array<{ raiz: string; archivos: string[] }>;
}

export interface UndoResult {
  repos: Array<{ raiz: string; archivos: number }>;
}

/** La copia de trabajo de una tarea aislada y lo que cambió en ella desde que se creó. */
export interface IsolatedState {
  /** La tarea pide correr aislada. */
  aislar: boolean;
  /** `activa`: la copia existe; `aplicada`: sus cambios ya están en la carpeta del proyecto; `sin-copia`: todavía no corrió o se descartó. */
  estado: 'sin-copia' | 'activa' | 'aplicada';
  repos: Array<{ raiz: string; ruta: string; archivos: Array<{ estado: string; ruta: string }> }>;
}

/** Lo que se commitearía de una tarea, por repositorio, con rama y mensaje ya armados desde los patrones. */
export interface CommitPreview {
  /** Ajuste `gitCommit`: '' = apagado. */
  modo: '' | 'manual' | 'al-aprobar';
  repos: Array<{
    raiz: string;
    rama: string;
    /** La rama ya existe en el repo. */
    ramaExiste: boolean;
    /** Ya hay commits de esta tarea en esa rama: el nuevo se suma encima. */
    ramaDeLaTarea: boolean;
    mensaje: string;
    /** «Nombre <email>» que firmará el commit; null = git no tiene identidad configurada en ese repo. */
    autor: string | null;
    archivos: Array<{ ruta: string; estado: string }>;
  }>;
  /** Commits ya hechos de esta tarea (el más viejo primero). */
  commits: TaskCommit[];
}

export interface CommitRequest {
  repos: Array<{ raiz: string; rama: string; mensaje: string; rutas: string[] }>;
  /** Además, aprobar la revisión (pasa la tarea a Hecha) si todo salió bien. */
  aprobar?: boolean;
}

export interface CommitResult {
  task: Task;
  /** `commit: null` = no había diferencias con la rama: no se creó nada. */
  commits: Array<{ raiz: string; rama: string; commit: string | null; archivos: string[] }>;
}

// --- Informes ------------------------------------------------------------------------------------

export interface UsageTotals {
  runs: number;
  ok: number;
  fallidos: number;
  /** Lo pagado por uso (runs con `facturacion` distinta de `suscripcion`). Solo suma los que lo informaron (`runsConCosto`). */
  costoUsd: number;
  runsConCosto: number;
  /** Equivalente en precio de API de los runs hechos con una suscripción: no es plata gastada (`runsConEquivalente`). */
  equivalenteUsd: number;
  runsConEquivalente: number;
  /** Entrada total, caché incluida; `tokensCache` es la parte leída de la caché. */
  tokensIn: number;
  tokensCache: number;
  tokensOut: number;
  /** Tiempo de ejecución de los runs terminados, en ms. */
  tiempoMs: number;
  denegaciones: number;
}

/** Consumo por dominio → proyecto → agente en un rango de fechas. */
export interface CostReport {
  rango: { desde: number | null; hasta: number | null };
  total: UsageTotals;
  dominios: Array<{
    domainId: string | null;
    nombre: string;
    color: string | null;
    total: UsageTotals;
    proyectos: Array<{
      projectId: string;
      nombre: string;
      total: UsageTotals;
      agentes: Array<{ agentId: string } & UsageTotals>;
    }>;
  }>;
  /** El mismo consumo agrupado solo por agente (todos los proyectos). */
  agentes: Array<{ agentId: string } & UsageTotals>;
}

/** Uso de un agente (GET /agents/:id/uso): límites de su plan, lo que consumió desde el tablero y los topes del tablero. */
export interface AgentUsage {
  agentId: string;
  /** Límites del plan de la suscripción; null = no hay (ver `planMotivo`). */
  plan: PlanUsage | null;
  /**
   * Por qué no hay límites: `api` (se paga por uso: no hay plan), `no-soportado` (el agente no tiene forma de
   * informarlos), `sin-datos` (todavía no los registró), `error` (la consulta falló, ver `planError`).
   */
  planMotivo: 'api' | 'no-soportado' | 'sin-datos' | 'error' | null;
  planError: string | null;
  /** Lo que corrió desde Hephaestus: hoy (desde la medianoche local) y los últimos 7 días. */
  hoy: UsageTotals;
  semana: UsageTotals;
  /** Topes del tablero, comunes a todos los agentes. `usoDiarioMin`: lo que ya corrió hoy, sumando todos. */
  topes: { presupuestoDiarioMin: number; usoDiarioMin: number };
}

/** Lista de precios de OpenAI con que se calcula el valor de los runs de Codex (GET/POST /precios/openai). */
export interface OpenAiPricesStatus {
  /** Cuándo se descargó; null = nunca (se usan los precios incluidos en esta versión). */
  actualizadoAt: number | null;
  /** De dónde salen: la URL descargada o `incluidos`. */
  fuente: string;
  modelos: number;
  /** Si la consulta automática diaria está encendida (ajuste `preciosOpenAI`). */
  automatica: boolean;
  /** Último intento fallido, si lo hubo después de la última descarga buena. */
  error: string | null;
}

// --- Catálogo (módulo Proyectos) -------------------------------------------------------------------

export interface CatalogComponent {
  id: string;
  nombre: string;
  tipo: 'api' | 'front' | 'otro';
  cwd: string;
  /** La carpeta existe ahora mismo en esta máquina (un volumen desmontado da false: es un aviso, no un error). */
  cwdExiste: boolean;
  /** URL local de la app en ejecución; null = sin configurar. */
  url: string | null;
  /** Comando de verificación (tests, lint, build…) que corren los pasos de verificación; null = sin configurar. */
  verificacion: string | null;
}

export interface CatalogProject {
  id: string;
  nombre: string;
  descripcion: string | null;
  /** Cuántas tareas tiene (se borrarían con el proyecto) y cuántas están en manos del worker (impiden borrarlo). */
  tareas: number;
  tareasActivas: number;
  vinculos: number;
  componentes: CatalogComponent[];
}

export interface CatalogDomain {
  id: string;
  nombre: string;
  color: string;
  orden: number;
  proyectos: CatalogProject[];
}

export interface CatalogView {
  /** El archivo que el módulo mantiene en sincronía con la base; null si el servidor corre sin archivo configurado. */
  archivo: { ruta: string; existe: boolean } | null;
  dominios: CatalogDomain[];
}

// --- Archivo de tareas -------------------------------------------------------------------------------

export interface ArchiveEntry {
  id: string;
  titulo: string;
  descripcion: string;
  proyecto: { id: string; nombre: string };
  dominio: { nombre: string; color: string } | null;
  archivadaAt: number;
  createdAt: number;
  /** Última ejecución de la tarea (para abrir su respuesta en la consola), si tuvo alguna. */
  ultimoRun: Pick<Run, 'id' | 'agentId' | 'sessionRef' | 'estado' | 'costoUsd' | 'facturacion' | 'startedAt' | 'endedAt' | 'error'> | null;
}

export interface ArchivePage {
  items: ArchiveEntry[];
  /** Total que matchea el filtro (no solo esta página). */
  total: number;
  /** Archivadas por proyecto con el texto y el dominio del filtro, sin contar el proyecto elegido (para separar y contar). */
  proyectos: Array<{ id: string; nombre: string; dominio: { id: string; nombre: string; color: string } | null; total: number }>;
}

/** Una ejecución en el historial de un proyecto: qué se pidió y qué respondió el agente, sin abrir la consola. */
export interface ProjectHistoryItem {
  run: Pick<Run, 'id' | 'agentId' | 'sessionRef' | 'modelo' | 'esfuerzo' | 'estado' | 'startedAt' | 'endedAt' | 'costoUsd' | 'facturacion' | 'tokensIn' | 'tokensOut' | 'error'> & {
    /** La retención ya borró sus eventos y su diff (la consola queda vacía; el prompt y la respuesta, no). */
    compactada: boolean;
  };
  /** El prompt que recibió el agente; en runs anteriores a 1.16 (que no lo guardaban), el pedido de la tarea. */
  prompt: string | null;
  /** true = es el prompt exacto enviado; false = se reconstruyó con el pedido de la tarea. */
  promptExacto: boolean;
  /** La respuesta final del agente (su último mensaje). */
  respuesta: string | null;
  /** `pedirSugerencias`: si la tarea los pide; apagado, los «pasos siguientes» que el agente haya escrito no se ofrecen. */
  tarea: { id: string; titulo: string; estado: TaskEstado; archivada: boolean; pedirSugerencias: boolean };
  /** El paso del pipeline que ejecutó este run (null en runs sin paso). */
  paso: { orden: number; total: number; rol: string } | null;
}

export interface ProjectHistoryPage {
  proyecto: { id: string; nombre: string; dominio: { nombre: string; color: string } | null };
  /** Total que matchea el filtro (no solo esta página). */
  total: number;
  items: ProjectHistoryItem[];
}

/** Última actividad de cada proyecto (para ordenar la lista por fecha). */
export interface ProjectActivity {
  projectId: string;
  ultimaAt: number;
  runs: number;
}

/** Una alerta de configuración del proyecto (lo que impide o complica despacharle tareas). */
export interface ProjectAlert {
  tipo: 'sinComponentes' | 'cwdInexistente' | 'sinDominio';
  detalle: string;
}

/** Resumen de un proyecto (GET /projects/:id/resumen): tareas, ejecuciones, consumo reciente y alertas. */
export interface ProjectOverview {
  projectId: string;
  /** Tareas NO archivadas por estado (todos los estados presentes, con 0 si no hay). */
  tareas: Record<TaskEstado, number>;
  archivadas: number;
  /** De todas las ejecuciones del proyecto. `fallidos` = fallo, cancelado o interrumpido (como en Informes). */
  runs: { total: number; ok: number; fallidos: number; corriendo: number };
  /**
   * Últimos 30 días. `costoUsd` (pagado por uso) y `equivalenteUsd` (suscripción, a precio de API): null = ningún run de
   * la ventana lo informó (no es lo mismo que 0).
   */
  ultimos30: { runs: number; costoUsd: number | null; equivalenteUsd: number | null; tokensIn: number; tokensCache: number; tokensOut: number };
  ultimoRun: { id: string; estado: RunEstado; startedAt: number; agentId: string; tareaTitulo: string } | null;
  alertas: ProjectAlert[];
}

/** Una sesión vinculada al proyecto (GET /projects/:id/sesiones): activas primero, después la más nueva. */
/** Estado del mapa del código de un componente (sin los textos, que pueden pesar cientos de KB). */
export interface ProjectMapState {
  componentId: string;
  map: { id: string; commit: string | null; archivos: number; descritos: number; generadaAt: number } | null;
  /** `HEAD` del repo ahora; si no coincide con el del mapa, el mapa está desactualizado. */
  commitActual: string | null;
  vigente: boolean;
}

/** Un mapa guardado, completo, para verlo (GET /projects/:id/mapa/:componentId). */
/** Una entrada de una carpeta de un componente (`GET /projects/:id/componentes/:cid/archivos`). */
export interface ComponentDirEntry {
  nombre: string;
  /** Relativa a la carpeta del componente. */
  ruta: string;
  tipo: 'carpeta' | 'archivo';
  /** Bytes; null en una carpeta. */
  tamano: number | null;
}

export interface ComponentDirListing {
  ruta: string;
  entradas: ComponentDirEntry[];
  /** La carpeta tiene más entradas de las que se devuelven. */
  truncado: boolean;
}

export interface ComponentFileView {
  ruta: string;
  tamano: number;
  modificadoAt: number;
  markdown: boolean;
  binario: boolean;
  /** El archivo es más grande que lo que se devuelve. */
  truncado: boolean;
  /** null si es binario. Pasó por el redactor de secretos. */
  contenido: string | null;
}

export interface ComponentDocList {
  rutas: string[];
  truncado: boolean;
}

export type GitChangeEstado = 'modificado' | 'nuevo' | 'eliminado' | 'renombrado' | 'conflicto';

/** Un archivo con cambios sin commitear de un componente. */
export interface ComponentGitChange {
  /** Relativa a la carpeta del componente. */
  ruta: string;
  rutaAnterior: string | null;
  estado: GitChangeEstado;
  /** Ya está en el índice (`git add`). */
  preparado: boolean;
}

export interface ComponentGitCommit {
  hash: string;
  corto: string;
  autor: string;
  fecha: number;
  mensaje: string;
}

export interface ComponentGitBranch {
  /** Las remotas con su prefijo (`origin/hotfix`). */
  nombre: string;
  /** La rama en la que está el árbol de trabajo. */
  actual: boolean;
  remota: boolean;
  /** Fecha de su último commit; null en una rama sin commits todavía. */
  fecha: number | null;
}

/** `GET /projects/:id/componentes/:cid/git`: el estado del repo, solo lectura. */
export interface ComponentGitStatus {
  /** false = la carpeta no está en un repo (o el que la contiene la ignora); lo demás viene vacío. */
  repo: boolean;
  /** null = sin rama (HEAD suelto). */
  rama: string | null;
  /** Commits por delante y por detrás de su rama remota; null = no sigue a ninguna. */
  adelante: number | null;
  atras: number | null;
  cambios: ComponentGitChange[];
  /** Cambios que no se listan porque parecen secretos. */
  ocultos: number;
  commits: ComponentGitCommit[];
  /** Las ramas locales (la actual primero) y las remotas que no tienen copia local. */
  ramas: ComponentGitBranch[];
  /** Ramas que no se listan por el tope. */
  ramasOmitidas: number;
}

export interface ComponentGitDiff {
  /** Diff unificado, redactado. */
  diff: string;
  truncado: boolean;
}

export interface ProjectMapView {
  componentId: string;
  nombre: string;
  commit: string | null;
  archivos: number;
  descritos: number;
  generadaAt: number;
  /** El resumen corto que viaja en el prompt. Markdown. */
  indice: string;
  /** El mapa completo, el que el agente lee del archivo. Markdown. */
  mapa: string;
  /** Dónde está ese archivo en esta máquina; null = no se escribe ninguno. */
  archivo: string | null;
}

export interface ProjectSessionLink {
  id: string;
  agentId: string;
  sessionRef: string;
  cwd: string;
  titulo: string | null;
  activo: boolean;
  updatedAt: number;
}

/** Consumo de un día o de un agente. `costoUsd`/`equivalenteUsd` null = ningún run lo informó (ver `UsageTotals`). */
export interface ProjectUsageTotals {
  runs: number;
  ok: number;
  costoUsd: number | null;
  equivalenteUsd: number | null;
  tokensIn: number;
  tokensCache: number;
  tokensOut: number;
}

/** Consumo de un proyecto en un rango (GET /projects/:id/consumo). */
export interface ProjectUsage {
  desde: number;
  hasta: number;
  /** Un día por fecha del rango (también los vacíos), del más viejo al más nuevo; `dia` = YYYY-MM-DD en hora local del servidor. */
  porDia: Array<{ dia: string } & ProjectUsageTotals>;
  /** De más runs a menos. `duracionMs` = tiempo de los runs terminados. */
  porAgente: Array<{ agentId: string; duracionMs: number } & ProjectUsageTotals>;
}

export const DB_ENTORNOS = ['produccion', 'testing', 'desarrollo', 'otro'] as const;
export type DbEntorno = (typeof DB_ENTORNOS)[number];

/** Una fila de la tabla de hosts: de qué entorno es un servidor de base y qué contenedor MCP lo atiende. */
export interface DbHost {
  id: string;
  host: string;
  entorno: DbEntorno;
  /** Contenedor MCP que atiende a este host; null = ningún proyecto recibe MCP por este host. */
  mcp: string | null;
  descripcion: string | null;
}

/** Una base que un proyecto suma para consultar, además de las de sus componentes. */
export interface ExtraBase {
  host: string;
  base: string;
}

/** Un host entero que un proyecto suma para consultar: todas sus bases en solo lectura. */
export interface WholeServer {
  host: string;
}

/** Lo que el agente de un proyecto puede hacer en un host, además de leer. */
export const DB_PERMISOS = ['funciones', 'escritura', 'sp', 'linked'] as const;
export type DbPermiso = (typeof DB_PERMISOS)[number];

/** Lo que un proyecto recibe de un host. */
export interface ProjectMcpHost {
  host: string;
  /** Las bases de sus componentes. */
  bases: string[];
  /** Las que sumó a mano: solo lectura. */
  consulta: string[];
  /** Todas las bases del host, en solo lectura salvo las de `bases`. */
  completo: boolean;
  /** Lo que tiene activado además de leer. En producción nunca incluye escritura directa. */
  permisos: DbPermiso[];
}

/** Un servidor MCP tal como lo recibe un proyecto. */
export interface ProjectMcpServer {
  nombre: string;
  contenedor: string;
  entorno: DbEntorno;
  hosts: ProjectMcpHost[];
}

/** Lo que dice el `.env` de un componente. Nunca incluye usuario ni clave. */
export interface DbEnvReading {
  host: string | null;
  base: string | null;
  appEnv: string | null;
  driver: string | null;
}

/** La conexión de un componente: la guardada (la que se usa) y lo que dice su `.env` ahora. */
export interface ComponentConnection {
  componentId: string;
  componente: string;
  cwd: string;
  projectId: string;
  proyecto: string;
  /** La que usan `.mcp.json` y las tareas. Solo cambia al sincronizar o a mano. */
  guardada: { host: string; base: string; appEnv: string | null; manual: boolean; actualizadaAt: number } | null;
  /** Lo que dice el `.env` en este momento; null = no tiene `.env` o no declara una base. */
  detectada: DbEnvReading | null;
  /** El `.env` dice otra cosa que lo guardado (lo normal si se lo cambia a mano para una prueba). */
  difiere: boolean;
  /** De la tabla de hosts o, si el host no está, una sugerencia por APP_ENV. */
  entorno: DbEntorno | null;
  entornoOrigen: 'tabla' | 'app_env' | null;
  /** Contenedor MCP según la tabla de hosts. */
  mcp: string | null;
  avisos: string[];
}

export interface ConnectionsView {
  hosts: DbHost[];
  conexiones: ComponentConnection[];
  /** Hosts que aparecen en algún `.env` o conexión y todavía no están en la tabla. */
  sinClasificar: Array<{ host: string; sugerido: DbEntorno | null; componentes: string[] }>;
  /** Bases de consulta de cada proyecto. `mcp` null = su host ya no tiene contenedor: no llega al agente. */
  adicionales: Array<ExtraBase & { projectId: string; mcp: string | null }>;
  /** Hosts enteros que cada proyecto suma para consultar. */
  servidoresCompletos: Array<WholeServer & { projectId: string; mcp: string | null }>;
}

export interface ConnectionsSyncResult {
  /** Los `.mcp.json` escritos porque cambiaron. */
  escritos: string[];
  avisos: string[];
}
