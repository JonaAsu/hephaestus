/** Traducciones al inglés: settings. La clave es el texto en español del código. */
const en: Record<string, string> = {
  // ---- Pantalla y pestañas ----
  'Configuración': 'Settings',
  'Secciones de configuración': 'Settings sections',
  'con errores': 'with errors',
  'con cambios sin guardar': 'with unsaved changes',
  'Estado del servidor': 'Server status',
  'Esquema de base': 'Database schema',
  'Runs activos': 'Active runs',
  'No se pudo consultar el servidor.': 'Could not query the server.',
  'Consultando…': 'Checking…',
  'esta sección': 'this section',

  // ---- Formulario de ajustes ----
  'Cargando ajustes…': 'Loading settings…',
  'No se pudieron cargar los ajustes.': 'Could not load the settings.',
  'Ajustes de ejecución': 'Run settings',
  'Otros': 'Other',
  'Ajustes sin grupo asignado todavía.': 'Settings not assigned to a group yet.',
  'Guardar ajustes': 'Save settings',
  'Cambios sin guardar en: {pestañas}': 'Unsaved changes in: {pestañas}',
  'No se pudieron guardar los ajustes.': 'Could not save the settings.',
  'Ajustes guardados.': 'Settings saved.',
  'ninguno': 'none',
  'no aplica: no hay un agente elegido': 'not applicable: no agent selected',
  'elegí un agente arriba': 'choose an agent above',
  'el del agente': "the agent's default",
  'el primero del agente ({modelo})': "the agent's first ({modelo})",
  '{valor} (no disponible)': '{valor} (unavailable)',
  'Admite hasta {max} caracteres.': 'Up to {max} characters allowed.',
  'Ingresá un número entero.': 'Enter a whole number.',
  'Debe estar entre {min} y {max}.': 'Must be between {min} and {max}.',

  // ---- Unidades ----
  'min': 'min',
  's': 's',
  'días': 'days',
  'líneas': 'lines',

  // ---- Pestañas y subgrupos (settings-groups.ts) ----
  'Cola, tiempos y permisos': 'Queue, timing and permissions',
  'Cómo corre la cola de tareas: cuántos runs a la vez, cuánto pueden durar y qué pasa cuando un agente pide permiso.':
    'How the task queue runs: how many runs at once, how long they can last and what happens when an agent asks for permission.',
  'Cola': 'Queue',
  'Cuántas tareas se ejecutan en paralelo y si la cola acepta arrancar tareas nuevas. Pausarla no corta lo que ya está corriendo.':
    'How many tasks run in parallel and whether the queue accepts starting new tasks. Pausing it does not stop what is already running.',
  'Límites de tiempo': 'Time limits',
  'Tope para que una cola larga no consuma toda la ventana de uso de tu suscripción. Un run no tiene tiempo máximo: si se cuelga, se cancela desde Ejecuciones.':
    'Limit so a long queue does not use up your whole subscription window. A run has no maximum time: if it hangs, cancel it from Runs.',
  'Costos': 'Costs',
  'De dónde sale el valor en USD de cada run. Con una suscripción es el equivalente en precio de API: lo que habría costado, no lo que pagaste.':
    'Where each run’s USD value comes from. With a subscription it is the API-price equivalent: what it would have cost, not what you paid.',
  'Permisos durante la ejecución': 'Permissions during a run',
  'Qué pasa cuando un agente quiere usar una herramienta que ninguna política auto-aprueba: preguntarte, y cuánto esperar la respuesta.':
    'What happens when an agent wants to use a tool that no policy auto-allows: asking you, and how long to wait for the answer.',
  'Pipelines': 'Pipelines',
  'En una tarea de varios pasos, cuánto del trabajo del paso anterior recibe el siguiente y qué pasa cuando una verificación falla.':
    'In a multi-step task, how much of the previous step’s work the next one receives and what happens when a verification fails.',
  'Datos': 'Data',
  'Retención, archivado y memoria': 'Retention, archiving and memory',
  'Cuánto se guarda, cuándo se limpia solo y qué se rescata de cada sesión. La limpieza y el barrido de sesiones corren al arrancar y cada 6 horas.':
    'How much is kept, when it is cleaned up automatically and what is rescued from each session. Cleanup and the session sweep run at startup and every 6 hours.',
  'Memoria de sesiones': 'Session memory',
  'Lo que se pidió y decidió en cada sesión, guardado en la base (y en tus notas) para no perderlo cuando el agente borre la transcripción, sin tener que guardar las transcripciones enteras. Se ve y se guarda a mano desde Sesiones.':
    'What was asked and decided in each session, saved in the database (and in your notes) so it is not lost when the agent deletes the transcript, without keeping whole transcripts. You can view it and save it by hand from Sessions.',
  'Pasado este tiempo, de cada run se borra lo pesado (los eventos de la consola y el diff). El prompt, la respuesta final, el costo y el estado se conservan: el historial de cada proyecto no se pierde.':
    'After this time, the heavy part of each run is deleted (the console events and the diff). The prompt, the final answer, the cost and the status are kept: each project’s history is never lost.',
  'Tareas hechas': 'Done tasks',
  'Las tareas en Hecha se archivan solas: salen del tablero y quedan en el módulo Archivo.':
    'Tasks in Done are archived automatically: they leave the board and stay in the Archive module.',
  'Integraciones': 'Integrations',
  'Notas, avisos y mejora de prompts': 'Notes, notifications and prompt improvement',
  'Conexiones con otras herramientas. Todas arrancan apagadas: se encienden completando su campo principal. Guía completa en docs/INTEGRACIONES.md.':
    'Connections with other tools. All of them start off: you turn them on by filling in their main field. Full guide in docs/INTEGRACIONES.md.',
  'Notas (Obsidian, Logseq…)': 'Notes (Obsidian, Logseq…)',
  'Tus notas como cerebro central: cada tarea se refleja en una nota con frontmatter y enlace al proyecto, más un índice moc-tablero.md. Funciona con Obsidian, Logseq o cualquier carpeta de Markdown con enlaces [[…]] (Foam, Zettlr, Dendron). El tablero solo reescribe su bloque de cada nota y nunca borra.':
    'Your notes as the central brain: each task is mirrored in a note with frontmatter and a link to the project, plus a moc-tablero.md index. Works with Obsidian, Logseq or any Markdown folder with [[…]] links (Foam, Zettlr, Dendron). The board only rewrites its own block in each note and never deletes anything.',
  'Avisos (webhook)': 'Notifications (webhook)',
  'Un POST firmado cada vez que una tarea se crea o cambia de estado, para un bot (Grok, Telegram) u otra PC. Para que además consulten o encolen tareas, usá el MCP en /mcp.':
    'A signed POST every time a task is created or changes status, for a bot (Grok, Telegram) or another PC. For them to also query or enqueue tasks, use the MCP at /mcp.',
  'Mejora de prompts': 'Prompt improvement',
  'El botón «Mejorar prompt» de las tareas convierte la descripción en un prompt claro. Puede hacerlo un modelo local (LM Studio, Ollama, llama.cpp: la descripción nunca sale de esta máquina) o uno de tus agentes con su suscripción y el modelo que elijas.':
    'The “Improve prompt” button on tasks turns the description into a clear prompt. It can be done by a local model (LM Studio, Ollama, llama.cpp: the description never leaves this machine) or by one of your agents, using its subscription and the model you choose.',
  'Permisos': 'Permissions',
  'Políticas de auto-aprobación': 'Auto-allow policies',
  'Herramientas que un agente puede usar sin pedir permiso. Todo lo que no esté en una política se pregunta (o se deniega). Si varias aplican, gana la más específica: agente + proyecto, luego proyecto, luego agente, luego global.':
    'Tools an agent can use without asking for permission. Anything not covered by a policy is asked about (or denied). If several apply, the most specific wins: agent + project, then project, then agent, then global.',
  'Plantillas de rol': 'Role templates',
  'El prompt de cada paso': 'Each step’s prompt',
  'Marcos opcionales para el prompt de un paso: la plantilla del rol envuelve el pedido de la tarea. Si no usa {{descripcion}} o {{handoff}}, el pedido y lo del paso anterior se agregan igual al final. Con el rol «Sin plantilla» el agente recibe la descripción (o el prompt mejorado) tal cual.':
    'Optional frames for a step’s prompt: the role template wraps the task request. If it does not use {{descripcion}} or {{handoff}}, the request and the previous step’s output are still appended at the end. With the “No template” role the agent receives the description (or the improved prompt) as is.',
  'Prompts guardados': 'Saved prompts',
  'Arquitectura, seguridad, análisis…': 'Architecture, security, analysis…',
  'Prompts fijos que guardás para reusar: al crear una tarea se insertan en la descripción con un clic, y los clientes MCP (un bot, otra PC) los usan por su nombre. A diferencia de las plantillas de rol, no tienen variables: el texto va tal cual.':
    'Fixed prompts you save for reuse: when creating a task they are inserted into the description with one click, and MCP clients (a bot, another PC) use them by name. Unlike role templates, they have no variables: the text goes as is.',
  'Versión y estado': 'Version and status',
  'Datos del servidor que corre el tablero.': 'Details of the server running the board.',

  // ---- Políticas ----
  'Políticas de permisos': 'Permission policies',
  '+ Nueva política': '+ New policy',
  'No se pudieron cargar las políticas.': 'Could not load the policies.',
  'No hay ninguna política: los agentes no podrán editar archivos ni ejecutar comandos. Una base razonable para empezar es una política global con {read}, {edit} y {write}.':
    'There are no policies: agents will not be able to edit files or run commands. A reasonable starting point is a global policy with {read}, {edit} and {write}.',
  'Políticas vigentes': 'Active policies',
  'Vigentes': 'Active',
  'Ordenadas de la más específica a la más general. Editar no cambia el alcance (agente y proyecto identifican la política): para otro alcance, creá una nueva.':
    'Sorted from most specific to most general. Editing does not change the scope (agent and project identify the policy): for a different scope, create a new one.',
  'no auto-aprueba nada': 'auto-allows nothing',
  'Editar política: {alcance}': 'Edit policy: {alcance}',
  'Eliminar política: {alcance}': 'Delete policy: {alcance}',
  'Editar política': 'Edit policy',
  'Nueva política': 'New policy',
  'Guardar cambios': 'Save changes',
  'Guardar política': 'Save policy',
  'Elegí a quién aplica («Cualquiera» = todos) y qué herramientas se aprueban solas. Se aceptan patrones como {patron}. Una base razonable: {read}, {edit} y {write}; evitá {bash} global.':
    'Choose who it applies to (“Any” = everyone) and which tools are allowed automatically. Patterns such as {patron} are accepted. A reasonable baseline: {read}, {edit} and {write}; avoid a global {bash}.',
  'Herramientas auto-aprobadas (una por línea o separadas por coma)': 'Auto-allowed tools (one per line or comma-separated)',
  '{agente} en {proyecto}': '{agente} in {proyecto}',
  'Agente {nombre}': 'Agent {nombre}',
  'Proyecto {nombre}': 'Project {nombre}',
  'Global': 'Global',

  // ---- Plantillas de rol ----
  'título de la tarea': 'task title',
  'descripción de la tarea': 'task description',
  'rutas de los componentes afectados': 'paths of the affected components',
  'resultado del paso anterior (resumen, archivos y diff)': 'result of the previous step (summary, files and diff)',
  'El prompt que recibe el agente en cada paso se arma con la plantilla de su rol. Variables:':
    'The prompt the agent receives at each step is built from its role’s template. Variables:',
  'Si una plantilla no usa {descripcion} o {handoff}, el pedido de la tarea y lo del paso anterior se agregan igual al final: nada se pierde. Las plantillas son opcionales: con el rol «Sin plantilla» el agente recibe la descripción (o el prompt mejorado) tal cual.':
    'If a template does not use {descripcion} or {handoff}, the task request and the previous step’s output are still appended at the end: nothing is lost. Templates are optional: with the “No template” role the agent receives the description (or the improved prompt) as is.',
  '+ Nuevo rol': '+ New role',
  'No se pudieron cargar las plantillas.': 'Could not load the templates.',
  'no usa {variable}': 'does not use {variable}',
  'Restaurar la plantilla inicial de {rol}': 'Restore the initial template of {rol}',
  'Restaurar inicial': 'Restore initial',
  'Guardar la plantilla de {rol}': 'Save the template of {rol}',
  'Plantilla de {rol}': 'Template of {rol}',
  'Solo minúsculas, números y guiones; empieza con letra.': 'Lowercase letters, numbers and hyphens only; must start with a letter.',
  'Ese rol ya existe: editalo en la lista.': 'That role already exists: edit it in the list.',
  'Nuevo rol': 'New role',
  'Crear rol': 'Create role',
  'Un rol propio (por ejemplo «seguridad» o «documentar») aparece en el selector de rol de cada paso. El nombre es un slug: minúsculas, números y guiones.':
    'A custom role (for example “security” or “document”) appears in each step’s role selector. The name is a slug: lowercase letters, numbers and hyphens.',
  'Nombre (slug)': 'Name (slug)',
  'Plantilla': 'Template',
  'seguridad': 'security',
  'Auditá la seguridad de: {{titulo}}\n\n{{handoff}}': 'Audit the security of: {{titulo}}\n\n{{handoff}}',

  // ---- Prompts guardados ----
  'Prompts fijos para reusar. Al crear una tarea, «Usar prompt guardado» inserta el texto en la descripción (y debajo escribís lo propio de la tarea). Por el MCP del tablero aparecen como prompts «/nombre» y {crear} acepta {param}. Sin variables: el texto va tal cual.':
    'Fixed prompts for reuse. When creating a task, “Use saved prompt” inserts the text into the description (and below it you write what is specific to the task). Through the board’s MCP they appear as “/name” prompts, and {crear} accepts {param}. No variables: the text goes as is.',
  '+ Nuevo prompt': '+ New prompt',
  'No se pudieron cargar los prompts guardados.': 'Could not load the saved prompts.',
  'Todavía no guardaste ningún prompt.': 'You have not saved any prompts yet.',
  'Para qué sirve': 'What it is for',
  'Para qué sirve (opcional)': 'What it is for (optional)',
  'Contenido del prompt {nombre}': 'Content of prompt {nombre}',
  'Confirmar: eliminar el prompt {nombre}': 'Confirm: delete prompt {nombre}',
  'Sí, eliminar': 'Yes, delete',
  'Eliminar el prompt {nombre}': 'Delete prompt {nombre}',
  'Guardar el prompt {nombre}': 'Save prompt {nombre}',
  'Solo minúsculas, números y guiones (p. ej. revision-seguridad).': 'Lowercase letters, numbers and hyphens only (e.g. security-review).',
  'Ya hay un prompt con ese nombre: editalo en la lista.': 'A prompt with that name already exists: edit it in the list.',
  'Nuevo prompt': 'New prompt',
  'Crear prompt': 'Create prompt',
  'El nombre es cómo se lo llama desde el MCP («/nombre»); se sugiere a partir del título y lo podés cambiar. Una vez creado, el nombre queda fijo.':
    'The name is how it is called from the MCP (“/name”); it is suggested from the title and you can change it. Once created, the name is fixed.',
  'Revisión de rendimiento': 'Performance review',
  'rendimiento': 'performance',
  'Contenido': 'Content',
  'Medí y mejorá el rendimiento de…': 'Measure and improve the performance of…',

  // ---- Ajustes (packages/core/src/settings.ts) ----
  'Runs en paralelo': 'Parallel runs',
  'Máximo de runs simultáneos entre proyectos distintos. Un mismo proyecto nunca corre dos a la vez. Los límites de tu suscripción son compartidos: conviene un valor bajo.':
    'Maximum number of simultaneous runs across different projects. A single project never runs two at once. Your subscription limits are shared, so a low value is advisable.',
  'Consultar los precios de OpenAI': 'Fetch OpenAI prices',
  'Codex informa tokens, no dólares: su valor se calcula con la lista pública de precios que mantiene LiteLLM en GitHub, que se descarga una vez por día. Solo se descarga: no se envía nada tuyo. Apagado, se usan los últimos precios descargados (o los que trae esta versión).':
    'Codex reports tokens, not dollars: its value is calculated with the public price list LiteLLM maintains on GitHub, downloaded once a day. It is only downloaded: nothing of yours is sent. When off, the last downloaded prices are used (or the ones bundled with this version).',
  'Presupuesto diario de tiempo de ejecución': 'Daily run-time budget',
  'Minutos de ejecución por día, sumando todos los runs. Al agotarse la cola se pausa hasta mañana. 0 = sin límite. Es lo que realmente consume la ventana de uso de tu suscripción.':
    'Run minutes per day, summing all runs. When it is used up the queue pauses until tomorrow. 0 = no limit. This is what actually consumes your subscription’s usage window.',
  'Retención de ejecuciones': 'Run retention',
  'De los runs terminados más viejos que esto se borran los eventos de la consola y el diff. El run, con su prompt y su respuesta final, se conserva en el historial del proyecto; las tareas tampoco se tocan.':
    'Console events and diffs are deleted from finished runs older than this. The run itself, with its prompt and final answer, stays in the project history; tasks are not touched either.',
  'Archivar tareas hechas': 'Archive done tasks',
  'Las tareas en Hecha sin tocar hace más de esto se archivan solas: salen del tablero y quedan en el módulo Archivo (se pueden desarchivar). 0 = solo archivado manual.':
    'Tasks in Done untouched for longer than this are archived automatically: they leave the board and stay in the Archive module (they can be unarchived). 0 = manual archiving only.',
  'Expiración de aprobaciones': 'Approval expiry',
  'Cuánto espera un agente la respuesta a una solicitud de permiso antes de que se deniegue.':
    'How long an agent waits for the answer to a permission request before it is denied.',
  'Diff que se pasa al paso siguiente': 'Diff passed to the next step',
  'Correcciones automáticas tras una verificación fallida': 'Automatic fixes after a failed verification',
  'Cuando un paso de verificación falla, cuántas veces se le devuelve la salida al agente para que lo corrija antes de dejar la tarea en Revisión. 0 = nunca: una verificación fallida va directo a Revisión.':
    'When a verification step fails, how many times the output is handed back to the agent to fix it before the task is left in Review. 0 = never: a failed verification goes straight to Review.',
  'vueltas': 'rounds',
  'Darles a los agentes las lecciones del proyecto': 'Give agents the project lessons',
  "Tareas aisladas: qué enlazar en la copia": "Isolated tasks: what to link into the copy",
  "Una tarea aislada corre en una copia del repositorio (git worktree), que solo trae lo versionado. Los nombres de esta lista (separados por coma) que existan en la carpeta del componente y git ignore se enlazan en la copia, para que los tests y el build funcionen sin reinstalar. Ojo: son enlaces, lo que el agente escriba ahí cambia el original. Vacío = no enlazar nada.": "An isolated task runs in a copy of the repository (git worktree), which only brings versioned files. The names in this list (comma separated) that exist in the component folder and git ignores are linked into the copy, so tests and builds work without reinstalling. Note: they are links, so whatever the agent writes there changes the original. Empty = link nothing.",
  'Cada paso de agente recibe las lecciones guardadas del proyecto (Proyectos → Sesiones y políticas): las correcciones que pediste antes, para que no se repitan. Apagado, se conservan pero no viajan.':
    'Every agent step receives the saved lessons of the project (Projects → Sessions and policies): the corrections you asked for before, so they are not repeated. When off, they are kept but not sent.',
  'Correcciones automáticas cuando un revisor pide cambios': 'Automatic fixes when a reviewer requests changes',
  'En un paso de revisión con veredicto, cuántas veces se le devuelve el trabajo al agente anterior cuando el revisor pide cambios, antes de dejar la tarea en Revisión para que decidas vos. 0 = nunca: un «cambios» va directo a Revisión.':
    'In a review step with a verdict, how many times the work is handed back to the previous agent when the reviewer requests changes, before the task is left in Review for you to decide. 0 = never: a “changes” verdict goes straight to Review.',
  'Tiempo máximo de un comando de verificación': 'Maximum time for a verification command',
  'Un comando de verificación (tests, lint, build) que tarda más que esto se corta y la tarea queda en Revisión.':
    'A verification command (tests, lint, build) that takes longer than this is stopped and the task is left in Review.',
  'En un pipeline, cuántas líneas del diff del paso anterior se incluyen en el prompt del siguiente. El diff completo se guarda en un archivo y su ruta se le indica al agente.':
    'In a pipeline, how many lines of the previous step’s diff are included in the next step’s prompt. The full diff is saved to a file and its path is given to the agent.',
  'Preguntar antes de usar herramientas no aprobadas': 'Ask before using tools that are not allowed',
  'Si un agente (por ahora solo Claude) quiere usar una herramienta que ninguna política auto-aprueba, se te pide permiso. Si nadie responde a tiempo se deniega y el run continúa. Apagado, lo no aprobado se deniega al instante (útil para colas sin supervisión).':
    'If an agent (for now only Claude) wants to use a tool that no policy auto-allows, you are asked for permission. If nobody answers in time it is denied and the run continues. When off, anything not allowed is denied instantly (useful for unattended queues).',
  'Cola pausada': 'Queue paused',
  'Los runs en curso terminan, pero no arranca ninguno nuevo.': 'Runs in progress finish, but no new ones start.',
  'Servidor local (LM Studio, Ollama…)': 'Local server (LM Studio, Ollama…)',
  'Mejora de prompts: con qué': 'Prompt improvement: engine',
  'Quién convierte la descripción en un prompt: el servidor local (LM Studio, Ollama: la descripción no sale de esta máquina) o uno de tus agentes, con su propia suscripción o clave (Claude, Codex…). Con un agente, la descripción viaja a su proveedor como cualquier tarea; corre en una carpeta temporal vacía, sin herramientas ni acceso a tus proyectos, y no queda como sesión.':
    'What turns the description into a prompt: the local server (LM Studio, Ollama: the description does not leave this machine) or one of your agents, using its own subscription or key (Claude, Codex…). With an agent, the description travels to its provider like any task; it runs in an empty temporary folder, with no tools or access to your projects, and is not kept as a session.',
  'Mejora de prompts: modelo del agente': 'Prompt improvement: agent model',
  'Modelo del agente elegido para mejorar prompts. Vacío = el primero que declara el agente. Uno chico y rápido (p. ej. Haiku o Sonnet en Claude) alcanza y gasta menos de tu cuota.':
    'Model of the agent chosen to improve prompts. Empty = the first one the agent declares. A small, fast one (e.g. Haiku or Sonnet on Claude) is enough and uses less of your quota.',
  'No se usa: la mejora la hace el agente elegido arriba.': 'Not used: the improvement is done by the agent chosen above.',
  'Mejora de prompts: servidor local': 'Prompt improvement: local server',
  'Servidor OpenAI-compatible que convierte la descripción de una tarea en un prompt. LM Studio: http://127.0.0.1:1234 · Ollama: http://127.0.0.1:11434. Solo se aceptan direcciones locales: la descripción nunca sale de esta máquina.':
    'OpenAI-compatible server that turns a task’s description into a prompt. LM Studio: http://127.0.0.1:1234 · Ollama: http://127.0.0.1:11434. Only local addresses are accepted: the description never leaves this machine.',
  'el que esté cargado': 'whichever is loaded',
  'Mejora de prompts: modelo local': 'Prompt improvement: local model',
  'Modelo del servidor local (p. ej. qwen2.5:3b en Ollama). Vacío = el que el servidor tenga cargado (LM Studio lo permite; Ollama exige nombrarlo). Alcanza con un modelo chico (3B–8B).':
    'Model of the local server (e.g. qwen2.5:3b on Ollama). Empty = whichever the server has loaded (LM Studio allows it; Ollama requires naming it). A small model (3B–8B) is enough.',
  'Obsidian': 'Obsidian',
  'Logseq': 'Logseq',
  'Carpeta Markdown (Foam, Zettlr, VS Code, Dendron…)': 'Markdown folder (Foam, Zettlr, VS Code, Dendron…)',
  'Notas: aplicación': 'Notes: app',
  'Con qué abrís las notas. Obsidian: el vault debe tener .obsidian y el contexto se busca en proyectos/. Logseq: el grafo debe tener la carpeta logseq/ y las notas van dentro de pages/. Carpeta Markdown: cualquier carpeta existente con notas .md y enlaces [[…]] (Foam, Zettlr, Dendron, VS Code); no exige marca, así que revisá bien la ruta. En todas: frontmatter YAML, enlaces [[nota]] y etiquetas #tag.':
    'What you open the notes with. Obsidian: the vault must have .obsidian and context is looked up in proyectos/. Logseq: the graph must have the logseq/ folder and notes go inside pages/. Markdown folder: any existing folder with .md notes and [[…]] links (Foam, Zettlr, Dendron, VS Code); it requires no marker, so double-check the path. In all cases: YAML frontmatter, [[note]] links and #tag tags.',
  'apagado': 'off',
  'Notas: vault o carpeta raíz': 'Notes: vault or root folder',
  'Ruta absoluta de tu vault (Obsidian), grafo (Logseq) o carpeta de notas. Cada tarea se refleja en una nota con frontmatter y enlace a [[proyecto-…]], y un índice moc-tablero.md. El tablero solo reescribe su bloque de cada nota: lo que escribas fuera se conserva. Nunca borra notas. Vacío = apagado.':
    'Absolute path to your vault (Obsidian), graph (Logseq) or notes folder. Each task is mirrored in a note with frontmatter and a link to [[proyecto-…]], plus a moc-tablero.md index. The board only rewrites its own block in each note: anything you write outside it is kept. It never deletes notes. Empty = off.',
  'Notas: carpeta': 'Notes: folder',
  'Carpeta dentro del vault donde van las notas de tareas (se crea si no existe). En Logseq es relativa a pages/.':
    'Folder inside the vault where task notes go (created if it does not exist). In Logseq it is relative to pages/.',
  'Notas: contexto del proyecto': 'Notes: project context',
  'Al ejecutar, el agente recibe también la nota proyecto-<nombre>.md (hasta 8000 caracteres): en Obsidian bajo proyectos/, en Logseq bajo pages/, en una carpeta Markdown bajo proyectos/ o en la raíz. Ojo: esa nota viaja al proveedor del agente.':
    'When running, the agent also receives the note proyecto-<nombre>.md (up to 8000 characters): in Obsidian under proyectos/, in Logseq under pages/, in a Markdown folder under proyectos/ or at the root. Note: that note is sent to the agent’s provider.',
  'Memoria: de qué sesiones': 'Memory: which sessions',
  'Apagada': 'Off',
  'Runs del dashboard': 'Dashboard runs',
  'Sesiones de terminal y editor': 'Terminal and editor sessions',
  'Ambas': 'Both',
  'Qué se guarda solo. Runs del dashboard: al terminar cada run se actualiza la memoria de su sesión. Sesiones de terminal y editor: cada 6 horas (y al arrancar) se leen las sesiones que cambiaron y pertenecen a un proyecto, antes de que el agente las borre (Claude Code lo hace a los 30 días). Con cualquiera de las dos, también se guarda antes de eliminar una sesión. El botón «Guardar memoria» de Sesiones funciona siempre.':
    'What is saved automatically. Dashboard runs: when each run finishes, its session’s memory is updated. Terminal and editor sessions: every 6 hours (and at startup) the sessions that changed and belong to a project are read, before the agent deletes them (Claude Code does it after 30 days). With either one, memory is also saved before deleting a session. The “Save memory” button in Sessions always works.',
  'Memoria: resumen destilado': 'Memory: distilled summary',
  'La memoria está apagada.': 'Memory is off.',
  'Además de la bitácora (lo que se pidió y respondió, sin costo), un modelo destila decisiones, reglas y pendientes. Usa el motor de «Mejora de prompts»: con el servidor local no sale nada de esta máquina ni cuesta cuota; con un agente, la conversación viaja a su proveedor y consume su cuota.':
    'Besides the log (what was asked and answered, at no cost), a model distills decisions, rules and pending items. It uses the “Prompt improvement” engine: with the local server nothing leaves this machine and no quota is used; with an agent, the conversation is sent to its provider and uses its quota.',
  'Memoria: también en el vault': 'Memory: also in the vault',
  'Configurá primero el vault en Integraciones → Notas.': 'Set up the vault first in Integrations → Notes.',
  'Cada memoria se escribe además como nota sesion-<id>.md en la subcarpeta sesiones/ de la carpeta de notas, con enlace al proyecto. Solo se reescribe su bloque: lo que agregues debajo se conserva. La base siempre la guarda.':
    'Each memory is also written as a note sesion-<id>.md in the sesiones/ subfolder of the notes folder, linked to the project. Only its block is rewritten: what you add below is kept. The database always stores it.',
  'Memoria: dársela a las sesiones nuevas': 'Memory: give it to new sessions',
  'Cuando una tarea arranca una sesión nueva, el agente recibe los resúmenes de las últimas sesiones del proyecto (hasta 8000 caracteres) en lugar de empezar de cero. No se agrega al continuar una sesión: ese historial ya lo tiene. Ojo: ese texto viaja al proveedor del agente.':
    'When a task starts a new session, the agent receives the summaries of the project’s latest sessions (up to 8000 characters) instead of starting from scratch. It is not added when continuing a session: it already has that history. Note: that text is sent to the agent’s provider.',
  'Mapa del proyecto': 'Project map',
  'Un escaneo de cada repo (archivos, imports, rutas, tablas) para que el agente no tenga que explorarlo desde cero en cada run.':
    'A scan of each repo (files, imports, routes, tables) so the agent does not have to explore it from scratch on every run.',
  'Componentes: el agente puede leer los demás del proyecto': 'Components: the agent can read the rest of the project',
  'Además de la carpeta donde trabaja, el agente recibe las de los otros componentes del proyecto para leer su código y documentación, sin que se las tengas que pasar. Con Claude se bloquea editarlas y leer archivos con pinta de secreto (.env, claves); con Codex, su sandbox no deja escribir fuera de la carpeta de trabajo. Ojo: en modo automático un comando de terminal igual podría escribir ahí, y lo que lea viaja al proveedor del agente.': "Besides the folder it works in, the agent gets the folders of the project's other components to read their code and documentation, without you having to pass them. With Claude, editing them and reading files that look like secrets (.env, keys) is blocked; with Codex, its sandbox does not allow writing outside the working folder. Note: in automatic mode a terminal command could still write there, and what it reads travels to the agent's provider.",
  'Tareas: pedir pasos siguientes al agente': 'Tasks: ask the agent for next steps',
  'Viene marcado en cada tarea nueva (se puede quitar en la tarea). El agente termina su respuesta proponiendo los pasos siguientes en un bloque aparte, y desde la respuesta los podés crear en el backlog. Nada se crea solo. Va aparte del pedido y suma unas líneas al prompt.': 'It comes checked on each new task (it can be removed on the task). The agent ends its answer proposing next steps in a separate block, and you can create them in the backlog from the answer. Nothing is created on its own. It goes apart from the request and adds a few lines to the prompt.',
  'Mapa del proyecto: marcado en cada tarea nueva': 'Project map: checked on each new task',
  'Cada componente del proyecto se escanea (archivos, imports, rutas, tablas) y el agente recibe un índice corto más la ruta del mapa completo, que lee solo si la tarea lo necesita. Viene marcado en cada tarea nueva (se puede quitar en la tarea) y se genera solo al crear un componente o al lanzar la primera sesión. Se regenera cuando cambia el último commit del repo; también podés hacerlo a mano desde el proyecto, y verlo ahí. Ojo: los nombres de archivos, rutas y funciones de tu código viajan al proveedor del agente.':
    'Each component of the project is scanned (files, imports, routes, tables) and the agent receives a short index plus the path of the full map, which it reads only if the task needs it. It comes checked on each new task (you can remove it on the task) and is generated on its own when a component is created or the first session launches. It is regenerated when the repo’s latest commit changes; you can also do it by hand from the project, and view it there. Note: the file names, routes and function names of your code are sent to the agent’s provider.',
  'Mapa del proyecto: descripciones con un agente': 'Project map: descriptions with an agent',
  'Además de la estructura, un modelo escribe una línea sobre qué hace cada archivo (lotes de 12, hasta 120 archivos por vez, empezando por los más importados). Solo describe lo nuevo o cambiado: una descripción se reutiliza mientras el contenido del archivo no cambie, aunque lo muevas o renombres. Usa el motor de «Mejora de prompts»: con el servidor local no sale nada de esta máquina; con un agente, fragmentos de tus archivos viajan a su proveedor y consumen su cuota.':
    'In addition to the structure, a model writes one line about what each file does (batches of 12, up to 120 files at a time, most-imported first). It only describes what is new or changed: a description is reused as long as the file’s content does not change, even if you move or rename it. It uses the “Prompt improvement” engine: with the local server nothing leaves this machine; with an agent, fragments of your files go to its provider and use its quota.',
  'Mapa del proyecto: también en el vault': 'Project map: also in the vault',
  'Cada mapa se escribe además como nota mapa-<proyecto>-<componente>.md en la subcarpeta mapas/ de la carpeta de notas. Solo se reescribe su bloque: lo que agregues debajo se conserva. La base siempre lo guarda.':
    'Each map is also written as a note mapa-<project>-<component>.md in the mapas/ subfolder of the notes folder. Only its block is rewritten: what you add below is kept. The database always stores it.',
  'Avisos: webhook': 'Notifications: webhook',
  'URL que recibe un POST firmado (HMAC-SHA256, cabecera X-AISD-Firma; el secreto lo muestra `pnpm webhook`) cada vez que se crea una tarea, cambia de estado o un agente queda esperando un permiso: útil para un bot (p. ej. de Grok o Telegram) o para otra PC. Vacío = apagado. Si el destino no responde se reintenta 3 veces; los avisos perdidos se recuperan consultando la API o el MCP.':
    'URL that receives a signed POST (HMAC-SHA256, X-AISD-Firma header; the secret is shown by `pnpm webhook`) every time a task is created, changes status or an agent is left waiting for a permission: useful for a bot (e.g. Grok or Telegram) or another PC. Empty = off. If the destination does not respond it is retried 3 times; missed notifications can be recovered by querying the API or the MCP.',
  'SQLite o PostgreSQL y traslado': 'SQLite or PostgreSQL and transfer',
  "«{nombre}» está reservado: es «Sin plantilla».": "«{nombre}» is reserved: it means «No template».",
  "Ya hay una plantilla con ese nombre: editala en la lista.": "There is already a template with that name: edit it in the list.",
  "Envuelve el pedido de la tarea con sus variables.": "Wraps the task's request with its variables.",
  "con variables": "with variables",
  "Texto fijo: va primero y el pedido de la tarea se agrega debajo.": "Fixed text: it goes first and the task's request is appended below.",
  "texto fijo": "fixed text",
  "Plantillas": "Templates",
  "El marco del prompt de cada paso: se elige en «Plantilla» al crear una tarea, y por el MCP se usa por su nombre. Puede usar variables:": "The frame of each step's prompt: chosen in «Template» when creating a task, and used by name over MCP. It can use variables:",
  "Sin variables es un texto fijo (arquitectura, seguridad…). Si no usa {descripcion}, el pedido de la tarea se agrega al final igual: nada se pierde. Con «Sin plantilla» el agente recibe la descripción (o el prompt mejorado) tal cual.": "Without variables it is a fixed text (architecture, security…). If it does not use {descripcion}, the task's request is appended at the end anyway: nothing is lost. With «No template» the agent receives the description (or the improved prompt) as is.",
  "+ Nueva plantilla": "+ New template",
  "No hay plantillas: las tareas usan «Sin plantilla».": "There are no templates: tasks use «No template».",
  "Confirmar: eliminar la plantilla {rol}": "Confirm: delete template {rol}",
  "Eliminar la plantilla {rol}": "Delete template {rol}",
  "Los pasos que la usen pasan a recibir el título y el pedido de la tarea, sin marco.": "Steps that use it will receive the task's title and request, with no frame.",
  "Nueva plantilla": "New template",
  "Crear plantilla": "Create template",
  "Aparece en el selector «Plantilla» de cada paso. El nombre es cómo se la llama desde el MCP; se sugiere a partir del título y, una vez creada, queda fijo. Con variables envuelve el pedido; sin variables es un texto fijo y el pedido va debajo.": "It appears in each step's «Template» selector. The name is how it is called over MCP; it is suggested from the title and, once created, it is fixed. With variables it wraps the request; without variables it is a fixed text and the request goes below.",
  "El prompt de cada paso: implementar, seguridad…": "Each step's prompt: implement, security…",
  "El marco del prompt de un paso, elegido en «Plantilla» al crear una tarea. Con variables ({{titulo}}, {{descripcion}}…) envuelve el pedido; sin variables es un texto fijo (arquitectura, seguridad…) y el pedido va debajo. Por el MCP se usan por su nombre. Con «Sin plantilla» el agente recibe la descripción tal cual.": "The frame of a step's prompt, chosen in «Template» when creating a task. With variables ({{titulo}}, {{descripcion}}…) it wraps the request; without variables it is a fixed text (architecture, security…) and the request goes below. Over MCP they are used by name. With «No template» the agent receives the description as is.",
  "+ Nueva plantilla de paso": "+ New step template",
  "+ Nuevo prompt fijo": "+ New fixed prompt",
  "Editar «{titulo}»": "Edit «{titulo}»",
  "El nombre no cambia: es como la eligen las tareas y el MCP.": "The name does not change: it is how tasks and MCP choose it.",
  "El prompt de cada paso = una plantilla (opcional) + lo que pide la tarea. Hay dos tipos y los dos se eligen en el mismo selector «Plantilla» al crear una tarea.": "Each step's prompt = a template (optional) + what the task asks for. There are two kinds, and both are chosen in the same «Template» selector when creating a task.",
  "Eliminar plantilla": "Delete template",
  "Eliminar {titulo}": "Delete {titulo}",
  "Envuelven el pedido de la tarea con variables. Pensadas para cada paso de un pipeline: implementar, revisar, tests, documentar…": "They wrap the task's request with variables. Meant for each step of a pipeline: implement, review, tests, document…",
  "Es la plantilla por defecto de un agente: cambiala en Agentes antes de eliminarla.": "It is an agent's default template: change it in Agents before deleting it.",
  "Este texto no usa variables: se va a guardar como prompt fijo (el pedido de la tarea va debajo).": "This text uses no variables: it will be saved as a fixed prompt (the task's request goes below).",
  "Este texto usa variables: se va a guardar como plantilla de paso.": "This text uses variables: it will be saved as a step template.",
  "Insertar variable": "Insert variable",
  "Insertar:": "Insert:",
  "Lo que recibe el agente en un paso es el marco elegido en «Plantilla» más el pedido de la tarea. Con «Sin plantilla», solo el pedido. Por el MCP se usan por su nombre.": "What the agent receives in a step is the frame chosen in «Template» plus the task's request. With «No template», only the request. Over MCP they are used by name.",
  "No hay plantillas de paso.": "There are no step templates.",
  "No hay prompts fijos.": "There are no fixed prompts.",
  "No usa {{descripcion}}: el pedido de la tarea se agrega al final igual.": "It does not use {{descripcion}}: the task's request is appended at the end anyway.",
  "Nueva plantilla de paso": "New step template",
  "Nuevo prompt fijo": "New fixed prompt",
  "Plantillas de paso": "Step templates",
  "Prompts fijos": "Fixed prompts",
  "Se elimina «{titulo}» ({rol}). Los pasos que la usen pasan a recibir el título y el pedido de la tarea, sin marco. No se puede deshacer.": "«{titulo}» ({rol}) will be deleted. Steps that use it will receive the task's title and request, with no frame. This cannot be undone.",
  "Se sugiere a partir del título; una vez creada queda fijo.": "Suggested from the title; once created it is fixed.",
  "Texto del prompt": "Prompt text",
  "Un texto que va primero, tal cual; el pedido de la tarea se agrega debajo. Para pedidos que se repiten: arquitectura, seguridad, análisis…": "A text that goes first, as is; the task's request is appended below. For recurring requests: architecture, security, analysis…",
  "Uso": "Usage",
  "Ver / editar": "View / edit",
  "Ver o editar {titulo}": "View or edit {titulo}",
  "inicial": "initial",
  "inicial, editada": "initial, edited",
  "por defecto de {agente}": "default for {agente}",
  "Agente por defecto": "Default agent",
  "Con qué viene armada una tarea nueva. El modelo, el esfuerzo, los permisos y la plantilla de cada agente se configuran en Agentes (o con «Usar como predeterminado» al crear una tarea).": "What a new task comes set up with. Each agent's model, effort, permissions and template are configured in Agents (or with «Use as default» when creating a task).",
  "El agente que viene elegido al crear una tarea. También se fija desde la pantalla Agentes («Usar por defecto») o con «Usar como predeterminado» en la propia tarea. Su modelo, esfuerzo, permisos y plantilla por defecto se editan en Agentes. Siempre se puede cambiar en cada tarea.": "The agent chosen when creating a task. It can also be set from the Agents screen («Use as default») or with «Use as default» in the task itself. Its default model, effort, permissions and template are edited in Agents. It can always be changed in each task.",
  "Ninguno (elegirlo en cada tarea)": "None (choose it in each task)",
  "Tareas nuevas": "New tasks",
  "Revisar los cambios antes de dar una tarea por hecha": "Review the changes before marking a task done",
  "Viene marcado en cada tarea nueva (se puede cambiar en la tarea). Si algún run de la tarea cambió archivos, al terminar queda en Revisión con los diffs, para aprobarla o pedir cambios, en vez de pasar directo a Hecha. Sin cambios en los archivos pasa a Hecha igual.": "Comes checked on every new task (it can be changed in the task). If any run of the task changed files, when it finishes it stays in Review with the diffs, to approve it or request changes, instead of going straight to Done. With no file changes it goes to Done anyway.",
  "Notas, avisos, mejora de prompts y git": "Notes, alerts, prompt improvement and git",
  "Git": "Git",
  "Guardar el trabajo de cada tarea en una rama propia: un commit con solo los archivos que cambió la tarea, sin checkout, así tu carpeta, tus contenedores y lo que tengas sin commitear siguen igual. La rama, el mensaje y el autor salen de estos patrones y se pueden cambiar en cada commit. No hace push.": "Save each task's work on its own branch: a commit with only the files the task changed, no checkout, so your folder, your containers and anything you have uncommitted stay the same. Branch, message and author come from these patterns and can be changed on each commit. It does not push.",
  "Git: guardar el trabajo de cada tarea en una rama": "Git: save each task's work on a branch",
  "Hace un commit con SOLO los archivos que cambió la tarea, en una rama propia, sin checkout: tu carpeta, tu índice y lo que tengas sin commitear en otros archivos no se tocan, así que contenedores y servidores siguen viendo los cambios. Antes de cada commit se abre un diálogo con la rama, el mensaje y los archivos, todo editable. Si editaste a mano alguno de esos archivos, tu versión entra en el commit. No corre los hooks de commit del repo ni hace push.": "Makes a commit with ONLY the files the task changed, on its own branch, no checkout: your folder, your index and anything you have uncommitted in other files are not touched, so containers and servers keep seeing the changes. Before each commit a dialog opens with the branch, the message and the files, all editable. If you edited any of those files by hand, your version goes into the commit. It does not run the repo's commit hooks nor push.",
  "Apagado": "Off",
  "Con un botón en la tarea": "With a button on the task",
  "Al aprobar la revisión (y con el botón)": "When approving the review (and with the button)",
  "Git: nombre de la rama": "Git: branch name",
  "Patrón del nombre. Variables: {tarea} (título en minúsculas y con guiones), {id} (8 caracteres de la tarea), {proyecto}, {agente} (el del último paso) y {fecha} (AAAAMMDD). Por ejemplo feature/{proyecto}/{tarea}. Si la rama ya existe y es de la misma tarea, el commit nuevo se suma encima; si es de otra cosa, hay que elegir otro nombre.": "Name pattern. Variables: {tarea} (title in lowercase with hyphens), {id} (8 characters of the task), {proyecto}, {agente} (the last step's) and {fecha} (YYYYMMDD). For example feature/{proyecto}/{tarea}. If the branch already exists and belongs to the same task, the new commit goes on top; if it's something else, you have to pick another name.",
  "Los commits en rama están apagados.": "Branch commits are off.",
  "Git: asunto del commit": "Git: commit subject",
  "La primera línea del mensaje. Variables: {titulo}, {proyecto}, {agente}, {id} y {fecha}. Por ejemplo «feat: {titulo}».": "The first line of the message. Variables: {titulo}, {proyecto}, {agente}, {id} and {fecha}. For example “feat: {titulo}”.",
  "Git: cuerpo del commit": "Git: commit body",
  "Qué va debajo del asunto. La respuesta es la del último run que cambió archivos. En el diálogo se puede reescribir.": "What goes below the subject. The answer is the one from the last run that changed files. It can be rewritten in the dialog.",
  "La respuesta final del agente": "The agent's final answer",
  "La descripción de la tarea": "The task description",
  "Descripción y respuesta": "Description and answer",
  "Nada (solo el asunto)": "Nothing (subject only)",
  "Git: línea final del commit": "Git: commit closing line",
  "Se agrega al final del mensaje, separada por una línea en blanco. Por ejemplo «Co-Authored-By: Claude <noreply@anthropic.com>». Variable: {agente}.": "Added at the end of the message, after a blank line. For example “Co-Authored-By: Claude <noreply@anthropic.com>”. Variable: {agente}.",
  "Git: autor de los commits": "Git: commit author",
  "Vacío: el user.name y user.email que git usa en ese repositorio (su configuración local o la global). Con un valor, «Nombre <email>», se usa ese en todos.": "Empty: the user.name and user.email git uses in that repository (its local config or the global one). With a value, “Name <email>”, that one is used for all.",
  "La identidad de git de cada repositorio": "Each repository's git identity",
};

export default en;
