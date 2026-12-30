/**
 * Contrato que implementa cada agente (Claude, Codex, Qwen Code, runner OpenCode…).
 * El core y el worker solo conocen esta interfaz; cada adaptador traduce flags, formatos de
 * salida y ubicación de sesiones de su CLI a estos tipos normalizados.
 */

/**
 * Modo de permisos de un run: cómo responde el agente cuando una herramienta necesita aprobación.
 *  - manual:     lo no pre-aprobado se pregunta (o se deniega si no hay aprobaciones interactivas).
 *  - automatico: todo permitido, sin preguntar (el equivalente a bypassPermissions).
 *  - planificar: el agente solo LEE y entrega un plan; no modifica nada.
 *  - edicion:    las ediciones de archivos se aprueban solas; el resto sigue la regla de `manual`.
 */
export const PERMISO_MODOS = ['manual', 'automatico', 'planificar', 'edicion'] as const;
export type PermisoModo = (typeof PERMISO_MODOS)[number];

export interface AgentCapabilities {
  /** ¿Se puede continuar una sesión existente en modo headless? */
  resume: 'confirmado' | 'no-verificado' | 'no';
  /** ¿Se puede ejecutar en una COPIA de la sesión (hereda el contexto, escribe en una sesión nueva)? */
  fork: boolean;
  modeloPorRun: boolean;
  /** Niveles de esfuerzo/razonamiento reales del agente; vacío = no soporta elegirlo por run. */
  esfuerzos: readonly string[];
  /** Aprobación interactiva de herramientas desde la UI (solo Claude vía canUseTool en v1). */
  aprobacionInteractiva: boolean;
  reporteCosto: boolean;
  /** El CLI corta por sí mismo al exceder un presupuesto (el worker igual lo impone). */
  presupuestoNativo: boolean;
  /** Modos de permisos que el agente implementa de verdad. Omitido/vacío = no se puede elegir (usa su comportamiento por defecto). */
  modosPermiso?: readonly PermisoModo[];
  /** ¿El agente ofrece una vía sancionada para renombrar sus sesiones? Omitido = no. */
  renombrarSesion?: boolean;
  /** ¿Y para eliminarlas? Omitido = no. (Archivar no está acá: es del dashboard y vale para todos.) */
  eliminarSesion?: boolean;
  /** ¿Se puede leer la conversación de una sesión (también las abiertas en una terminal)? Omitido = no. */
  leerSesion?: boolean;
  /** ¿Puede leer otras carpetas del proyecto además de su `cwd`? Omitido = no: el prompt no se las ofrece. */
  leerOtrasCarpetas?: boolean;
  /** ¿Acepta servidores MCP por run (`DispatchRequest.mcpServers`)? Omitido = no. */
  mcpPorRun?: boolean;
}

export interface ProbeResult {
  saludable: boolean;
  version?: string;
  /** Modelos realmente disponibles, si el agente permite descubrirlos. */
  modelosDetectados?: string[];
  detalle?: string;
}

export interface SessionInfo {
  sessionRef: string;
  cwd: string;
  titulo?: string;
  /** Rama de git en la que estaba la sesión, si el agente la registra. */
  rama?: string;
  /** epoch-ms de la última actividad. */
  ultimaActividad: number;
  bytes?: number;
}

/** Un mensaje de la conversación de una sesión, solo el texto (sin herramientas ni sus resultados). */
export interface TranscriptMessage {
  rol: 'persona' | 'agente';
  texto: string;
}

export interface PermissionAsk {
  id: string;
  tool: string;
  detalle: string;
  input?: unknown;
}

export type PermissionReply = { decision: 'permitir' } | { decision: 'denegar'; motivo?: string };

/** Un servidor MCP por stdio. */
export interface McpServerSpec {
  command: string;
  args: string[];
}

export interface DispatchRequest {
  cwd: string;
  prompt: string;
  /** Omitido = sesión nueva. */
  sessionRef?: string;
  /** Con `sessionRef`: continuar en una COPIA (sesión nueva con el contexto de la original) en vez de en la original. */
  fork?: boolean;
  modelo: string;
  esfuerzo?: string;
  budgetUsd?: number;
  /** Modo de permisos del run; omitido = 'manual'. Solo válido si el agente lo declara en `modosPermiso`. */
  permisos?: PermisoModo;
  /** Tope del proceso; omitido = sin tope. Los runs del tablero no lo llevan: una tarea puede durar horas y se cancela a mano. */
  timeoutMs?: number | undefined;
  /** Herramientas pre-aprobadas (política resuelta); cada adaptador la mapea a sus flags. */
  autoApprove: readonly string[];
  /** Otras carpetas donde puede trabajar la tarea (componentes afectados distintos del `cwd`). */
  directoriosAdicionales?: readonly string[];
  /** Carpetas de otros componentes del proyecto: el agente las puede leer pero no modificar. */
  directoriosLectura?: readonly string[];
  /** Servidores MCP de este run, por nombre (la conexión de base del proyecto). */
  mcpServers?: Readonly<Record<string, McpServerSpec>>;
  /**
   * Servidores MCP cuyas herramientas solo se usan con la aprobación de una persona, llamada por llamada, vengan de
   * donde vengan (también de la configuración de Claude Code). Ninguna política las pre-aprueba y, sin quien apruebe
   * (modo automático o sin aprobaciones interactivas), quedan bloqueadas.
   */
  mcpConAprobacion?: readonly string[];
  /** Entorno COMPLETO del proceso hijo, construido desde cero por el worker. */
  env: Readonly<Record<string, string>>;
  onPermissionRequest?: (ask: PermissionAsk) => Promise<PermissionReply>;
  /**
   * Consulta de un solo turno, solo texto (p. ej. mejorar un prompt): sin herramientas y sin dejar una sesión en el
   * almacén del agente, si el agente lo permite. Los que no, igual reciben `autoApprove` vacío y una carpeta vacía.
   */
  efimera?: boolean;
}

export type RunEvent =
  /** `credencial`: de dónde sale la autenticación del run, si el agente lo informa ('none' = login/suscripción). */
  | { tipo: 'inicio'; sessionRef: string; modelo: string; credencial?: string }
  | { tipo: 'texto'; texto: string; parcial: boolean }
  | { tipo: 'herramienta'; nombre: string; detalle: string }
  | { tipo: 'herramienta_fin'; nombre: string; ok: boolean; resumen?: string }
  | { tipo: 'permiso'; solicitud: PermissionAsk }
  /** Cómo terminó una solicitud de permiso. Lo escribe el dashboard (no los adaptadores) cuando la persona decide o vence. */
  | { tipo: 'permiso_resuelto'; id: string; decision: 'permitido' | 'denegado' | 'expirado'; motivo?: string }
  /**
   * Consumo DEL RUN (no de la sesión). `tokensIn` es toda la entrada procesada, caché incluida; `cacheLectura` y
   * `cacheEscritura` son partes de ella. `contexto` = tamaño del prompt de la última llamada (cuánto historial
   * arrastra la sesión). Si un adaptador emite varios, el último gana.
   */
  | { tipo: 'uso'; tokensIn?: number; tokensOut?: number; cacheLectura?: number; cacheEscritura?: number; contexto?: number; costoUsd?: number }
  | { tipo: 'fin'; ok: boolean; resumen?: string; error?: string; exitCode?: number };

export type RunEventTipo = RunEvent['tipo'];

export interface RunHandle {
  /** Resuelve con el id real de la sesión (nuevo o confirmado) en cuanto el agente lo informa. */
  readonly sessionRef: Promise<string>;
  readonly events: AsyncIterable<RunEvent>;
  /** SIGINT → gracia → SIGKILL, verificando la identidad del proceso antes de señalar. */
  cancel(motivo: string): Promise<void>;
}

export interface AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities;
  /** `env`: el de un run de este agente (con su clave, si tiene), para los chequeos que consultan al proveedor. */
  probe(env?: Readonly<Record<string, string>>): Promise<ProbeResult>;
  listSessions(cwd?: string): Promise<SessionInfo[]>;
  /**
   * Sesiones que están abiertas en OTRO proceso ahora mismo (p. ej. una terminal): clave = sessionRef,
   * valor = descripción legible. Se lee en una sola pasada y debe verificar que el proceso siga vivo
   * (un registro de un proceso muerto no cuenta). Los agentes sin forma de saberlo no lo implementan.
   */
  busySessions?(): Promise<ReadonlyMap<string, string>>;
  /** Renombra una sesión en el almacén del agente. Solo si `capabilities.renombrarSesion`. */
  renameSession?(sessionRef: string, titulo: string): Promise<void>;
  /** Elimina una sesión del almacén del agente (irreversible). Solo si `capabilities.eliminarSesion`. */
  deleteSession?(sessionRef: string): Promise<void>;
  /** La conversación de una sesión, en orden. Solo si `capabilities.leerSesion`. */
  readTranscript?(sessionRef: string): Promise<TranscriptMessage[]>;
  /**
   * Cuánto se usó de los límites del plan de la suscripción (ventana de 5 h, semana…), si el agente tiene forma de
   * saberlo sin gastar cuota. `env` es el de un run con la suscripción (sin clave de API). null = no aplica.
   */
  planUsage?(env: Readonly<Record<string, string>>): Promise<PlanUsage | null>;
  dispatch(request: DispatchRequest): RunHandle;
}

/** Una ventana de límite del plan. `porcentaje` 0-100; `reiniciaAt` en epoch-ms (null = no se sabe). */
export interface PlanLimit {
  /** `sesion`: la ventana corta (5 h); `semana`: la semanal; `semana-modelo`: la semanal de un modelo; `otro`: una que el proveedor agregó. */
  clave: 'sesion' | 'semana' | 'semana-modelo' | 'otro';
  /** Para `semana-modelo`, el modelo; para `otro`, el nombre que le da el proveedor. */
  detalle: string | null;
  porcentaje: number;
  reiniciaAt: number | null;
}

export interface PlanUsage {
  /** El plan (`max`, `pro`, `plus`…) si el proveedor lo informa. */
  plan: string | null;
  limites: PlanLimit[];
  /** Cuándo se midió: ahora (`consulta`) o en la última sesión del agente (`ultima-sesion`), que puede ser vieja. */
  medidoAt: number;
  origen: 'consulta' | 'ultima-sesion';
}
