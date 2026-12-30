import type { PermisoModo } from './ports/agent-adapter';
import type { ApprovalEstado, RunEstado, StepEstado, TaskEstado } from './states';

/** Forma de las filas persistidas. Las fechas son epoch-ms (number). */

export interface Domain {
  id: string;
  nombre: string;
  color: string;
  orden: number;
}

export interface Project {
  id: string;
  domainId: string;
  nombre: string;
  descripcion: string | null;
  createdAt: number;
}

export type ComponentTipo = 'api' | 'front' | 'otro';

export interface ProjectComponent {
  id: string;
  projectId: string;
  nombre: string;
  tipo: ComponentTipo;
  cwd: string;
  /** URL local de la app en ejecución; null = sin configurar. */
  url: string | null;
  /**
   * Comando que comprueba que el componente funciona (tests, lint, build…): lo ejecutan los pasos de verificación de
   * un pipeline, en la carpeta del componente. null = sin configurar.
   */
  verificacion: string | null;
}

export interface SessionBinding {
  id: string;
  agentId: string;
  projectId: string;
  sessionRef: string;
  cwd: string;
  titulo: string | null;
  /** A lo sumo un binding activo por (agentId, projectId). */
  activo: boolean;
  updatedAt: number;
}

/**
 * Memoria de una sesión: lo que se rescata de ella para no perderlo cuando el agente borre su transcripción
 * (Claude Code las borra a los 30 días). Una por (agente, sesión); cada guardado la actualiza.
 */
export interface SessionMemory {
  id: string;
  agentId: string;
  sessionRef: string;
  /** Proyecto al que pertenece (vínculo o carpeta de un componente); null = no se pudo asociar. */
  projectId: string | null;
  titulo: string | null;
  cwd: string;
  /** Lo que pasó, sin modelo de por medio: los runs del dashboard y los pedidos de la conversación. Markdown. */
  bitacora: string;
  /** Decisiones, reglas y pendientes destilados por un modelo. null = resumen apagado o todavía sin hacer. */
  resumen: string | null;
  /** Mensajes de la transcripción ya leídos: el próximo guardado resume solo lo nuevo. */
  mensajesLeidos: number;
  /** Última actividad de la sesión cubierta por esta memoria (epoch-ms). */
  cubreHasta: number;
  actualizadaAt: number;
}

/**
 * Mapa de un componente del proyecto: lo que un escaneo del repo encontró (archivos, imports, rutas), para que el
 * agente no tenga que explorarlo con grep en cada run. Uno por componente; regenerarlo lo reemplaza.
 */
/** Qué hace un archivo según un agente, con la huella del contenido que describió (si cambia, se vuelve a describir). */
export interface FileDescription {
  /** Huella del contenido. */
  h: string;
  /** Descripción de una línea. */
  d: string;
}

export interface ProjectMap {
  id: string;
  projectId: string;
  componentId: string;
  /** `HEAD` del repo cuando se escaneó; null si todavía no tenía commits. Si cambió, el mapa está desactualizado. */
  commit: string | null;
  /** Archivos que entraron al mapa. */
  archivos: number;
  /** Resumen corto (el que viaja en el prompt). Markdown. */
  indice: string;
  /** El mapa completo (el que el agente lee del archivo si el índice no le alcanza). Markdown. */
  mapa: string;
  /** Descripciones de los archivos por ruta; vacío si no se pidieron. Se reutilizan mientras la huella no cambie. */
  descripciones: Record<string, FileDescription>;
  generadaAt: number;
}

export interface Task {
  id: string;
  projectId: string;
  titulo: string;
  descripcion: string;
  estado: TaskEstado;
  orden: number;
  /**
   * La descripción convertida en prompt por el modelo local ("Mejorar prompt"). Se genera SIEMPRE desde
   * `descripcion` (regenerar no degrada) y, si existe, es lo que recibe el agente en lugar de la descripción.
   */
  promptMejorado: string | null;
  /** Componentes (del proyecto) que la tarea toca; el primero define el directorio de una sesión nueva. */
  componentIds: string[];
  /** Se fija al entrar en `encolada`; define el FIFO y el repoblado de cola tras un reinicio. */
  enqueuedAt: number | null;
  /**
   * Relación de dependencia: las tareas con el mismo `relacionId` encoladas a la vez se ejecutan una
   * por una en el orden de `relacionOrden`. Una sola encolada corre sin esperar a las demás.
   */
  relacionId: string | null;
  relacionOrden: number | null;
  /** Programada: encolada no arranca antes de esta hora; en `lista`, el worker la encola solo al llegar. */
  programadaAt: number | null;
  /** Archivada: fuera del tablero (solo tareas hechas). Se consulta desde el módulo Archivo. */
  archivadaAt: number | null;
  /**
   * Revisar antes de dar por hecha: si algún run de la tarea cambió archivos, al terminar el último paso la tarea
   * queda en Revisión (con los diffs para aprobar o pedir cambios) en vez de pasar directo a Hecha.
   */
  revisarCambios: boolean;
  /** Las sesiones nuevas de la tarea reciben el mapa del código de sus componentes (índice + ruta del completo). */
  usarMapa: boolean;
  /** Al agente se le pide que termine proponiendo los pasos siguientes en un bloque aparte (`splitSuggestions`). */
  pedirSugerencias: boolean;
  /** Corre en una copia de trabajo propia (git worktree), sin tocar la carpeta del proyecto hasta que se aplique. */
  aislar: boolean;
  /**
   * Criterios de aceptación: qué tiene que cumplirse para dar la tarea por terminada. Los reciben todos los pasos de
   * agente (el que implementa sabe cuándo terminó; el que revisa, contra qué mirar). '' = sin criterios.
   */
  criterios: string;
  /**
   * Recurrente: al terminar de ejecutarse deja programada su próxima ocurrencia (una tarea nueva) para dentro de
   * estos días, contados desde su hora programada. null = no se repite.
   */
  repetirCadaDias: number | null;
  /** Ya dejó creada su próxima ocurrencia (una sola por tarea, aunque después se reabra o se reintente). */
  repetida: boolean;
  /** El plan que la creó al aprobarse (null = tarea suelta), con la clave de su fase, su clave y su lugar en el plan. */
  planId: string | null;
  planFase: string | null;
  planClave: string | null;
  planOrden: number | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Un commit que Hephaestus hizo con el trabajo de una tarea: en una rama propia, con solo los archivos que la tarea
 * cambió, sin checkout (el árbol de trabajo y el índice de la persona no se tocan). Uno por repositorio y por guardado.
 */
export interface TaskCommit {
  id: string;
  taskId: string;
  /** Raíz del repositorio. */
  raiz: string;
  rama: string;
  /** SHA del commit creado. */
  commit: string;
  /** Rutas (relativas a la raíz) que entraron en el commit. */
  archivos: string[];
  createdAt: number;
}

/**
 * Qué hace un paso: `agente` despacha a un agente de IA; `verificacion` ejecuta, sin modelo, el comando de
 * verificación de los componentes de la tarea (ver `core/verification.ts`); `revision` es un paso de agente cuyo
 * veredicto decide: si pide cambios, el trabajo vuelve al agente anterior (ver `core/verdict.ts`).
 */
export const STEP_TIPOS = ['agente', 'verificacion', 'revision'] as const;
export type StepTipo = (typeof STEP_TIPOS)[number];

export interface TaskStep {
  id: string;
  taskId: string;
  orden: number;
  tipo: StepTipo;
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo: string | null;
  sessionRef: string | null;
  budgetUsd: number | null;
  /**
   * Ejecutar en una COPIA de la sesión (fork): hereda el contexto pero escribe en una sesión nueva. Es la
   * salida segura cuando la sesión original está abierta en una terminal (despachar ahí intercalaría turnos).
   */
  fork: boolean;
  /** Modo de permisos del run (ver `PermisoModo`); null = manual (el comportamiento de siempre). */
  permisos: PermisoModo | null;
  /**
   * Cambios pedidos en una revisión: el paso no repite el pedido de la tarea sino que aplica este comentario sobre
   * lo ya hecho. null = un paso normal del pipeline.
   */
  instrucciones: string | null;
  /**
   * Corrección pendiente: lo que una verificación que falló (la salida del comando) o un revisor que pidió cambios le
   * devuelve a este paso para que lo arregle en su próxima ejecución. Se borra cuando el paso termina bien. null = sin
   * corrección pendiente.
   */
  correccion: string | null;
  /** En pasos de verificación y de revisión: cuántas veces ya devolvió el trabajo al agente en esta ejecución. */
  vueltas: number;
  estado: StepEstado;
}

/** Cómo se paga lo que consume un agente (ver `facturacionOf`). */
export type Facturacion = 'suscripcion' | 'api';

export interface Run {
  id: string;
  taskId: string;
  stepId: string | null;
  agentId: string;
  sessionRef: string | null;
  cwd: string;
  modelo: string;
  esfuerzo: string | null;
  estado: RunEstado;
  /** Clave de serialización resuelta UNA vez al encolar (nunca al despachar). */
  claveSerializacion: string;
  pid: number | null;
  /** Inicio del proceso, para distinguir un pid reutilizado por el SO. */
  procStartedAt: number | null;
  /** Aprobaciones denegadas o expiradas durante el run; si > 0 la tarea termina en Revisión. */
  denegaciones: number;
  gitBaseRef: string | null;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  /** Costo de ESTE run (no el acumulado de la sesión). null = el agente no lo informa. */
  costoUsd: number | null;
  /** Cómo se pagó: con `suscripcion`, `costoUsd` es el equivalente en precio de API. null = no se sabe o no se paga. */
  facturacion: Facturacion | null;
  /** Entrada total procesada, caché incluida. */
  tokensIn: number | null;
  tokensOut: number | null;
  /** Partes de `tokensIn` servidas desde / escritas en la caché del modelo. */
  tokensCacheLectura: number | null;
  tokensCacheEscritura: number | null;
  /** Tamaño del prompt de la última llamada: el contexto que arrastra la sesión al terminar el run. */
  contextoTokens: number | null;
  /** Respuesta final del agente (su último mensaje). */
  resumen: string | null;
  error: string | null;
  /** El prompt EXACTO que recibió el agente (plantilla, pedido, handoff y contexto), redactado. null = run anterior a 1.16. */
  prompt: string | null;
  /** Cuándo la retención borró sus eventos y su diff; el prompt y la respuesta final se conservan. null = completo. */
  compactadaAt: number | null;
}

export interface RunEventRow {
  id: string;
  runId: string;
  seq: number;
  ts: number;
  tipo: string;
  payload: unknown;
}

export interface Policy {
  id: string;
  /** null = aplica a cualquier agente. */
  agentId: string | null;
  /** null = aplica a cualquier proyecto. */
  projectId: string | null;
  autoApprove: string[];
}

/**
 * Una plantilla: el marco del prompt de un paso, elegida por su `rol` (nombre kebab-case único). Con variables
 * (`{{titulo}}`…) envuelve el pedido; sin variables es un prompt fijo y el pedido va debajo. Ver `core/templates.ts`.
 */
export interface RoleTemplate {
  id: string;
  rol: string;
  /** Nombre visible ('' en las creadas antes de que existiera: se muestra el `rol`). */
  titulo: string;
  /** Una línea de para qué sirve (la ven la UI y los clientes MCP). */
  descripcion: string;
  plantilla: string;
  updatedAt: number;
}

/** Solicitud de permiso de un agente para usar una herramienta que la política no auto-aprueba. */
export interface Approval {
  id: string;
  runId: string;
  tool: string;
  /** Lo que el agente quiere hacer (entrada de la herramienta), tal como se le muestra a la persona. */
  payload: unknown;
  estado: ApprovalEstado;
  solicitadoAt: number;
  /** Cuándo se deniega sola si nadie responde. */
  expiraAt: number;
  decididoAt: number | null;
  /** Por qué se denegó o venció. */
  motivo: string | null;
}

/** Último chequeo de un agente (lo que `probe()` encontró). Es un dato derivado: se puede volver a medir. */
export interface AgentState {
  agentId: string;
  saludable: boolean;
  version: string | null;
  /** Modelos que el agente/proveedor dice tener realmente; null = no se pudo descubrir. */
  modelosDetectados: string[] | null;
  /** epoch-ms del último probe; null = nunca se probó. */
  ultimoProbeAt: number | null;
  detalle: string | null;
}

export type AgentStateInput = Omit<AgentState, 'agentId' | 'ultimoProbeAt'>;
