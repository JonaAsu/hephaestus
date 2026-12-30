# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico](https://semver.org/lang/es/).

## [Unreleased]

## [1.91.7] - 2026-12-30

### Security

- Al arrancar también se cierra la carpeta de respaldos (`backups`, junto a la base): los hechos con versiones anteriores quedaban legibles para otros usuarios de la máquina.

## [1.91.6] - 2026-12-30

### Security

- **Un repositorio con la configuración preparada podía ejecutar programas en tu máquina** al abrir su panel Git, crear una tarea aislada o aplicar y deshacer cambios. Cada llamada a git anula ahora los filtros y ganchos que declare el repositorio y la verificación de firmas, no entra en los submódulos y no usa la red. Clonar un repositorio no trae esa configuración; una carpeta copiada, sí.
- La base, sus copias, los adjuntos y los diffs quedan legibles solo por tu usuario; al arrancar se corrigen los que ya estaban.
- Dependencias al día: `ws`, `vite`, `cross-spawn`, `parse5`, `hono`, `semver`, `glob` y `minimatch`.

### Changed

- En el panel Git, un submódulo figura como cambiado solo si apunta a otro commit, no por cambios sin commitear adentro.
- Una copia de una tarea aislada no pasa por los filtros del repositorio: con Git LFS configurado en él, trae los punteros.

## [1.91.5] - 2026-12-30

### Changed

- Las versiones se publican en GitHub en `main`, sin ramas de prueba.

## [1.91.4] - 2026-12-30

### Changed

- README en español e inglés al día, con capturas de ejemplo (`docs/capturas/`): Codex verificado, revisión con veredicto, tareas aisladas, competencia, conexiones, preferencias y qué borra de verdad la retención.

## [1.91.3] - 2026-12-30

### Changed

- Configuración y Preferencias salen del grupo Ajustes: van después de la luz de estado, en el borde derecho del menú superior y al pie del lateral y del celular.

## [1.91.2] - 2026-12-30

### Fixed

- El logo lleva al tablero también con el menú lateral (abierto o cerrado) y en el celular; antes solo funcionaba con el menú superior.

## [1.91.0] - 2026-12-30

### Added

- **Preferencias** (`#/preferencias`): tema (el de siempre, Claro, Oscuro o el del sistema), densidad, menú lateral o superior, página de inicio, tamaño del texto, movimiento, subrayado de enlaces, idioma, zona horaria y formato de fecha y hora. Se aplican al instante y se guardan en el navegador.

### Changed

- **Menú agrupado**: Tablero, Trabajo, Actividad y Ajustes. Arriba, cada grupo es un desplegable y la barra entra completa en cualquier ancho; en el lateral y en el celular son secciones con su título.
- El menú lateral abierto es más ancho y cerrado muestra solo íconos; el celular tiene barra y panel propios. El idioma se elige en Preferencias.

### Fixed

- Con el texto grande, varios paneles se ensanchaban o cortaban botones y direcciones largas.

## [1.89.0] - 2026-12-29

### Added

- `GET /health`, sin datos, y `X-Request-Id` en todas las respuestas.

### Changed

- El log ya no incluye los parámetros de la dirección de un pedido rechazado o con error.

## [1.88.0] - 2026-12-22

### Changed

- La licencia (GNU AGPL v3) se explica mejor en el README: qué obliga a publicar y cuándo.

### Fixed

- El hook `pre-push` daba por revisado un commit si **cualquier** remoto ya lo tenía; ahora mira solo el remoto de destino.

## [1.86.0] - 2026-12-22

### Fixed

- En el teléfono, un texto largo sin espacios (una ruta) dentro de una respuesta en Markdown hacía que el panel se desplazara de costado.

## [1.82.0] - 2026-12-01

### Added

- **Competencia entre agentes**: en el detalle de una tarea en Backlog o Lista, «Competir con otros agentes…» crea una copia de la tarea por cada agente rival elegido (hasta 3). Todas quedan **aisladas**: cada una corre en su copia de trabajo, a la par y sin tocar la carpeta del proyecto. Los pasos del agente original pasan al rival con su modelo y esfuerzo por defecto (y los permisos del paso si los admite); verificaciones y pasos de otros agentes quedan igual. Cada participante lista a las demás con su estado y un enlace para comparar; elegida una, se aplica al proyecto y «Me quedo con esta» descarta las copias de las demás. `GET/POST /api/v1/tasks/:id/competencia`.

## [1.81.0] - 2026-12-01

### Added

- **Adjuntos en las tareas**: en el detalle de una tarea, «Adjuntos» deja sumar capturas, documentos o logs (hasta 10 archivos de 10 MB cada uno). Se guardan junto a la base (`adjuntos/<tarea>/`) y cada paso de agente recibe sus rutas en el prompt («Archivos adjuntos»), para abrirlos con sus propias herramientas; a los agentes que saben acotar carpetas se les abre esa en solo lectura. No se cambian con la tarea en la cola o ejecutándose. Se descargan siempre como archivo (nunca se interpretan en el navegador) y los de tareas que ya no existen se limpian al arrancar. `GET/POST /api/v1/tasks/:id/adjuntos`, `GET/DELETE /api/v1/tasks/:id/adjuntos/:nombre`.

## [1.79.0] - 2026-12-01

### Added

- **Búsqueda global**: «Buscar» en el menú (o Ctrl/⌘ + K desde cualquier pantalla) busca a la vez en las tareas del tablero (título, descripción, prompt mejorado y criterios), las archivadas, los proyectos y sus componentes, y las ejecuciones (prompt, respuesta y error), sin distinguir acentos ni mayúsculas en tareas y proyectos. Cada resultado lleva a su pantalla: la tarea abre su detalle en el tablero (`#/tablero?tarea=<id>`), el proyecto su ficha y la ejecución su consola. `GET /api/v1/buscar?q=`.

## [1.78.0] - 2026-12-01

### Added

- **Estadísticas de eficacia** en Informes, para el rango elegido: una tabla por agente + modelo y otra por plantilla, con ejecuciones, porcentaje que terminó bien, «a la primera» (de los pasos que empezó, cuántos quedaron bien con una sola ejecución: sin fallar, sin que una verificación o un revisor los devolviera y sin reintento), duración media y costo medio. Un paso que retoma el agente de respaldo se le anota a quien lo empezó. `GET /api/v1/reports/eficacia`.

## [1.77.0] - 2026-12-01

### Added

- **Agente de respaldo**: en Agentes, cada agente puede tener otro como respaldo (`respaldo` en `agents.json`). Si un paso con ese agente falla (límite de uso alcanzado, CLI caído, error del proveedor), en vez de dejar la tarea Fallida el paso se reintenta **una vez** con el agente de respaldo: con su modelo y esfuerzo por defecto, en una sesión nueva y con los permisos del paso si los admite. El run fallido lo dice en su error y el paso queda con el agente nuevo a la vista. No se dispara si el run se canceló o venció el tiempo (eso va a Revisión), ni en pasos de verificación. Si el respaldo también falla, la tarea queda Fallida.

## [1.76.0] - 2026-12-01

### Added

- **Presupuesto mensual por proyecto**: en Proyectos → Sesiones y políticas, «Presupuesto» muestra lo gastado en el mes y deja fijar un tope en dólares. Cuenta el costo de todos los runs del proyecto que empezaron en el mes (lo facturado por API y el equivalente de lo hecho con suscripción). Al alcanzarlo, las tareas del proyecto esperan en la cola con el motivo «presupuesto del proyecto agotado» (también el despacho directo); lo que está corriendo termina y el resto de la cola sigue. Se reinicia el día 1 (hora local); vacío = sin tope.

## [1.75.0] - 2026-12-01

### Added

- **Deshacer los cambios de una tarea**: en el detalle de una tarea en Revisión, Hecha o Fallida, «Deshacer los cambios…» muestra qué archivos volverían a como estaban antes y, al confirmar, aplica al revés la diferencia exacta de cada ejecución (del último paso al primero): lo modificado vuelve, lo creado se borra, lo borrado reaparece. Nunca pisa trabajo ajeno: si un archivo cambió después de la tarea, se rechaza sin tocar nada. Solo toca archivos de la carpeta del proyecto (un commit ya hecho en una rama queda como está) y lo deshecho deja de ofrecerse para commitear. En una tarea aislada sin aplicar, deshacer es descartar la copia. Vale para las tareas ejecutadas desde esta versión (antes no se guardaban las fotos de antes y después).

## [1.74.0] - 2026-12-01

### Added

- **Tareas aisladas (copia de trabajo por tarea)**: «Aislar en una copia de trabajo» en las opciones de la tarea. El agente trabaja en un `git worktree` propio de cada repositorio que toca la tarea (parado en el commit del momento, sin crear ramas), en una sesión nueva; la carpeta del proyecto no cambia. Como no usa esa carpeta, corre a la par de otras tareas del mismo proyecto (hasta el paralelismo configurado). Todos los pasos, la verificación y los cambios pedidos corren en la misma copia. Al terminar, el detalle de la tarea muestra qué cambió y deja **aplicar al proyecto** (todo o nada: si un archivo cambió también en el proyecto, se rechaza sin tocar nada) o **descartar la copia**. El commit en rama funciona desde la copia y también después de aplicar. Empezar de nuevo o archivar la tarea quita la copia. Ajuste «Tareas aisladas: qué enlazar en la copia» (por defecto `node_modules, vendor, .env`): lo que git ignora no viaja en un worktree, así que esos nombres se enlazan a los del proyecto para que tests y build funcionen. Por defecto nada cambia: una tarea sin la marca sigue como siempre, con su sesión vinculada.

## [1.73.0] - 2026-11-30

### Added

- **Tareas recurrentes**: «Repetir cada N días» en las opciones de la tarea. Cuando termina de ejecutarse deja programada la próxima: una tarea nueva en Lista, con la misma configuración (pasos, criterios, componentes), que se encola sola al llegar su hora. La hora se cuenta desde la programada (una tarea de los lunes a las 9 sigue cayendo los lunes a las 9) y, si el servidor estuvo apagado, salta a la primera fecha futura en vez de disparar las perdidas. Que una ocurrencia termine mal no corta la serie.

## [1.72.0] - 2026-11-30

### Added

- **Lecciones del proyecto**: lo que los agentes tienen que tener presente para no repetir correcciones. Se escriben en Proyectos → Sesiones y políticas, o se guardan al pedir cambios en una revisión con «Recordarlo para este proyecto». Cada paso de agente del proyecto las recibe en su prompt (ajuste *Darles a los agentes las lecciones del proyecto*, encendido por defecto). Las confirma siempre una persona: nada se guarda solo.

## [1.71.0] - 2026-11-30

### Added

- **Aviso de permiso pendiente por webhook** (`permiso.pendiente`): cuando un agente queda esperando que permitas o deniegues una herramienta, el webhook recibe la tarea, qué se pide y hasta cuándo se puede responder, para que un bot te avise al teléfono antes de que venza. Se responde desde la UI o con `POST /api/v1/approvals/:id/decision`.

## [1.70.0] - 2026-11-30

### Added

- **Criterios de aceptación** por tarea (campo opcional): qué tiene que cumplirse para darla por terminada. Los recibe cada agente de la tarea (el que implementa, el que revisa con veredicto y el que corrige) y también el planificador al proponer el pipeline.

## [1.69.0] - 2026-11-30

### Added

- **Pipelines guardados**: en la tarea nueva, «Guardar este pipeline…» guarda con un nombre los pasos armados (agentes, plantillas, modelos, permisos, verificaciones y revisiones) y «Pipeline guardado» los aplica a otra tarea con un click. Guarda qué pasos, no dónde: la sesión, la copia y el tope en USD siguen siendo de cada tarea.
- **Proponer pipeline**: un modelo lee el título y la descripción y propone los pasos (cuántos, con qué agente y modelo, si conviene verificar o revisar). La propuesta llena el formulario con su motivo; nada se crea ni se ejecuta hasta que guardes la tarea. Usa el motor de *Mejora de prompts* (servidor local o agente).

## [1.68.0] - 2026-11-30

### Added

- **Ciclo revisar → corregir**: un paso de agente puede marcarse con «Su veredicto decide». El revisor termina su respuesta con `aprobado` o `cambios`; si pide cambios, vuelven solos al agente del paso anterior (en su misma sesión), que los corrige, y después se revisa de nuevo. Agotadas las vueltas, la tarea queda en Revisión para que decidas vos.
- Los pasos nuevos con la plantilla «revisar» arrancan con el veredicto encendido (se apaga con el interruptor del paso).
- Ajuste *Correcciones automáticas cuando un revisor pide cambios* (2 por defecto; 0 = ninguna).

### Changed

- «Pedir cambios» desde Revisión se le pide al último agente que hace el trabajo, no a un revisor ni a una verificación que estén al final del pipeline.

## [1.67.0] - 2026-11-30

### Added

- **Paso de verificación en los pipelines**: un paso que no usa un modelo. Ejecuta el comando de verificación (tests, lint, build) de cada componente de la tarea y, si falla, le devuelve la salida al agente del paso anterior para que lo corrija en su misma sesión; después vuelve a verificar. Se agrega con «+ Agregar verificación» en la tarea.
- **Comando de verificación por componente** (Proyectos → Componentes, y `verificacion` en `seeds.json`). Lo escribe la persona; un agente no puede cambiar qué se ejecuta.
- Ajustes *Correcciones automáticas tras una verificación fallida* (2 por defecto; 0 = ninguna) y *Tiempo máximo de un comando de verificación* (15 min). Agotadas las correcciones, la tarea queda en **Revisión**, no en Fallida: el trabajo está hecho y falta decidir.

### Changed

- En un pipeline, el paso que sigue a una verificación recibe lo que hizo el agente anterior (resumen, archivos y diff), con el aviso de que la verificación pasó.

## [1.66.0] - 2026-11-24

### Added

- **Modos de permisos para OpenCode** (manual, planificar, edición, automático), también en las tareas del tablero y como permiso por defecto del agente.
- `pnpm e2e:confinamiento [claude|codex|opencode|qwen]`: prueba real de que cada modo de permisos hace lo que dice. Le pide al agente que rompa el límite y mira el disco y un servidor testigo local. Verificado con Claude, Codex y OpenCode 2.2.5.

### Changed

- **OpenCode pasa a requerir la versión 2**. El adaptador usa `--standalone`, las reglas `permissions`, el proveedor en el formato nuevo (`providers`, `package`, `settings`) y el esfuerzo como `modelo#esfuerzo`. Un `opencode.json` con el formato de la versión 1 se sigue aceptando y se convierte solo. Con OpenCode 1 instalado, la pantalla Agentes lo marca como no disponible.

### Fixed

- **OpenCode 2 ignoraba la política de permisos**: atendía cada run con su servicio de fondo compartido, que no recibe la configuración del run, y además cambió los nombres de las reglas. Una tarea sin nada pre-aprobado podía igual editar, ejecutar comandos y escribir fuera de su carpeta. Ahora lo no permitido se deniega de verdad (también herramientas MCP, subagentes y salir de la carpeta).
- OpenCode 2 tampoco tomaba el proveedor ni la clave declarados en `agents.json`, y rechazaba la opción `--variant` del esfuerzo.

## [1.60.0] - 2026-11-22

### Changed

- **Tablero en el celular**: «Filtros» y el selector Tablero/Listado van juntos en una sola fila; el buscador y «Nueva tarea» pasan a ser íconos (la lupa se despliega a todo el ancho al tocarla, queda abierta mientras tenga texto y se cierra con la «×», que además borra la búsqueda). Dominio y proyecto se muestran al abrir «Filtros» (que también los cuenta). La barra pasó de ~385 a ~60 px y el área de tareas de 496 a ~726 px en una pantalla de 844 px.

### Fixed

- **Gestos táctiles**: con el dedo las tarjetas ya no son arrastrables (el arrastre de HTML5 le ganaba al scroll; se mueven con «Cambiar estado» o el menú de la tarjeta); un deslizamiento corto del tablero mueve una sola columna (`snap-always`; antes podía saltar dos); «Nueva tarea» y los diálogos no enfocan un campo al abrirse con el dedo (abría el teclado y tapaba el formulario); los selectores con pocas opciones no abren el teclado; las listas y los diálogos no encadenan el scroll; el alto de la app usa `dvh` para seguir a la parte visible cuando la barra del navegador se esconde.

## [1.59.4] - 2026-11-22

### Changed

- **Tablero**: las columnas con tareas se ensanchan (mínimo 240 px) y las vacías se achican, así el título de las tarjetas ya no se parte en una columna de ~65 px; el chip de permisos no se corta en dos líneas; en el celular, «Relacionar» y «Cambiar estado» solo aparecen con tareas seleccionadas (la barra ocupaba casi la mitad de la pantalla).
- **Áreas de toque**: el menú «⋯» pasa a 28×28 px, el interruptor chico de las tarjetas a 36×20 con un área de toque mayor, y el botón «Reescanear» de Sesiones ya no se aplasta.
- **Accesibilidad**: Ejecuciones tiene su título principal (h1) para lectores de pantalla.
- **Agentes**: «Sin API configurada» ya no es rojo cuando el agente usa la suscripción (CLI), donde la clave no hace falta; sigue en rojo si apunta a la API.

## [1.59.3] - 2026-11-16

### Fixed

- **La pantalla se congelaba tras un rato de inactividad** (y recargar la arreglaba): una conexión que queda muerta al suspender la Mac o perder la red dejaba un pedido sin terminar nunca, y React Query no lanza otro mientras el anterior siga en curso. Las lecturas ahora tienen un tope de 30 s (`READ_TIMEOUT_MS`; las escrituras no, pueden tardar de verdad) y las consultas usan `networkMode: 'always'`: el servidor es local, así que un «sin conexión» del navegador ya no las pausa.

## [1.59.2] - 2026-11-16

### Fixed

- **Pasos siguientes sugeridos**: se seguían ofreciendo («Crear en el backlog») aunque la tarea los tuviera desactivados, porque la consola y el historial solo miraban si la respuesta traía el bloque (una sesión retomada puede seguir escribiéndolo). Ahora solo se ofrecen si la tarea los pide; el bloque nunca se muestra como texto. El historial del proyecto informa `tarea.pedirSugerencias`.

## [1.59.1] - 2026-11-16

### Fixed

- **Detalle de la tarea**: el modo de permisos de cada paso se ve como chip junto al agente y modelo, no como texto tenue; con test del drawer.

## [1.59.0] - 2026-11-16

### Added

- **Permisos del paso en el tablero**: la tarjeta, la fila del listado y el detalle de cada paso muestran el modo de permisos (manual, automático, planificar o edición); un paso sin modo figura como manual.

## [1.58.1] - 2026-11-12

### Fixed

- **Tarjeta del tablero**: el lápiz y el «⋯» pasan a la fila del título; en la cabecera le quitaban lugar al nombre del proyecto y en columnas angostas quedaba solo el punto de color.

## [1.58.0] - 2026-11-12

### Changed

- **Editar a la vista en el tablero**: cada tarjeta y cada fila del listado tienen un botón de lápiz junto al «⋯» (área de toque de 28 px, nombre accesible «Editar {título}», foco visible) en vez de esconder Editar dentro del menú; sigue también en el menú y no aparece en tareas encoladas o ejecutándose.

## [1.57.0] - 2026-11-12

### Added
- **Filtros del tablero:** el botón «Filtros» abre una fila con estado, agente (cualquiera de los pasos, no solo el actual) y en qué buscar: todo, título, descripción o id. Se combinan con dominio, proyecto y el buscador, el botón cuenta los filtros que hay puestos, «Limpiar filtros» vuelve todo a cero y se ve cuántas tareas quedan.
- **Id visible de cada tarea:** `#a1b2c3`, los últimos 6 caracteres de su UUID, en la tarjeta, la lista y el detalle. El id completo aparece al pasar el mouse. Se busca con o sin el numeral, corto o completo. Los primeros caracteres no sirven, porque en un UUID v7 son la hora de creación y se repiten entre tareas creadas juntas.

## [1.56.1] - 2026-11-12

### Security
- **El MCP de escritura de producción nunca se usa sin una persona aprobando:** si una sesión lo recibe, por ejemplo desde la configuración de Claude Code, ninguna política puede pre-aprobar sus herramientas y cada llamada pide aprobación en la UI. En modo automático, o sin aprobaciones interactivas, queda bloqueado. Se verificó con Claude real: el modo automático (`bypassPermissions`) no consultaba la aprobación y podía usarlo.

### Changed
- **Producción tampoco admite linked servers:** el chip queda bloqueado y lo guardado antes se descarta, igual que la escritura directa. El contenedor de producción ahora tiene el modo fijo y los ignora de todas formas.

## [1.56.0] - 2026-11-07

### Added
- **La rama de git de cada componente, a la vista:** en Proyectos → Componentes, el explorador muestra arriba la rama en la que está la carpeta (con los commits por subir o bajar) en cualquier pestaña, y la pestaña Git lista las demás: las locales y las remotas que no tienen copia local, con su fecha. Solo lee referencias, no consulta la red.
- **Sin git, el bloque queda inhabilitado:** si la carpeta no está en un repositorio, el explorador lo dice y la pestaña Git no se puede abrir.

## [1.55.0] - 2026-11-06

### Added
- **«Cambiar estado» en lote:** reemplaza a «Encolar seleccionadas». Mueve todas las tareas seleccionadas hacia adelante o hacia atrás con las mismas reglas del menú y del arrastre. Con una selección mixta indica cuántas pueden ir a cada estado y avisa las que quedaron igual; si alguna pierde el avance de sus pasos, pide confirmación. Se puede seleccionar todo menos lo que se está ejecutando.
- **Más transiciones:** de Backlog a Encolada, y al Backlog desde Encolada, Revisión, Fallida y Hecha. Volver al Backlog desde algo ya ejecutado empieza de nuevo, igual que volver a Lista.

### Fixed
- **Arrastre en el tablero:** las columnas solo medían lo que medían sus tarjetas (una vacía, 43 px), así que soltar más abajo devolvía la tarjeta a su lugar. Ahora toda la altura de la columna recibe la tarjeta.
- **Menú desplegable:** ya no se sale de la pantalla cuando el botón está pegado al borde izquierdo.

## [1.54.0] - 2026-11-06

### Removed
- **Sin tiempo máximo por run:** se quita el ajuste `timeoutRunMin`. Hay tareas que duran horas y el tope las cortaba a mitad de camino. Un run colgado se cancela a mano desde Ejecuciones; el presupuesto diario sigue igual. Las consultas internas (mejorar prompt, memoria, mapa) conservan su propio tope.

### Fixed
- **Claude con subagentes en segundo plano:** el primer resultado se tomaba como el final del run, aunque el agente siguiera trabajando. Ahora el `fin` llega al terminar el proceso, la respuesta es la del último turno y la consola ya no muestra «Terminó correctamente» a mitad de camino.
- **Un corte ya no pasa por éxito:** cortar o cancelar un run después de su primer resultado queda como corte y la tarea va a Revisión; si el proceso termina sin cerrar su último turno, el run falla en vez de quedar en Hecha.
- **El consumo cuenta los turnos posteriores al primer resultado**, los de los subagentes y los de un run cortado.

## [1.53.0] - 2026-11-06

### Changed
- **La lista del tablero se separa por dominio y proyecto:** grupos plegables que se recuerdan, en vez de una columna de proyecto. Ese espacio va al título, que ya no se corta tan pronto, y a un resumen de la descripción en la misma línea.

## [1.52.0] - 2026-11-06

### Changed
- **Producción admite procedimientos:** lectura, funciones y SP, sin escritura directa. Un procedimiento puede escribir, y eso se acepta a sabiendas porque son procesos ya probados. El login de la base también tiene que permitirlo.
- **El chip «Ejecutar SP» pasa a llamarse «SP»** y alcanza los procedimientos propios de cada base, aunque empiecen con `sp_`; los de sistema siguen rechazados.

## [1.51.0] - 2026-11-06

### Added
- **Conexiones por dominio y con filtros:** los proyectos se agrupan por dominio, con grupos plegables, y se filtran por texto, dominio, entorno y estado (reciben MCP, sin MCP, con avisos). La tecla `/` lleva al buscador, como en Proyectos y Sesiones.

## [1.50.0] - 2026-11-06

### Added
- **Permisos por proyecto y host en Conexiones:** chips de Lectura (siempre activa), Funciones, Escritura, Ejecutar SP y Linked servers. El MCP ofrece o rechaza los comandos según esos chips (`MSSQL_SCOPE_RULES`), sin tocar el contenedor. Producción no admite Escritura ni Ejecutar SP.

### Changed
- **Un proyecto arranca con Lectura y Funciones:** escribir, ejecutar procedimientos o leer por linked servers se pide a propósito. Los linked servers dejan de ser una opción del servidor completo y pasan a los chips.

## [1.49.0] - 2026-11-06

### Added
- **Servidor completo en Conexiones:** un proyecto puede sumar un host entero (`host=*`) en solo lectura, para listados que cruzan bases, sin cargarlas una por una ni tocar el contenedor. Sus bases propias siguen siendo las primeras y las únicas escribibles.
- **Linked servers:** el MCP los lista con `list_linked_servers`. Leer a través de ellos se activa por servidor completo y queda apagado por defecto; `run_query` nunca puede usarlos.
- **Instructivo en Conexiones** y **las conexiones del proyecto en Proyectos → Sesiones y políticas**, con enlace para configurarlas.

### Changed
- **Conexiones se reorganizó como Sesiones:** lista simple de proyectos a la izquierda y su configuración en un panel a la derecha (`#/conexiones?p=<id>`). Los hosts sin clasificar quedan detrás de un botón, arriba de los clasificados.

## [1.48.0] - 2026-11-06

### Added
- **Bases de consulta por proyecto:** en Conexiones se suma cualquier base de cualquier host con contenedor MCP, sin reconstruir la imagen ni recrear el contenedor. El agente las puede leer, no modificar.

### Changed
- **El MCP se limita por host y base (`MSSQL_SCOPE`), no solo por nombre de base:** la misma base en dos servidores deja de confundirse. Con más de un host en el alcance, el agente tiene que indicar `server`. Requiere la versión de `server.js` que entiende `MSSQL_SCOPE`.

## [1.47.0] - 2026-11-05

### Added
- **Módulo Conexiones:** tabla de hosts (entorno y contenedor MCP de cada uno) editable a mano, y la base de cada componente con lo guardado, lo que dice su `.env` y las diferencias. Del `.env` se leen solo `APP_ENV`, `DB_CONNECTION`, `DB_HOST` y `DB_DATABASE`. La tabla decide: un host sin clasificar o sin contenedor no da MCP a nadie, y `APP_ENV` solo sugiere el entorno y avisa si contradice algo que toca producción. Lo guardado cambia solo al iniciar una sesión o un componente nuevos, con «Sincronizar», o a mano, y una conexión fijada a mano no se pisa.
- **`.mcp.json` por proyecto:** se genera en cada componente con su contenedor y solo sus bases, sin tocar otros servidores del archivo. Los runs de Claude reciben ese MCP directamente y una sesión nueva se entera de qué base tiene.
- **Pasos siguientes:** en la tarea nueva hay un toggle, encendido por defecto (ajuste `sugerenciasTarea`), que le pide al agente proponerlos aparte del pedido. Desde la respuesta se crean en el backlog con un click; nada se crea solo. En un pipeline se piden solo en el último paso.
- **Ejecuciones:** el panel lateral se pliega, la tarea que se está viendo queda marcada y su título va arriba de la consola.

### Changed
- **Proyectos → Tareas:** dentro de cada estado, lo último primero.

## [1.46.0] - 2026-11-05

### Changed
- **Sesiones como tabla en pantallas grandes:** con ancho, la lista muestra cada dato en su columna (carpeta, rama, proyectos, tamaño, contexto y actividad), con los filtros en una fila, y el detalle queda en un panel lateral de ancho fijo. Las columnas aparecen según el ancho del panel; lo angosto sigue como estaba.
- **Proyectos → Tareas:** el diff de cada ejecución arranca abierto y va antes del prompt.

### Fixed
- **Proyectos → Tareas no decía nada si una ejecución no tenía cambios registrados,** y parecía que el diff fallaba. Ahora explica el motivo: no modificó archivos, o la carpeta no estaba en un repositorio git.

## [1.45.0] - 2026-11-05

### Added
- **Proyectos → Tareas muestra los cambios y el diff de cada ejecución,** sin ir a la consola.
- **Barras de desplazamiento con los colores del tema.**

### Changed
- **Sesiones aprovecha las pantallas grandes:** los datos pasan a ser tarjetas a todo el ancho, los proyectos vinculados y la memoria van lado a lado si hay espacio, y la lista de sesiones se pliega como la de proyectos.
- **Ejecuciones:** «Despachar tarea» arranca plegado.
- **Archivo:** el filtro de dominio es un selector, como en el tablero, en lugar de píldoras.

### Fixed
- **Consola:** un diff largo quedaba cortado, sin barra para recorrerlo. Ahora los cambios tienen su propio desplazamiento.
- **Foco en campos y selectores:** se veía doble, en el borde y en un anillo aparte. Queda solo el del borde exterior.

## [1.44.0] - 2026-11-05

### Changed
- **Proyectos: Resumen y Consumo son una sola pestaña, «Resumen».** Reúne las alertas, las tarjetas, las tareas por estado, la última ejecución, el gráfico por día y el detalle por agente. El período (7, 30 o 90 días) ahora manda también sobre las tarjetas de tokens y de valor, que antes decían siempre 30 días. Un enlace viejo a `tab=consumo` lleva al Resumen.

## [1.43.0] - 2026-11-05

### Changed
- **Proyectos: Historial y Tareas son una sola pestaña, «Tareas».** Cada tarea es una fila plegable con su historial (prompt, respuesta y consola de cada ejecución), que se pide al abrirla. La cabecera y cada ejecución dicen qué agente la hizo y en qué sesión, con enlace a esa sesión. Las archivadas van aparte, con el mismo formato. El buscador y los filtros siguen: al usarlos se ve la lista de ejecuciones que coinciden, de cualquier tarea.
- **Proyectos: Sesiones y Políticas conviven en «Sesiones y políticas»,** lado a lado si el panel tiene el ancho y una debajo de la otra si no. Los enlaces viejos a `tab=historial` y `tab=politicas` siguen llevando a su contenido.

## [1.42.0] - 2026-11-05

### Added
- **Panel «Git» en el explorador de cada componente:** rama y distancia a la remota, cambios sin commitear con su diff (también los archivos nuevos) y los últimos 30 commits con el suyo. Solo lectura: no toca el índice ni el árbol de trabajo. Limitado a la carpeta del componente, sin lo que parece secreto, y con el diff pasado por el redactor.

### Changed
- **El explorador es un árbol:** las carpetas se despliegan en el lugar, como un menú, en vez de reemplazar la lista.
- **Paneles plegables:** el explorador de cada componente y la lista de proyectos se pliegan como el menú lateral, y se recuerda por navegador. El contenido aprovecha el ancho que queda libre.

## [1.41.1] - 2026-11-05

### Changed
- **Proyectos → Componentes: cada componente es una fila colapsable.** El explorador de archivos deja el modal y su botón «Archivos», y se abre dentro de la fila, a todo el ancho del panel. La cabecera solo expande o contrae y sigue mostrando tipo, nombre, carpeta, URL y estado del mapa; las acciones (mapa, editar, borrar) pasan adentro. Arrancan cerradas, y un componente cerrado no lee su carpeta.

## [1.41.0] - 2026-11-05

### Added
- **Explorador de archivos de cada componente** (Proyectos → Componentes → «Archivos»). Recorre la carpeta en vivo, abre los `.md` formateados (con «Ver fuente») y el resto como texto; «Documentación» lista los documentos de toda la profundidad. Solo lectura y encerrado en la carpeta del componente: rechaza `..`, rutas absolutas y enlaces simbólicos que salgan, y no muestra `.git`, lo ignorado por git ni lo que parezca secreto (`.env`, claves, carpetas `secrets`), ni pidiéndolo por su ruta. El contenido pasa por el redactor.
- **El agente del run puede leer los demás componentes del proyecto.** Ajuste `componentesLectura` (encendido por defecto). Si la tarea declara componentes, el resto queda de solo lectura y el prompt los nombra; con Claude se bloquea editarlos y leer archivos con pinta de secreto mediante reglas de `deny`, que valen en cualquier modo de permisos. Si no declara ninguno, todos son de trabajo y se abren como carpetas adicionales. Limitación: en modo automático un comando de terminal igual podría escribir ahí.

### Fixed
- El test de `doctor` con los agentes de ejemplo fallaba de a ratos con la red lenta: consulta `/models` de verdad, con 5 s de tope cada uno, y el test tenía 5 s en total.

## [1.40.3] - 2026-11-04

### Fixed
- **OpenCode 2.x: DeepSeek ya descubre sus modelos.** El probe pedía `opencode models <proveedor>`, que la 2.x rechaza («Unexpected positional argument»), y el agente mostraba «No se pudieron descubrir los modelos». Ahora se ejecuta `opencode models` y se filtra por proveedor.

## [1.40.2] - 2026-11-03

### Changed
- **Agentes: todas las tarjetas arrancan abiertas.** Se revierte que solo se abriera la del agente por defecto. El agente por defecto sigue yendo primero y con su «★ Por defecto»; lo que la persona cierre se sigue recordando en este navegador.

## [1.40.1] - 2026-11-03

### Changed
- **Agentes: la cabecera solo informa y pliega; las acciones están dentro de la configuración.** Toda la cabecera es el botón de plegar (nombre y color del agente, disponibilidad, «API configurada», la conexión activa CLI/API y «★ Por defecto»). «Usar por defecto», «Apunta a CLI / API», «Chequear» y «Editar» pasaron al panel de configuración.
- **Al abrir la pantalla, todas las tarjetas están cerradas salvo la del agente por defecto, que además va primera.** Cuando la persona abre o cierra alguna, se recuerda lo que dejó (también si cierra la del agente por defecto). Las cerradas no consultan el uso del agente.

## [1.40.0] - 2026-11-03

### Changed
- **Agentes: cada agente es una tarjeta plegable con una cabecera que dice lo esencial.** La cabecera, siempre visible, lleva el nombre del agente con su color (también en el borde izquierdo), su disponibilidad, «API configurada», «★ Por defecto», el botón «Usar por defecto» y, en los agentes con CLI y API (Claude, Codex), el interruptor «Apunta a CLI / API». Debajo, la configuración y el panel de uso; «Chequear» y «Editar» siguen en la configuración.
- **Configuración y uso tienen siempre el mismo alto**, lado a lado: el más corto se estira hasta igualar al más alto (en Claude crece la configuración; en los demás, el panel de uso).
- **Plegar y desplegar**, tarjeta por tarjeta o con «Contraer todos» / «Expandir todos». Lo plegado se recuerda en este navegador. Una tarjeta plegada no consulta el uso del agente (no arranca su CLI) y conserva lo que se estaba editando.

## [1.39.1] - 2026-11-03

### Fixed
- **Gemini (y cualquier proveedor remoto por OpenCode) quedaba «No disponible» aunque la clave estuviera cargada.** El chequeo consultaba `<baseURL>/models` sin la clave y Google responde 401. Ahora el chequeo recibe el entorno de un run del agente y manda la clave como `Authorization: Bearer` cuando el proveedor la declara (`apiKey: {env:…}`, que el servidor arma solo desde `auth.envKey`). Un 401/403 se explica («no hay ninguna clave cargada» o «la clave no es válida»), sin mostrar la clave. A los ids de Gemini se les quita el `models/` del principio, para que coincidan con los modelos declarados.

## [1.39.0] - 2026-11-03

### Added
- **Uso y límites de cada agente, en Agentes.** Al lado de la configuración de cada agente hay un panel con:
  - **Lo que queda del plan.**
    - **Claude:** las ventanas de la sesión de 5 h, de la semana y de la semana por modelo, con la hora de reinicio. Es la misma consulta que `/usage` en la terminal: arranca el CLI sin mandar ningún mensaje (no gasta cuota ni guarda sesión), en ~1 s.
    - **Codex:** las ventanas de 5 h y semanal que registró su sesión más reciente (de la terminal o del tablero), porque no hay forma de preguntarlas sin usarlo. El panel dice de cuándo es el dato, y una ventana cuyo reinicio ya pasó vuelve a cero.
  - **Lo que corrió desde Hephaestus**, hoy y en 7 días: runs, tokens nuevos → salida, valor en USD y tiempo.
  - **Los topes del tablero:** el tiempo máximo por run y el presupuesto diario.

  La consulta del plan se reutiliza 1 minuto, y «Actualizar» la repite. Con clave de API el panel dice que no hay límites de plan. `GET /agents/:id/uso` (`?refrescar=1`).

### Changed
- **Agentes usa todo el ancho.** La configuración queda a la izquierda, más ancha, y el uso a la derecha; en pantallas chicas, uno debajo del otro. Los botones «Chequear», «Usar por defecto» y «Editar» van juntos, así que si no entran al lado del nombre bajan los tres a la vez y en el mismo orden. Las marcas de estado («Disponible», «API configurada», «★ Por defecto») pasan debajo del nombre.

## [1.38.0] - 2026-11-03

### Added
- **Costo de Codex con la lista de precios de OpenAI.** Codex informa tokens, no dólares. Ahora el servidor calcula el valor de cada run de Codex al terminar: la entrada nueva, la caché leída y escrita y la salida, a precio de API. Los precios salen de la lista pública que mantiene LiteLLM en GitHub (OpenAI no publica una legible por máquina), que se descarga al arrancar y una vez por día y se guarda en la base. Hasta la primera descarga valen los precios incluidos en esta versión. El ajuste «Consultar los precios de OpenAI» (Configuración → Costos) apaga la descarga, e Informes muestra de cuándo son los precios, con un botón «Actualizar precios». Con precios nuevos, los runs de Codex que habían quedado sin valor se calculan. Es tarifa base: Codex informa el turno sumado, así que el recargo de los prompts de más de 272k no se aplica. Codex sigue sin admitir presupuesto en USD, porque el costo llega al terminar.

### Changed
- **Con suscripción, el costo es un equivalente y se muestra aparte.** Cada run guarda cómo se pagó (`runs.facturacion`: `suscripcion` o `api`), según la conexión del agente al crearse. Informes separa «Costo API» (lo pagado por uso con una clave) de «Equiv. suscripción» (lo que habría costado por API lo hecho con Claude o ChatGPT por suscripción, que no se cobra aparte). El detalle del proyecto muestra «$ pagado + ≈ equivalente». En el tablero, el listado, el historial y la consola, el costo de un run con suscripción va con «≈» y una explicación al pasar el mouse. Al arrancar, los runs anteriores toman la forma de pago de la conexión actual de su agente.
- **Los tokens son la medida para comparar agentes.** Informes y el detalle del proyecto muestran la entrada nueva (sin lo leído de la caché, que en una sesión larga domina el total) → salida, con la caché aparte. Es lo que consume la cuota de una suscripción, y vale igual para Claude y Codex. La exportación CSV/JSON suma `facturacion` y `tokensCache`.

## [1.37.2] - 2026-11-03

### Fixed
- **Los tokens de salida de Claude se registraban casi en cero, y el costo quedaba bajo.** El SDK informa el `usage` de cada mensaje al empezar la respuesta, con la salida en pocos tokens. Un run real con 26 llamadas guardó 178 tokens de salida y su transcript tenía 19.575, así que al costo le faltaba alrededor de un 30%. Ahora la salida del hilo principal sale del `usage` del resultado, que es solo de ese run aunque la sesión se retome (verificado contra el CLI real con una sesión nueva y una retomada). Los subagentes siguen contando lo que informan sus mensajes. Corrige también Informes y el presupuesto diario. Los runs anteriores conservan el valor viejo.
- **El handoff decía «no modificó ningún archivo» cuando no podía medirlo.** Si un componente vive en una carpeta que el repositorio que la contiene ignora (p. ej. `projects/` en un repo de configuración), la foto del árbol no veía nada y el paso siguiente recibía «sin cambios» aunque el agente hubiera escrito. Ahora esa carpeta cuenta como no medible y el handoff lo dice con su ruta («No se pudieron medir los cambios en …; revisalos directamente»). `changes.json` guarda `sinRepo`.
- **Sin plantilla, el agente no sabía sobre qué componente era la tarea.** Con una sesión vinculada al proyecto, el agente arranca en el directorio de esa sesión (p. ej. la API) aunque la tarea sea del front, y el prompt directo no nombraba los componentes. Ahora, si el directorio de arranque no es el de los componentes de la tarea, el prompt agrega «Estás trabajando desde X. La tarea es sobre:» y la lista de componentes con sus rutas.
- **Un paso de revisión del pipeline arrancaba con los permisos del agente.** Por ejemplo, Codex en «Automático» revisaba sin sandbox. Ahora un paso siguiente con la plantilla «revisar» arranca en «Planificar» (solo lectura) si el agente lo admite, también al cambiar su agente o su plantilla, y se puede cambiar a mano. El paso 1 no cambia, porque sus permisos pueden guardarse como los del agente.
- `pnpm e2e:codex-pipeline` comprueba además que los tokens de salida de Claude cubren los del transcript (se verificó que falla sin el arreglo: 15 contra los reales) y que una carpeta ignorada aparece en el handoff como no medida.

## [1.37.1] - 2026-11-03

### Fixed
- **En un pipeline solo se podía ver la respuesta del último paso.** Abrir una tarea desde Ejecuciones (o «Ver consola →» del tablero y del archivo) iba al run más reciente y la consola no tenía cómo llegar a los anteriores. Ahora, cuando la tarea tiene más de un paso, la consola muestra un selector «Pasos» (número, plantilla y agente, con ✓/✗/▸ según el estado) y cada uno lleva a la consola y a la respuesta de SU run; un paso reintentado muestra su run más reciente y uno que aún no corrió queda deshabilitado. Mientras corre un paso, el selector se mantiene al día.

## [1.37.0] - 2026-11-03

### Added
- **«+ Proyecto» en el encabezado de Proyectos.** Antes un proyecto solo se podía crear desde el menú «⋯» de cada dominio (difícil de encontrar). Con un dominio es un botón directo; con varios, un selector «+ Proyecto en…» para elegir en cuál nace.
- **«+ Nueva sesión» en Sesiones.** Abre un formulario (proyecto, agente, modelo, esfuerzo, pedido) que inicia una sesión nueva en la carpeta del proyecto y lleva a la consola del run; la sesión aparece en la lista cuando termina el primer pedido. Es el mismo despacho directo de Ejecuciones, sin el selector de sesión existente. Con el filtro por proyecto activo, el proyecto viene preelegido.

## [1.36.1] - 2026-11-02

### Added
- `pnpm e2e:codex-pipeline`: prueba real de un pipeline mixto Claude → Codex → Codex por el camino del tablero (tarea con pasos, cola, worker, handoff). Comprueba que el handoff llega a un agente distinto, que un paso en «planificar» no escribe aunque la política de Codex apruebe escribir (se verificó que el chequeo falla si se rompe esa regla) y que uno en «edición» sí escribe. Se salta con un aviso si falta `claude` o `codex`.

## [1.36.0] - 2026-11-02

### Added
- **Codex: permisos por modo.** Agentes y la tarea nueva ahora ofrecen «Permisos» también para Codex (manual, planificar, edición, automático). `exec` no pregunta, así que cada modo se traduce al sandbox del CLI: planificar = `read-only`, edición = `workspace-write`, automático = `danger-full-access` (sin sandbox) y manual sigue derivándose de la política. `permisosDefault` del agente también rige.
- **Codex: fork.** «Ejecutar en una copia de la sesión» ya funciona con Codex (`codex exec fork`, que antes se daba por inexistente): es la salida segura cuando la sesión está abierta en la app o en una terminal.
- `pnpm e2e:codex` verifica ahora, contra el CLI real, los permisos (planificar no escribe aunque la política lo apruebe; edición escribe), el fork y el título de las sesiones.

### Fixed
- **Continuar una sesión de Codex fallaba.** `codex exec resume` no acepta `--sandbox` ni `--cd` y el dashboard los mandaba («unexpected argument»). Ahora el sandbox viaja como `-c sandbox_mode=…` (verificado que rige al continuar, en ambos sentidos) y la carpeta es la del proceso.
- Las sesiones de Codex se listaban sin título: el formato actual del archivo (`item_completed` de un `UserMessage`) no se leía, y el encabezado del archivo ya ocupa ~120 KB (el tope de lectura pasa de 128 a 256 KB).
- El uso de Codex ahora informa también la caché escrita (`cache_write_input_tokens`).

### Changed
- **Codex ya no carga tu `~/.codex/config.toml`** (`--ignore-user-config`; el login sigue funcionando). Ese archivo puede declarar servidores MCP y plugins (control del navegador o del equipo de la app de ChatGPT) que quedan fuera del sandbox y que un run no pidió; en las pruebas el agente tenía `mcp__cua_repl.js` disponible. Para conservar el comportamiento anterior: `"usarConfigUsuario": true` en la entrada del agente.
- Codex pasa a figurar como verificado contra el CLI real (0.166, login de ChatGPT) en README y `docs/AGENTES.md`.

## [1.35.0] - 2026-11-02

### Added
- **El mapa del código se elige por tarea.** El diálogo de tarea nueva tiene el interruptor «Darle al agente el mapa del código»: viene marcado según el ajuste de Configuración y se puede quitar (o poner) en cada tarea. Antes era todo o nada para todos los proyectos. Columna `tasks.usar_mapa` (migraciones SQLite `0019` y PostgreSQL `0012`); el despacho directo sigue el ajuste. Medido: el mapa no baja el costo de las preguntas de un solo repo, pero ayuda a encontrar el otro componente, así que conviene poder quitarlo.
- **Generación automática al crear un componente** (con el ajuste encendido): el mapa se genera en segundo plano para que la primera tarea ya lo encuentre.
- **Ver el mapa guardado.** En Proyectos → Componentes, «Ver mapa» muestra el resumen que recibe el agente y el mapa completo, con la ruta del archivo, «Copiar ruta del archivo» y «Descargar .md». `GET /projects/:id/mapa/:componentId`.

### Changed
- El ajuste «Mapa del proyecto» pasa a decir qué viene marcado en cada tarea nueva, y «descripciones con un agente» ya no exige tenerlo encendido.

## [1.34.2] - 2026-11-02

### Fixed
- **En el celular, el aviso de Proyectos ya no se sale de la pantalla por la izquierda.** Un mensaje largo (p. ej. el error de escaneo del mapa, con una ruta) quedaba cortado fuera de la vista; ahora ocupa el ancho disponible y el texto se parte. Lo encontró la prueba en un navegador real.

### Added
- `pnpm e2e:mapa`: prueba real contra Claude (haiku, centavos) del mapa del proyecto en un sandbox propio: escaneo y descripciones reales, el prompt exacto de una sesión nueva, la lectura del mapa completo desde fuera de la carpeta, la reutilización por huella tras un commit y que una sesión que continúa no recibe el mapa.

## [1.34.1] - 2026-11-02

### Changed
- Documentación del mapa del proyecto al día: README (es/en) con las descripciones y la carpeta `data/mapas/`, y `SECURITY.md` con las amenazas nuevas (escaneo, fragmentos que viajan al modelo, inyección desde el repo) y los datos en claro en disco.

## [1.34.0] - 2026-11-02

### Added
- **Descripciones del mapa con un agente** (ajuste `mapaDescripciones`, apagado por defecto). Un modelo de solo texto (el motor de «Mejora de prompts») escribe una línea sobre qué hace cada archivo de código y se muestra en el mapa completo y junto a los archivos más importados del índice. Solo describe lo nuevo o cambiado: cada descripción guarda la huella del contenido y se reutiliza mientras no cambie, aunque el archivo se mueva o renombre. Lotes de 12, hasta 120 archivos por pasada, los más importados primero. Los secretos conocidos se tachan del fragmento que viaja al modelo, el contenido se trata como datos y cada descripción se limpia y se acota. Si el motor falla, el mapa se guarda igual y la UI avisa; Proyectos → Componentes muestra cuántos archivos están descriptos. Migraciones 0018 y 0011.

## [1.33.0] - 2026-11-02

### Added
- **Mapa del proyecto para los agentes** (ajuste `mapaProyecto`, apagado por defecto). Cada componente se escanea sin modelo ni tokens (archivos de git, imports locales de JS/TS/PHP/Python, rutas de Express/Fastify/Laravel/FastAPI, tablas SQL) y el mapa se guarda en la base (tabla `project_maps`, migraciones 0017 y 0010) y como archivo junto a ella. Las sesiones nuevas reciben un **índice corto** en el prompt y la ruta del **mapa completo**, que el agente lee solo si la tarea lo necesita. Se regenera cuando cambia el `HEAD` del repo (con tope de 60 s y sin frenar el run si falla) o a mano desde Proyectos → Componentes, que muestra si está al día. Con `mapaVault`, también como nota en `<carpeta>/mapas/`. API: `GET/POST /projects/:id/mapa`.

## [1.32.2] - 2026-11-01

### Fixed
- **La exportación de runs (CSV/JSON) conserva dominio, proyecto y tarea de las tareas archivadas.** Antes salían vacíos: se resolvían con la lista operativa, que excluye las archivadas. Nuevo `tasks.listByIds` (incluye archivadas) en los dos motores.
- **El archivado automático avisa al vault y al webhook.** `archiveDoneBefore` no actualizaba `updatedAt` (el archivado manual sí), así que el feed de cambios no lo veía.
- **Revisión de cambios: un solo criterio para «runs de la ejecución actual».** La decisión de mandar a Revisión contaba solo los runs terminados bien, mientras Revisión y Commit contaban también los fallidos o cancelados: una tarea podía quedar Hecha aunque un intento cortado hubiera dejado archivos cambiados. Ahora los tres usan `isFinishedCurrentRun` (lo que quedó en disco cuenta, termine como termine el run).
- **Tokens con el mismo formato en toda la UI:** el resumen y el consumo de un proyecto usaban su propio formato («4.2k»); ahora usan el de Informes y la consola («4.2 k»).

## [1.32.1] - 2026-11-01

### Fixed
- **Un error de base al cerrar un run ya no apaga el servidor.** El cierre corría fuera del `try` y su rechazo terminaba en `unhandledRejection` → apagado; ahora se registra y el run queda para la recuperación de huérfanos al reiniciar.
- **Cambiar cualquier ajuste ya no reescribe el vault entero.** Al arrancar, la clave de configuración del vault se armaba sin `notasApp`, así que el primer cambio (hasta pausar la cola) disparaba una sincronización completa.

### Changed
- **Rendimiento sin cambios de funcionalidad:** índices nuevos `runs(started_at)`, `runs(agent_id, session_ref)` y `tasks(updated_at)` (migraciones 0016 y 0009); el uso diario se suma en SQL en vez de recorrer los runs en cada ciclo del worker; los eventos de un run se insertan en un solo `INSERT`; cada pasada del planificador lista las sesiones de un agente una sola vez (antes, una por tarea con sesión elegida); la consola no vuelve a dibujar las líneas ya recibidas.
- **Menos duplicación:** chequeo de versión y validación de flags compartidos entre los adaptadores de CLI; `useSettings`/`usePolicies` en lugar de cinco consultas iguales en la web.

## [1.32.0] - 2026-10-31

### Changed
- **El SDK de Claude Code es opcional y de responsabilidad de quien lo instala.** `@anthropic-ai/claude-agent-sdk` (propietario de Anthropic) deja de ser dependencia de ejecución: pasa a *peer* opcional (más dependencia de desarrollo, para tipos y pruebas) y el adaptador lo carga recién al usarlo. Sin él, Hephaestus arranca igual, los demás agentes funcionan y la pantalla Agentes marca a Claude como no disponible con el comando para instalarlo (`pnpm add -w @anthropic-ai/claude-agent-sdk`). README, `docs/AGENTES.md` y `THIRD_PARTY_NOTICES.md` dejan explícito que el SDK no es parte del proyecto y que quien copie o redistribuya es responsable de cumplir los términos de Anthropic. Con esto no hace falta una excepción AGPL §7 ni un CLA.

## [1.31.1] - 2026-10-31

### Fixed
- **Licencia AGPL en los cuatro workspaces.** `apps/server`, `apps/web`, `packages/core` y `packages/adapters` seguían declarando MIT. `check-licenses` ahora falla si algún `package.json` declara una licencia distinta a la de la raíz.

## [1.31.0] - 2026-10-31

### Changed
- **Licencia: de MIT a GNU AGPL v3** (`AGPL-3.0-only`). Quien ofrezca una versión modificada como servicio por red debe publicar su código bajo la misma licencia. Actualizados `LICENSE` (texto oficial), `package.json`, el paquete de `pnpm release`, `check-licenses`, `THIRD_PARTY_NOTICES.md`, el README y `CONTRIBUTING.md`.
- El paquete de `pnpm release` se llama `hephaestus-<versión>` (antes con el nombre viejo).

### Added
- **README en inglés** (`README.en.md`), enlazado desde el README en español.

## [1.30.1] - 2026-10-30

### Fixed
- **«Nueva tarea» respeta el filtro del Tablero.** Si hay un proyecto filtrado, la tarea nueva arranca con ese proyecto elegido (antes siempre vacío).

## [1.30.0] - 2026-10-30

### Changed
- **Plantillas: se ve el resultado, no las variables.** En una tarea nueva, con cualquier plantilla elegida, aparece **«Lo que recibe el agente en el paso 1»**: el prompt armado por el servidor (igual que al ejecutar) que se actualiza mientras escribís, con tu título, tu descripción y los componentes resaltados. Reemplaza mostrar la plantilla con ‹variables› (que no estaban definidas en ningún lado) y el botón «Ver prompt final». Avisa lo que falta: elegir el proyecto para los componentes, o que sin componentes marcados van todos.
- **Plantillas agrupadas por para qué sirven**, según sus variables (`templateUse` en core): *para empezar una tarea* (envuelven tu descripción, como «implementar»), *para pasos siguientes* (trabajan sobre el resultado del paso anterior: «revisar», «tests», «documentar») y *prompts fijos*. Elegir una de pasos siguientes como paso 1 explica qué pasa (no hay paso anterior y tu descripción va al final) y sugiere agregarla como paso 2.

## [1.29.0] - 2026-10-30

### Changed
- **Nueva tarea según la plantilla elegida.** Con un **prompt fijo**, el formulario lo muestra completo y oculta la descripción y la mejora de prompts (no hay nada que mejorar): queda «Agregar indicaciones (opcional)», que van debajo del texto fijo, y lo ya escrito nunca se esconde. Con una **plantilla de paso**, se ve la plantilla con lo que completa el tablero marcado (‹tu descripción›, ‹el título›, ‹los componentes›, ‹el resultado del paso anterior›) y debajo solo la descripción; su mejora se llama «Mejorar descripción», porque el mejorador ya escribe solo lo que la plantilla no pone. Sin plantilla, todo sigue igual. El selector de plantillas ya no tiene «Ver el texto de la plantilla»: el formulario lo muestra siempre.
- **El dominio de una tarea nueva se elige con el mismo selector con buscador del Tablero** (antes eran botones). Elegir uno acota los proyectos y suelta el elegido si era de otro dominio.

## [1.28.0] - 2026-10-30

### Added
- **Git: el trabajo de cada tarea en una rama** (Configuración → Integraciones → Git, apagado por defecto). Un commit con **solo los archivos que cambió la tarea**, en una rama propia y **sin checkout**: tu carpeta, tu índice, tu rama actual y lo que tengas sin commitear en otros archivos no se tocan (contenedores y servidores siguen viendo los cambios). Se dispara con «Commit en rama…» (Revisión y Hecha) o, en modo «al aprobar», con «Aprobar y commitear…». Un diálogo propone por repositorio la rama, el mensaje y los archivos, todo editable; los patrones son configurables (`{tarea}`, `{titulo}`, `{id}`, `{proyecto}`, `{agente}`, `{fecha}`), igual que el cuerpo (respuesta del agente, descripción, ambos o nada), una línea final (p. ej. `Co-Authored-By`) y el autor (vacío = la identidad de git de cada repo). Después de pedir cambios, el commit nuevo se suma encima en la misma rama; nunca pisa una rama ajena ni commitea archivos con forma de secreto. No corre hooks de commit ni hace push. El detalle de la tarea lista sus commits. API: `GET`/`POST /tasks/:id/commit`.

## [1.27.0] - 2026-10-30

### Added
- **Revisión de cambios antes de dar una tarea por hecha.** Nueva opción por tarea, «Revisar los cambios antes de darla por hecha» (con el ajuste *Ejecución → Tareas nuevas* para que venga marcada): si algún run de la tarea cambió archivos, al terminar el último paso queda en **Revisión** en vez de pasar a Hecha. El detalle de la tarea muestra los diffs de cada run **por archivo, con colores y conteo +/−**, la respuesta del agente y dos salidas: **Aprobar** (pasa a Hecha) o **Pedir cambios**, que agrega un paso con tu comentario sobre el mismo agente y **la misma sesión** del último paso (sin plantilla: el pedido es el comentario y la tarea original va como contexto) y vuelve a encolarla; al terminar vuelve a Revisión. Los pasos de cambios pedidos se ven en la lista de pasos, no entran al editar el pipeline y «Empezar de nuevo» los descarta. Son los diffs exactos de cada run, no uno acumulado contra el árbol de hoy (entre pasos pudieron correr otras tareas o tocar archivos la persona). API: `GET /tasks/:id/revision` y `POST /tasks/:id/cambios`.
- La consola también muestra el diff de un run por archivo y con colores.

### Fixed
- En SQLite, «Empezar de nuevo» perdía el modo de permisos de cada paso (PostgreSQL sí lo conservaba).
- «Reanudar» una tarea en Revisión que ya no tenía pasos pendientes la mandaba a la cola y terminaba fallida («todos los pasos ya terminaron»). Ahora el servidor lo rechaza con un mensaje claro y el detalle no ofrece el botón.

## [1.26.1] - 2026-10-30

### Changed
- **Listo para publicar.** El README describe el estado actual (sin el «v1.0.0» ni el nombre anterior, con el acceso remoto por WireGuard y las funciones que se fueron sumando), el diagnóstico, el log de arranque, la nota del vault y el lanzador dicen «Hephaestus», hay plantillas de issues (error y prueba contra un CLI real) y el chequeo de privacidad y `.gitleaksignore` ya no nombran proyectos ni commits locales.

## [1.26.0] - 2026-10-30

### Added
- **Memoria de sesiones** (Configuración → Datos, apagada por defecto): de cada sesión se guarda en la base una **bitácora** (runs del dashboard y pedidos de la conversación, sin costo) y, opcionalmente, un **resumen** de objetivo, decisiones, reglas, estado y pendientes, destilado con el motor de *Mejora de prompts* (servidor local o un agente) de forma incremental. Así lo importante no se pierde cuando el agente borra la transcripción (Claude Code, a los 30 días), sin conservar las transcripciones enteras. Se elige de qué sesiones (runs del dashboard, sesiones de terminal y editor, o ambas), si se escribe también en el vault (`sesion-<id>.md` en `<carpeta>/sesiones/`) y si se les da a las **sesiones nuevas** del proyecto. También se guarda antes de eliminar una sesión, y el detalle de cada sesión la muestra con un botón **Guardar memoria**. Claude Code puede leer la conversación de sesiones abiertas en la terminal (`getSessionMessages` del SDK).

## [1.25.0] - 2026-10-30

### Fixed
- **Costo por run de Claude inflado.** Claude Code informa `total_cost_usd` acumulado de la **sesión**: al retomarla arrastraba todo lo gastado antes (también el uso interactivo), y el dashboard lo guardaba como costo del run. Así, una consulta de 12 s con Haiku figuraba con US$ 10, y en total los informes mostraban US$ 42 cuando lo real eran ~US$ 2,5. Ahora el costo se calcula sumando el uso de cada llamada del run (subagentes incluidos) con una tabla de precios por modelo (`core/pricing.ts`); un modelo sin precio queda sin costo antes que con uno falso.
- **Tokens de entrada casi en cero.** Solo se contaba la entrada sin caché (4–24 tokens por run), cuando más del 99 % entra por la caché. `tokensIn` ahora es la entrada total, y cada run guarda además los tokens **leídos y escritos en caché** y el **contexto** (lo que arrastra la sesión). Mismo contrato para todos los agentes: Claude, OpenCode y Qwen informan caché y contexto; Codex, la caché leída.

### Added
- **Contexto de cada sesión** en *Sesiones* (según el último run del dashboard que la usó), con aviso de **contexto pesado** arriba de 100 K tokens: cada turno vuelve a leerlo, así que conviene una sesión nueva para tareas que no necesitan ese historial. La consola del run muestra la caché y el contexto.

## [1.24.0] - 2026-10-30

### Changed
- **Sesiones rediseñada en lista + detalle** (como Proyectos), para organizarlas cuando son muchas: a la izquierda, una lista compacta con **buscador** (atajo `/`; busca título, ruta, rama y proyectos), **filtros** por agente, dominio y estado (libres/ocupadas/vinculadas/sin vincular) y «incluir archivadas», con los dominios plegables; a la derecha, el detalle de la elegida (carpeta e id con «copiar», rama, tamaño, última actividad, proyectos vinculados con enlace al proyecto, y las acciones vincular/renombrar/archivar/eliminar). La sesión vive en la URL (`#/sesiones?s=<ref>`); en el celular se ve la lista **o** el detalle con «← Sesiones».

## [1.23.0] - 2026-10-30

### Added
- **Agente por defecto desde la pantalla Agentes**: cada tarjeta tiene «Usar por defecto» / «Quitar por defecto» para fijar qué agente viene preseleccionado al crear una tarea (con su chapita «★ Por defecto»). Antes solo se hacía en Configuración → Ejecución o con «Usar como predeterminado» en la propia tarea; ahora todo —modelo, esfuerzo, permisos, plantilla y cuál es el agente por defecto— se configura desde la propia config de los agentes, y si no, desde la tarea.

## [1.22.3] - 2026-10-30

### Changed
- **Selección del tablero** solo donde sirve: el tilde aparece únicamente en tareas con trabajo pendiente por encolar (Backlog, Lista, Revisión, Fallida). Las **Hechas**, las que están ejecutándose y las ya Encoladas ya no muestran el tilde, porque las dos acciones en lote (encolar varias / relacionar) no pueden hacer nada con ellas.

## [1.22.2] - 2026-10-30

### Changed
- **Renombre del producto a «Hephaestus»** (el orquestador de agentes de IA): nuevo ícono (yunque al rojo, martillo y chispas, cuadrado oscuro con acento ámbar) como favicon y en el sidebar; marca, título y README actualizados. El scope interno de los paquetes sigue siendo `@aisd/*` (no se renombra para no romper imports).

## [1.22.1] - 2026-10-30

### Changed
- El filtro por **dominio** del Tablero y de Proyectos pasa de chips a un **select con buscador** (como el de proyecto), con el punto de color de cada dominio: práctico cuando hay muchos.

## [1.22.0] - 2026-10-30

### Added
- Los componentes de un proyecto tienen una **URL de app** opcional (su endpoint local), que se guarda en `seeds.json` y en la base (migraciones `0011`/`0004`).

## [1.21.0] - 2026-10-29

### Changed
- **Mobile-first**: toda la interfaz parte del celular y crece hacia el escritorio.
  - Debajo de 768 px el menú lateral se reemplaza por una barra superior (módulo actual, permisos pendientes, estado) con el menú en un panel deslizable que se cierra al navegar, con Escape o tocando afuera.
  - Proyectos y Ejecuciones muestran la lista o el detalle (según la URL) con «← volver»; desde `lg`, los dos lado a lado.
  - Los modales y cajones ocupan la pantalla completa en el celular.
  - Tablero: encabezado en filas (acción principal arriba, buscador a todo el ancho, filtros con desplazamiento) y columnas del ancho de la pantalla que encastran de a una; el listado muestra título, estado y acciones (el resto desde `md`).
  - Configuración ya no se desborda; las tablas de Plantillas muestran solo título y acciones en el celular; KPIs de Proyectos e Informes en dos columnas; márgenes más chicos y títulos duplicados ocultos (quedan para lectores de pantalla).

## [1.20.0] - 2026-10-29

### Added
- **Valores por defecto para tareas nuevas**: cada agente tiene modelo, esfuerzo y permisos por defecto (además de la plantilla), editables en Agentes y guardados en `agents.json`; el ajuste «Agente por defecto» (Configuración → Ejecución → Tareas nuevas) lo preelige. En la tarea nueva el agente llega armado y **resumido en una línea** (agente · modelo · esfuerzo · permisos) con «Cambiar»; «Usar como predeterminado» guarda lo elegido para las próximas. Los pasos de un pipeline también arrancan con los valores del agente; el MCP usa el modelo y el esfuerzo por defecto si no se indica modelo.

### Changed
- **Selector de plantilla nuevo** en la tarea, junto a la descripción (ya no entre los datos del agente ni deshabilitado sin agente): agrupa Sin plantilla / Plantillas de paso / Prompts fijos, muestra para qué sirve cada una, se filtra escribiendo y deja ver el texto de la elegida. La elegida a mano se respeta al cambiar de agente.
- Sesión destino, programación y presupuesto pasan a «Más opciones» (plegado; abierto si tienen algo).

## [1.19.0] - 2026-10-29

### Changed
- **Configuración → Plantillas rediseñada**: dos bloques plegables y separados, **Plantillas de paso** (con variables, para pipelines) y **Prompts fijos** (texto tal cual, el pedido va debajo), cada uno con su explicación y su «+ Nueva…». Cada bloque es una **lista** (título, nombre, para qué sirve, uso: «por defecto de <agente>», «inicial/editada») con **Ver / editar** y **Eliminar** (con confirmación; deshabilitado si un agente la usa por defecto). El texto, Guardar y «Restaurar inicial» viven solo en el diálogo, que se adapta al tipo: botones para insertar variables en las de paso y aviso si el texto va a quedar en el otro bloque.

## [1.18.0] - 2026-10-29

### Added
- **Proyectos rediseñado (lista + detalle)**: a la izquierda, buscador (atajo `/`, sin acentos, también por componente y carpeta), chips por dominio, dominios plegables con su menú «⋯» y una fila por proyecto con su última ejecución, tareas activas y ⚠ si le faltan componentes o carpetas; ↑/↓ recorren. A la derecha, el proyecto elegido con nombre y descripción **editables en el lugar**, dominio (mover), «+ Nueva tarea» con el proyecto puesto, accesos al tablero, sesiones y archivo **ya filtrados** (`?proyecto=`), y pestañas **Resumen** (KPIs, tareas por estado, último run, alertas), **Historial** (filtros por estado, agente y rango, vista compacta, paginado con `offset`), **Tareas** (por estado y archivadas), **Sesiones** (desvincular), **Componentes** (edición en la fila), **Políticas** (las del proyecto y alta rápida) y **Consumo** (barras por día y tabla por agente). Proyecto y pestaña viven en la URL (`#/proyectos?p=<id>&tab=…`).
- La consola de un run se abre en un panel lateral sin salir de Proyectos («Abrir en Ejecuciones →» lleva a la pantalla completa).
- Avisos de éxito al guardar que se van solos, y primeros pasos guiados (dominio → proyecto → componente) con el catálogo vacío.
- Tablero, Sesiones y Archivo aceptan `?proyecto=<id>` como filtro inicial (Sesiones con un chip «Ver todas»).
- API para el detalle de un proyecto: `GET /api/v1/projects/:id/resumen` (tareas por estado sin archivadas, archivadas, runs ok/fallidos/corriendo de siempre, consumo de los últimos 30 días con costo `null` si nadie lo informó, último run y alertas `sinComponentes`/`cwdInexistente`/`sinDominio`), `GET /api/v1/projects/:id/sesiones` (vínculos de sesión, activos primero) y `GET /api/v1/projects/:id/consumo?desde=&hasta=` (por día local, también los vacíos, y por agente; por defecto los últimos 30 días, hasta 366).
- **Mover un proyecto a otro dominio**: `PATCH /api/v1/projects/:id` acepta `domainId`. Conserva id, componentes, tareas, vínculos e historial; rechaza un destino inexistente (404) o con un proyecto del mismo nombre (409) y lo mueve también en `seeds.json` con su descripción y sus componentes.
- `GET /api/v1/projects/:id/historial` filtra además por `estado`, `agentId` y rango `desde`/`hasta` (inicio del run, epoch-ms); el total respeta los filtros.

## [1.17.0] - 2026-10-29

### Added
- Tablero: **filtro por proyecto** (lista con buscador) junto al de dominio; con un dominio elegido solo ofrece sus proyectos y, si se pasa a otro dominio, el proyecto se suelta. **Vista «Listado»** además del kanban (selector Tablero/Listado, se recuerda en el navegador): una tabla densa con las mismas tareas filtradas (título, proyecto, estado, agente y paso, cola/programada, último run con duración y costo, actualizado), ordenable por cabecera y por defecto en el orden de las columnas, con el mismo detalle, menú de acciones y selección que las tarjetas. El arrastre sigue solo en el kanban.
- Drawers, modales y diálogos se cierran con un **click fuera** (si el click empieza y termina en el fondo: seleccionar texto y soltar afuera no cierra). Las confirmaciones finales (descartar, borrar, responder un permiso) no.
- Selector de idioma con **bandera** (SVG propia), que se abre hacia arriba y dentro del menú; colapsado, la bandera cambia de idioma.

### Changed
- **Plantillas unificadas**: las «plantillas de rol» y los «prompts guardados» son una sola cosa (Configuración → Plantillas). Un prompt guardado es una plantilla **sin variables** (texto fijo, el pedido va debajo); se elige en el mismo selector «Plantilla» de cada paso, que reemplaza a «Rol» y a «Usar prompt guardado». Las plantillas tienen título y descripción y se pueden eliminar (no la por defecto de un agente). Migración: los prompts guardados pasan a plantillas con su nombre (si chocaba con un rol, `<nombre>-prompt`) y se borra `saved_prompts`. API: `DELETE /roles/:rol`, `PUT /roles/:rol` acepta `titulo`/`descripcion`; se quitan `/prompts`. MCP: `listar_prompts` lista plantillas y `crear_tarea` toma `prompt` como la plantilla del paso (antes lo pegaba en la descripción).
- Menú reordenado: Tablero, Proyectos, Sesiones, Ejecuciones, Informes, Archivo (y Agentes). **Configuración pasa al pie** junto al idioma, y **Base de datos** es una sección de Configuración (`#/basedatos` y `?seccion=roles|prompts` siguen funcionando).

## [1.16.1] - 2026-10-29

### Fixed
- Configuración: «Ajustes guardados.» quedaba a la vista para siempre y en todas las pestañas (la barra de guardar es una sola). Ahora se ve solo en la pestaña donde se guardó, se va solo a los 4 segundos y no reaparece al cambiar de pestaña y volver.

## [1.16.0] - 2026-10-29

### Added
- **Historial de cada proyecto** (Proyectos → «Historial»): todas las ejecuciones del proyecto, de la más nueva a la más vieja y agrupadas por día («Hoy», «Ayer», la fecha), con lo que se le pidió al agente y **su respuesta final** (en Markdown, recortada si es larga, con «Ver la respuesta completa»), el estado, el agente y el modelo, el paso del pipeline, la duración, el costo y «Ver consola →». El prompt va desplegable. Busca en el servidor sobre prompts, respuestas, errores y títulos, y pagina de a 20. Incluye las tareas archivadas.
- Cada run guarda el **prompt exacto** que recibió el agente (plantilla, pedido, handoff y contexto; redactado como todo lo que se persiste). En los runs anteriores a esta versión se muestra el pedido de la tarea, marcado como tal.
- Si un agente no informa su respuesta en el evento final, se guarda su último mensaje completo como respuesta final (antes quedaba vacía; también mejora el handoff de los pipelines con esos agentes).
- La lista de Proyectos ordena, **dentro de cada dominio, por la ejecución más reciente** (los que nunca corrieron van al final, por nombre) y cada proyecto dice cuándo fue su última ejecución y cuántas tuvo.
- API: `GET /api/v1/projects/:id/historial` (`texto`, `limit`, `offset`) y `GET /api/v1/projects/actividad`. MCP: `historial_proyecto` (solo lectura).

### Changed
- **La retención ya no borra los runs: los compacta.** Pasados `retencionDias`, de cada run terminado se borran los eventos de la consola y el diff (lo pesado), y el run se conserva con su prompt, su respuesta final, su costo y su estado (`compactada_at`), así el historial de cada proyecto no se pierde. La consola de un run compactado lo avisa y muestra la respuesta guardada. Las aprobaciones de un run compactado también se conservan.
- La búsqueda del Archivo y del historial en SQLite ignora mayúsculas también fuera del ASCII (`aisd_lower`), como el ILIKE de PostgreSQL.

## [1.15.0] - 2026-10-29

### Added
- **Idiomas de la interfaz: español (por defecto) e inglés**. Selector en el menú lateral (una lista con buscador y globo; con el menú colapsado, un botón `ES`/`EN` que pasa al siguiente idioma). Se recuerda en el navegador, se sincroniza entre pestañas y **no se adivina por el idioma del navegador**: sin nada guardado, siempre español. `<html lang>` acompaña. Sin librerías (`apps/web/src/i18n/`): el texto en español del código es la clave (`t`, `plural`, `tn` para frases con elementos, `msg` para constantes que se traducen al dibujar), el español no necesita diccionario y lo que falte se ve en español, nunca en blanco. Fechas y números siguen el idioma elegido.
- Todos los textos de la interfaz están traducidos al inglés (~700), incluidos los 30 ajustes del servidor con sus ayudas, las pestañas de Configuración, validaciones, estados, diálogos y la consola.
- **`pnpm i18n`** (también dentro de `pnpm verify`): falla si queda un texto visible en español sin pasar por `t()`, si a una clave le falta su traducción o cambia sus `{marcadores}`, o si falta traducir un ajuste del servidor. Los tests de cada pantalla tienen su versión en inglés que falla ante un texto sin traducir. Cómo sumar otro idioma: `docs/IDIOMAS.md`.

### Notes
- Los mensajes de error que devuelve el servidor siguen en español (se muestran como llegan). Cambiar de idioma vuelve a montar la pantalla: se pierde lo que hubiera sin guardar en un formulario. El selector de fecha nativo del navegador sigue el idioma del navegador.

## [1.14.0] - 2026-10-29

### Added
- **Interruptores en todo el sistema**: ninguna casilla (`checkbox`) queda en la interfaz. El componente `Toggle` (`role="switch"`, con clic, Espacio y Enter, `aria-checked`) reemplaza a las de los ajustes, «Agrupar por proyecto», «Exigir SSL», los componentes afectados y el fork de una tarea, y a la selección de tarjetas del tablero (versión chica).
- **Selectores con buscador en todo el sistema**: ningún `<select>` nativo queda. El componente `Select` (sobre el `SearchSelect` existente, sin librerías: escribís y se filtra ignorando mayúsculas y acentos, también por el contexto de cada opción; ↓/↑/Enter/Escape; flecha de desplegable) reemplaza a los de Configuración, el despacho, Proyectos, Agentes y el prompt guardado de Nueva tarea. En el despacho, el dominio de cada proyecto pasa a ser su contexto buscable en vez de un `<optgroup>`.

### Changed
- **Crear prompt, plantilla de rol y política se hace en un diálogo** (botones «+ Nuevo prompt», «+ Nuevo rol», «+ Nueva política» en el encabezado de cada pestaña). La edición de una política también abre el diálogo; los prompts y plantillas ya creados se siguen editando en su tarjeta. Las listas quedan a todo el ancho de su panel sin el formulario al costado.
- **Abrir una ayuda («?») ya no reacomoda las tarjetas** de Configuración: las dos columnas son fijas (cada una es un contenedor propio) y las tarjetas se reparten de antemano según su cantidad de ajustes (`splitInTwo`), no según la altura con la que se dibujen; antes las columnas CSS redistribuían las tarjetas al crecer una.

## [1.13.0] - 2026-10-29

### Added
- **Menú lateral colapsable**: un botón en la cabecera del menú lo reduce a una columna de íconos (con el nombre como tooltip y para lectores de pantalla; el estado y los permisos pendientes también se resumen) y lo vuelve a expandir. Se mantiene al cambiar de módulo, al recargar y entre pestañas del navegador (`localStorage`, con `aria-expanded`). Sin preferencia guardada arranca colapsado solo en pantallas angostas (menos de 768 px), donde el menú ancho se comía la página.
- **Ícono propio del tablero**: tres columnas de kanban y una tarjeta cian entrando (la tarea en curso) sobre el ámbar de la identidad. Es `public/favicon.svg` y se usa como ícono de la pestaña del navegador (con respaldos PNG de 32 px y `apple-touch-icon` de 180 px) y reemplaza al cuadrado «AI» del menú (`BrandMark`, una sola fuente).

### Changed
- **Configuración con tarjetas más grandes y nunca más de dos columnas**: las columnas se deciden por el ancho del propio panel (consultas de contenedor) y no por el de la ventana, así que con el menú colapsado se pasa a dos columnas solo si hay lugar, y por debajo de 64 rem es una sola a todo el ancho. Tarjetas con más aire, campos y botones más grandes, ayudas en tipografía mayor y plantillas de rol y prompts guardados con áreas de texto de al menos 22 rem de alto (14 rem las de «Nuevo»). Los prompts guardados apilan título y descripción en vez de dejarlos lado a lado. Permisos reparte vigentes y formulario en dos mitades iguales. Las medidas viven en `features/settings/ui.ts`.
- El menú es un poco más ancho expandido (14 rem) para que el subtítulo del logo no se parta.

## [1.12.0] - 2026-10-29

### Changed
- **El Archivo se separa como el tablero**: píldoras de dominio (Todas / cada dominio), selector de proyecto que ofrece solo los que tienen archivadas, con su dominio y cuántas, y las tareas **agrupadas por proyecto** (casilla «Agrupar por proyecto», activada por defecto; desactivada, cada tarea muestra su proyecto). Cada sección dice cuántas archivadas tiene el proyecto y cuántas se ven. El filtro por dominio se hace en la base (`dominioId`), así que sigue paginando bien; cambiar de dominio suelta el proyecto elegido. `GET /api/v1/archive` devuelve además `proyectos` (cuántas por proyecto con el texto y el dominio del filtro, sin achicarse al elegir un proyecto).

### Added
- **«Ver consola →» desde el Archivo**: cada tarea archivada con ejecuciones abre la respuesta de su último run en Ejecuciones, igual que en el tablero (`ultimoRun` en cada entrada del archivo). Sin ejecuciones no hay enlace.
- Repos: `ArchiveFilter.projectIds` y `countArchivedByProject` (contrato corrido en SQLite y PostgreSQL).

## [1.11.0] - 2026-10-29

### Added
- **Plantillas opcionales**: el rol de un paso ahora puede ser **«Sin plantilla»**, y el agente recibe la descripción (o el prompt mejorado) tal cual, más el resultado del paso anterior y el contexto de notas si los hay. Es el valor por defecto cuando el agente no tiene rol por defecto, en el formulario y en el MCP (antes se elegía el primer rol alfabético, `documentar`). El selector marca las plantillas pensadas para pasos siguientes y explica debajo qué pasa con la descripción.
- **«Ver prompt final»** en Nueva tarea: muestra exactamente lo que recibe el agente en el paso 1 (plantilla, descripción o prompt mejorado, componentes y contexto), armado por el servidor con la misma función que usa el worker y sin ejecutar nada (`POST /api/v1/prompt/vista-previa`). Avisa si la tarea cambió después de generarlo.
- **La mejora de prompts complementa a la plantilla en vez de pisarla**: el mejorador recibe la plantilla del rol (la guardada o la inicial) y escribe solo el pedido (objetivo, alcance, criterios), sin repetir título, componentes ni instrucciones del rol; sin plantilla, escribe un prompt autosuficiente; y si hay más pasos, sabe que el mismo pedido llega a cada uno (`otrosRoles`). Vale igual para el servidor local y para un agente.

### Fixed
- **Las plantillas que no usaban `{{descripcion}}` (revisar, tests, documentar y cualquier propia) descartaban el pedido**: una tarea con esos roles en el primer paso le llegaba al agente con solo el título y las instrucciones del rol, sin la pregunta ni el prompt mejorado. Ahora el pedido se agrega al final bajo «## Lo que pide la tarea». Corrige también el despacho directo, que ignoraba el prompt mejorado, el resultado del paso anterior y el contexto de notas.

## [1.10.1] - 2026-10-29

### Fixed
- Mejora de prompts: con un agente elegido, «Servidor local» y «Modelo local» se atenúan y dicen «No se usa: la mejora la hace el agente elegido arriba» (antes parecían activos). Mecanismo genérico `soloSi` en los ajustes de texto: el valor se conserva, solo se deshabilita.
- Prompts guardados: los botones Eliminar/Guardar van en el pie de cada tarjeta; antes se reacomodaban distinto según el largo del título.

## [1.10.0] - 2026-10-29

### Added
- **Alternativas a Obsidian** (Configuración → Integraciones → Notas → «Aplicación»): el espejo del tablero ahora sirve también para **Logseq** (exige la carpeta `logseq/` del grafo, escribe dentro de `pages/`, el índice enlaza por nombre de página porque Logseq no tiene alias en `[[…|…]]`, y el contexto del proyecto se busca en `pages/`) y para cualquier **carpeta Markdown** con enlaces `[[…]]` (Foam, Zettlr, Dendron, VS Code: no exige marca, pero rechaza la raíz del disco y la carpeta personal; contexto en `proyectos/` o la raíz). Obsidian sigue siendo el valor por defecto y nada cambia para quien ya lo usa. Cambiar de aplicación reescribe todo en el destino nuevo. La guía (`docs/INTEGRACIONES.md`) explica por qué Notion, Anytype, Joplin, SiYuan y Trilium no están: guardan en su nube o en una base propia, no en archivos.

### Changed
- El grupo «Obsidian» de Configuración pasa a llamarse «Notas (Obsidian, Logseq…)»; las claves de los ajustes (`obsidianVault`, `obsidianCarpeta`, `obsidianContexto`) no cambian, así la configuración existente sigue valiendo. El encabezado del contexto en el prompt dice «nota de tus notas» en vez de nombrar a Obsidian.
- Los ajustes con `opciones` rechazan al guardar un valor fuera de la lista, y uno guardado que no está en la lista vuelve al valor por defecto al leerse.

## [1.9.0] - 2026-10-29

### Added
- **Mejorar prompts con tus agentes** (Configuración → Integraciones → Mejora de prompts → «Con qué»): además del servidor local, el botón «Mejorar prompt» puede usar cualquier agente configurado (Claude, Codex…) con su propia suscripción o clave y el modelo que elijas («Modelo del agente»; vacío = el primero que declara). Es una consulta efímera: corre en una carpeta temporal vacía que después se borra, sin herramientas, con el entorno armado desde cero y, en Claude, en un solo turno y sin guardar la sesión (`DispatchRequest.efimera` → `tools: []`, `maxTurns: 1`, `persistSession: false`). Los errores del agente salen con los secretos tachados. La ayuda avisa que, a diferencia del servidor local, la descripción viaja al proveedor del agente.
- Ajustes de texto con selector: `formato: 'agente'` (lista de agentes), `formato: 'modelo'` con `agenteDe` (modelos del agente elegido en otro ajuste; al cambiar de agente el modelo vuelve a «el primero») y `opciones` (lista cerrada). Un valor guardado que ya no existe se muestra marcado como «no disponible» en vez de cambiarse a escondidas.

## [1.8.0] - 2026-10-29

### Added
- **Prompts guardados** (Configuración → Prompts guardados): prompts fijos para reusar, como arquitectura, seguridad o análisis, parecidos a las skills pero sin lógica: el texto va tal cual. Cada uno tiene nombre (kebab-case, fijo), título, para qué sirve y contenido; se crean, editan y eliminan (con confirmación) desde tarjetas en grilla. Al crear una tarea, «Usar prompt guardado…» lo inserta al principio de la descripción y deja debajo lo ya escrito. Por el MCP: `listar_prompts`, `crear_tarea` con `prompt: "<nombre>"` y cada prompt publicado como *prompt* MCP (un comando «/nombre» en el cliente). API: `GET /api/v1/prompts`, `PUT` y `DELETE /api/v1/prompts/:nombre`. Tabla `saved_prompts` en los dos motores (incluida en el traslado entre motores). Se siembran tres iniciales (arquitectura, seguridad, análisis) **una sola vez**: los que borres no vuelven.

## [1.7.0] - 2026-10-29

### Changed
- **Configuración reorganizada**: en vez de una página larga, un menú de pestañas (Ejecución, Datos, Integraciones, Permisos, Plantillas de rol, Servidor; arriba en pantallas chicas) y, dentro de cada una, subgrupos en tarjetas acomodadas en mosaico de 2 o 3 columnas según el ancho. Ejecución se divide en Cola, Límites de tiempo, Permisos durante la ejecución y Pipelines; Integraciones en Obsidian, Avisos (webhook) y Mejora de prompts. Permisos muestra las políticas vigentes y el formulario lado a lado, y las plantillas de rol van en grilla. Cada sección, subgrupo y ajuste tiene un **«?»** que despliega su ayuda (plegada por defecto: las filas son compactas; los lectores de pantalla la siguen leyendo). Las etiquetas no repiten el nombre del grupo a la vista. Un único «Guardar ajustes» fijo abajo conserva lo editado al cambiar de pestaña y el menú marca con un punto las pestañas con cambios sin guardar. La pestaña queda en la URL (`#/configuracion?seccion=integraciones`). Un ajuste nuevo sin grupo cae en «Otros» y un test exige ubicarlo.

## [1.6.0] - 2026-10-28

### Added
- **Versión compilada con lanzadores de doble clic** (`pnpm release`): `dist-release/ai-services-dashboard-<versión>/` y su `.tar.gz` con el servidor empaquetado por esbuild (un `.mjs` por comando), la UI, las migraciones, los ejemplos y `package.json` + `package-lock.json` con las versiones exactas de lo que no se empaqueta: `better-sqlite3`, que es nativo y se compila para el Node de la máquina, y el SDK de Claude Code, que es propietario y no se redistribuye. En macOS: `iniciar.command` instala las dependencias la primera vez (`npm ci`, y de nuevo si cambia el Node), crea tu configuración desde los ejemplos sin pisar la existente, arranca y abre el navegador, o solo lo abre si ya corría. `detener.command` termina solo ese proceso, verificado por pidfile y comando. `instalar-inicio-automatico.command` y `quitar-inicio-automatico.command` agregan y quitan un LaunchAgent de tu usuario, armado con `plutil`. Los datos viven en `~/.ai-services-dashboard` (`AISD_HOME`), así actualizar no los toca.
- `apps/server/src/paths.ts`: la raíz de la app (`AISD_APP_DIR`) y la de los datos (`AISD_HOME`) en un solo lugar. Antes, ocho módulos deducían sus rutas del archivo que los contenía, y eso se rompe dentro de un bundle.

## [1.5.0] - 2026-10-28

### Added
- **Obsidian como cerebro central** (Configuración → «Obsidian: vault / carpeta / contexto», guía en `docs/INTEGRACIONES.md`): cada tarea se refleja en una nota `tarea-<título>.md` con las convenciones del vault (frontmatter con `fecha`, `estado` del vault y `estado_tablero`, `proyecto: [[proyecto-…]]`, `aisd_id`, `tags`; descripción y últimas ejecuciones con su resumen), más un índice `moc-tablero.md` por estado. Se actualiza por el feed de cambios, al arrancar y al configurarlo. Convive con lo que escribe la persona: solo reescribe su bloque marcado y el frontmatter, conserva lo de abajo, no mueve la nota al renombrar la tarea, solo toca archivos con su `aisd_id`, nunca borra, escribe de forma atómica y exige que la ruta sea un vault (`.obsidian`) sin salir por enlaces simbólicos. El texto de agentes y clientes MCP queda inerte (sin bloques de código ni HTML que un plugin pudiera ejecutar). Opcional: la nota `proyecto-<nombre>.md` del vault entra como contexto en el prompt de los agentes.
- Formato `carpeta` para los ajustes de texto (relativa, sin `..` ni carpetas ocultas).

## [1.4.0] - 2026-10-28

### Added
- **Servidor MCP del tablero** en `/mcp` (Streamable HTTP sin estado, mismo puerto; guía en `docs/INTEGRACIONES.md`): `listar_proyectos`, `listar_agentes`, `listar_tareas`, `ver_tarea`, `ver_ejecucion`, `estado_cola`, `crear_tarea` y `encolar_tarea`, para manejar el tablero desde Claude Code, un bot o la otra PC. Nada destructivo ni de configuración (ni claves, ni sesiones, ni modos de permiso: lo creado por MCP corre preguntando), todo por los mismos servicios y validaciones que la UI, y detrás de las mismas guardas (`Host`/`Origin`, y token desde fuera de esta máquina). Usa el SDK oficial `@modelcontextprotocol/sdk` (MIT).

## [1.3.0] - 2026-10-28

### Added
- **Avisos por webhook** (Configuración → «Avisos: webhook», guía en `docs/INTEGRACIONES.md`): un `POST` firmado con HMAC-SHA256 (`X-AISD-Firma` sobre `<X-AISD-Fecha>.<cuerpo>`, secreto en `data/.webhook-secret` 0600, `pnpm webhook` lo muestra y `--rotar` genera otro) cada vez que una tarea se crea o cambia de estado, con el resumen del último run al llegar a Revisión o Hecha. En orden, con 3 reintentos (1/5/25 s) ante 5xx/429/sin respuesta, sin seguir redirecciones, y con un tope de 200 pendientes; best-effort a propósito (la fuente de verdad es la base).
- **Feed de cambios**: un único lector que sondea la base (`tasks.listChangedSince`, en SQLite y PostgreSQL) y reparte los cambios de tareas a quien se suscriba (webhook, y el vault de Obsidian). Ve todo —UI, worker, tareas programadas, archivado automático— sin ganchos en cada servicio; relee un margen hacia atrás y detecta lo nuevo por huella del contenido, así no pierde dos cambios en el mismo milisegundo ni uno que commitea apenas tarde. Lo que ya existía al arrancar no se avisa.
- Ajustes de texto con formato validado (`url` / `ruta`).

## [1.2.1] - 2026-10-28

### Fixed
- `docs/ACCESO-REMOTO.md`: un ejemplo usaba un término que el chequeo de privacidad (con los términos locales) bloquea.

## [1.2.0] - 2026-10-28

### Added
- **Acceso desde otra máquina por WireGuard** (`REMOTE_ACCESS` + `ALLOWED_HOSTS`, guía en `docs/ACCESO-REMOTO.md`): apagado, todo sigue igual (solo `127.0.0.1`). Encendido, el servidor escucha en todas las interfaces pero filtra por la IP de origen del socket —solo las subredes IPv4 declaradas; el resto recibe 403— y fuera de loopback exige un token de 256 bits (`data/.access-token`, 0600, nunca en el log): `Authorization: Bearer` para MCP y scripts, o la pantalla de acceso de la UI, que deja una cookie `HttpOnly; SameSite=Strict`. Comparación en tiempo constante, bloqueo de la IP tras 10 intentos fallidos (15 min), y el `Host`/`Origin` remotos también tienen que estar declarados. `pnpm acceso` muestra el token; `--rotar` genera otro.
- **`pnpm seguridad`**: `pnpm audit` + gitleaks (todo el historial y el árbol, incluidos los archivos sin versionar) + semgrep (reglas generales, TypeScript, Node y GitHub Actions), en contenedores efímeros de solo lectura con versiones fijas. Los falsos positivos revisados quedan uno por uno (`.gitleaksignore` por huella, `nosemgrep` con motivo), nunca con un apagado general.

### Security
- El descifrado AES-256-GCM (contraseña de Postgres y claves de API) fija el largo del tag en 16 bytes: antes Node aceptaba tags truncados.
- Cambiar el host, el puerto o el usuario de Postgres exige volver a escribir la contraseña: antes se conservaba la guardada, y apuntar el host a una máquina ajena y tocar «Probar conexión» se la entregaba.
- El redactor tacha **todos** los secretos que conoce el servidor (las claves de todos los agentes, el token de acceso y la contraseña de Postgres) en eventos, resúmenes, permisos y diffs, no solo la clave del agente que corre.
- El mejorador de prompts no sigue redirecciones (un 307 de un servicio local reenviaba la descripción a donde dijera).
- Los chequeos de los CLIs (`--version`, listar modelos y sesiones) corren con el entorno de lista blanca de los runs, no con todo `process.env`, y `--version`/`models` en la carpeta temporal (no levantan el `opencode.json` de donde arrancó el dashboard).
- Las rutas de componentes no pueden ser la raíz del disco ni tener `..`.
- `.env.example` deja `ALLOWED_ORIGINS` comentado (con él puesto, cualquier otra app en el 5173 podía mandarle pedidos al tablero).
- Dependencias: `body-parser` 2.4.0 (DoS con cuerpos comprimidos, vía el SDK de MCP) y `esbuild` ≥ 0.25 en drizzle-kit, por `overrides`. pnpm endurecido: espera mínima de 7 días para versiones nuevas, sin bajas de procedencia (`trustPolicy: no-downgrade`) y sin dependencias transitivas desde git/URL; las excepciones van una por una y con motivo.
- CI: las actions van fijadas por SHA, no por tag.
- `redactSecrets` reemplaza los secretos conocidos de forma literal, sin armar una RegExp con ellos.

## [1.1.0] - 2026-10-28

### Added
- **Versionado x.y.z automático**: `pnpm version:patch|minor|major` sube la versión de todos los `package.json` a la vez y cierra `[Unreleased]` del CHANGELOG con la fecha (se niega si está vacío o si el árbol ya está desalineado); `pnpm verify` incluye `scripts/version.mjs --check`, que falla si algún `package.json` o la última versión del CHANGELOG no coinciden. x = mayor, y = funcionalidades nuevas, z = parches.
- **Cargar las claves de API desde la pantalla Agentes**: campo opcional dentro de *Editar* de cada agente con clave (la de la API en Claude/Codex, y las de DeepSeek, Gemini, Grok…), visible solo al escribirla por primera vez, con *Quitar clave guardada*; la tarjeta muestra un chip «API configurada» / «Sin API configurada» en vez de mensajes con el nombre de la variable. Se guardan cifradas (AES-256-GCM, `data/agent-keys.json` 0600, con la clave local de `data/.dbkey`), se aplican sin reiniciar sobre una copia del entorno (no `process.env`), pisan a la de `.env` y nunca se devuelven por la API ni se registran. No deja quitar la clave de un agente que apunta a la API si no queda otra.
- **CLI y API a la vez para Claude y Codex**, con un interruptor en la pantalla Agentes: `agents.json` admite un bloque `api` (`envKey` y `modelos` propios) junto a `auth` (la conexión CLI) y `conexion` (`"cli"`/`"api"`) elige a cuál apunta el agente; el cambio se persiste. El agente recibe solo la variable de la conexión activa, el interruptor se niega a apuntar a la API si la variable falta (caería en silencio a la suscripción), y los modelos sugeridos y el autocompletado del campo *Modelo* de la tarea siguen a la conexión activa (el selector de agente marca CLI/API cuando hay ambas).
- **Gemini (API) en la configuración de agentes**, solo por clave: entrada en `agents.example.json` vía el runner OpenCode sobre la API OpenAI-compatible de Gemini (`baseURL: https://generativelanguage.googleapis.com/v1beta/openai/`, clave en `GEMINI_API_KEY`), documentada en `docs/AGENTES.md` y `.env.example`. El login por suscripción (Google AI Pro/Ultra) y el de Grok Build quedan sin soporte a propósito hasta que sus CLIs se estabilicen.
- **Grok (xAI) en la configuración de agentes**: entrada lista en `agents.example.json` vía el runner OpenCode (la API de xAI es OpenAI-compatible: `provider: "xai"`, `baseURL: https://api.x.ai/v1`, clave en `XAI_API_KEY`). Documentado en `docs/AGENTES.md` (los ids de modelo cambian seguido: confirmarlos en docs.x.ai y editarlos desde la pantalla Agentes) y en `.env.example`; `pnpm diagnostico` lo chequea como a los demás.
- **PostgreSQL como motor alternativo, con módulo de migración** (pestaña «Base de datos»): el dashboard puede correr sobre SQLite (como siempre) o sobre un PostgreSQL propio (p. ej. un servidor accesible por WireGuard). La capa de datos ahora es doble —un espejo completo de esquema y repos en dialecto PG (`src/db/pg/`, migraciones en `drizzle-pg/`)— validado por la MISMA suite de contratos corriendo contra un Postgres real (72 tests por motor; con `PG_TEST_URL` presente, si no se omiten). El módulo administra todo: **conexión** (host/puerto/base/usuario/SSL, con la contraseña **cifrada** con AES-256-GCM usando una clave local `data/.dbkey` 0600 — cifrado y no hash: el servidor necesita la contraseña para conectarse; jamás se guarda ni viaja en claro), **probar conexión** (versión del servidor y migraciones aplicadas, con errores accionables: VPN caída, base inexistente, credenciales), **migrar esquema** sobre la base ya creada, **trasladar datos en ambos sentidos** (SQLite ↔ PG, tabla por tabla en orden de claves foráneas, por lotes, dentro de una transacción del destino y verificando conteos; destino con datos exige «reemplazar» con confirmación; con runs activos se rechaza; ida y vuelta probada campo por campo), y **elegir el motor** (se escribe en `data/db.json` y se aplica al reiniciar: cambiar de base con el worker vivo no es seguro). Si Postgres no responde al arrancar, el servidor lo dice con instrucciones para volver a SQLite.
- **Archivo de tareas** (nueva pestaña): las tareas hechas se archivan — salen del tablero y quedan consultables en el módulo Archivo, con búsqueda por título/descripción (en la base, con índice y paginado: no se carga todo), filtro por proyecto y «Desarchivar» (vuelve al tablero en Hecha). Se archiva **a mano** (acción «Archivar» en la tarjeta hecha, o «Archivar todo» en la columna Hecha) o **solo** tras N días sin tocar (ajuste «Archivar tareas hechas», por defecto 30; 0 = solo manual; corre junto a la poda de retención). Una archivada no se edita ni se mueve (primero se desarchiva), y el tablero y la cola nunca las ven. Migración 0007 (`tasks.archivada_at` + índice). API: `POST /tasks/:id/archive|unarchive`, `POST /tasks/archive-done`, `GET /archive`.
- **Módulo «Proyectos»** (nueva pestaña): alta, edición y baja de **dominios, proyectos y componentes** desde la interfaz, manteniendo `seeds.json` y la base en sincronía (antes solo se podían cambiar editando el archivo a mano y reiniciando). Los cambios se aplican al instante — sin reiniciar — y el archivo se reescribe de forma atómica conservando el orden de lo que ya tenías; un archivo con JSON roto no se pisa, uno ausente se arma desde la base, y uno desfasado por ediciones manuales se regenera desde la base en vez de fallar. Altas y ediciones escriben primero la base y luego el archivo; las bajas primero el archivo y luego la base (un reinicio nunca «resucita» lo borrado). Renombrar conserva la identidad: las tareas, vínculos y ejecuciones siguen donde estaban. Reglas: nombres únicos por nivel, colores `#RRGGBB`, rutas absolutas y sin caracteres de control, y la lista marca «⚠ no existe» en las carpetas ausentes (un volumen desmontado es un aviso, no un error). Borrar un componente lo quita de las tareas que lo mencionaban (si no, editarlas fallaría con un id fantasma); borrar un proyecto dice antes el alcance exacto (componentes, tareas con sus ejecuciones, vínculos) y se rechaza con tareas en cola o ejecutándose; un dominio solo se borra vacío y nunca el último (el archivo exige uno). API: `GET /catalog`, `POST|PATCH|DELETE /domains`, `/projects`, `/components`.
- **Mejorar prompt con un modelo local**: el botón «Mejorar prompt» (en Nueva/Editar tarea) convierte la descripción en un prompt estructurado usando un servidor local OpenAI-compatible — LM Studio (`http://127.0.0.1:1234`, el valor por defecto), Ollama (`http://127.0.0.1:11434`) o llama.cpp; URL y modelo se configuran en Configuración (dos ajustes nuevos de tipo texto). Se guardan **ambos textos** (`prompt_mejorado`, migración 0006): el original se conserva y la mejora **siempre se regenera desde él**, así usarla varias veces no degrada el prompt. El mejorado es editable, se puede quitar, y es lo que recibe el agente al ejecutar (`{{descripcion}}` en las plantillas de rol); el detalle de la tarea muestra los dos. Solo se aceptan direcciones locales (la descripción nunca sale de la máquina), la instrucción al modelo prohíbe inventar requisitos, se descarta el razonamiento `<think>…</think>` de los modelos locales, y si el servidor no responde el error lo dice con instrucciones (HTTP 502) sin tocar lo escrito.
- **Arrastrar tareas entre columnas** del tablero: soltar una tarjeta en otra columna equivale a pedir esa transición desde el menú — exactamente las mismas permitidas, ni una más. Mientras se arrastra, las columnas válidas se resaltan y las demás se atenúan; las acciones destructivas piden la misma confirmación, y soltar en «Encolada» pasa por el mismo flujo de encolado (incluida la pregunta por las relacionadas). Una tarjeta en ejecución no se arrastra.
- **Modo de permisos por paso** (`permisos`): manual (preguntar, lo de siempre), **automático** (todo permitido, sin preguntar), **planificar** (solo lee y entrega un plan) y **edición** (acepta ediciones; el resto pregunta). Cada agente declara qué modos implementa de verdad (`modosPermiso`); en v1 solo Claude, mapeados a los permission modes del SDK (default/bypassPermissions/plan/acceptEdits). El selector aparece en la tarea (y en cada paso del pipeline) solo para agentes que lo declaran, y el servidor valida el modo contra el agente. Sin aprobaciones interactivas, planificar y edición deniegan lo no pre-aprobado en vez de colgarse.
- **Relaciones entre tareas** (dependencias): se seleccionan 2+ tarjetas y «Relacionar» deja definir el orden (↑/↓). Las relacionadas **encoladas a la vez se ejecutan una por una, en su orden** (aunque sean de proyectos distintos y sin importar en qué orden se encolaron); una sola encolada corre sin esperar a las demás. Al encolar una que tiene compañeras sin encolar, se pregunta si va el grupo entero (en su orden) o solo esa. La tarjeta muestra ⛓ posición/total, el detalle permite quitarla de la relación, y la espera se explica en la cola («espera a una relacionada»), sin retener el FIFO de su proyecto.
- **Tareas programadas** (`programadaAt`): «Programar para» en la tarea. En Lista, el worker la **encola solo** al llegar la hora (si no se puede encolar, se le quita la hora y se registra el motivo: nada de reintentos en bucle); encolada antes de hora, espera «programada» sin frenar a las demás tareas del proyecto. La tarjeta muestra 🕒 con la hora («hoy 22:30», «mañana 03:00»), en hora local.
- **Gestión de sesiones** desde la pestaña Sesiones, en el menú (⋯) de cada tarjeta:
  - **Renombrar** y **Eliminar** cuando el agente ofrece una vía sancionada (capacidades `renombrarSesion` / `eliminarSesion`; en v1 solo Claude, vía `renameSession`/`deleteSession` del SDK — el título renombrado también se ve desde su CLI). Eliminar pide confirmación, es irreversible, y desactiva los vínculos de la sesión para no dejar el despacho apuntando a una sesión borrada. Ninguna de las dos se permite sobre una sesión abierta en otro proceso ni ejecutando una tarea del dashboard.
  - **Archivar/Desarchivar** para cualquier agente: es una marca local del dashboard (tabla `session_archive`, migración 0004) que oculta la sesión de la lista sin tocar sus archivos; el botón «Archivadas (n)» las vuelve a mostrar.
  - API: `PATCH /api/v1/sessions/:agentId/:sessionRef` (`titulo` y/o `archivada`) y `DELETE /api/v1/sessions/:agentId/:sessionRef`.
- **Vista «Respuesta» en la consola**: la respuesta final del agente, renderizada como Markdown legible (títulos, listas anidadas, código, tablas, citas, enlaces http(s)) en vez del chorro de eventos. Al abrir un run terminado se muestra directo; mientras corre se ve el proceso y la pestaña se habilita cuando llega el `fin` (sin robar la vista). El render construye elementos de React — el texto del agente **jamás** se interpreta como HTML — y los enlaces que no son http(s) quedan como texto.
- Sesiones: el selector para vincular una sesión a un proyecto ahora es un **buscador** (se escribe y filtra ignorando mayúsculas y acentos, por nombre de proyecto y por dominio): con decenas de proyectos el desplegable plano era inusable. Elegir una opción vincula al instante (desvincular sigue siendo la ✕ del chip) — útil para las sesiones de un directorio padre, que pueden vincularse a varios proyectos. Teclado completo (↓/↑/Enter/Escape) y un Enter suelto no vincula nada. La lista **no se cierra sola** al elegir: se queda abierta con el texto buscado para elegir varios proyectos seguidos, y solo se cierra con Escape o al salir del campo (el campo tampoco se deshabilita mientras se guarda, porque perdería el foco).

### Changed
- Nueva tarea / Editar tarea: todos los selectores (Proyecto, Agente, Rol, Modelo, Esfuerzo, Sesión destino y los de cada paso del pipeline) usan el mismo buscador en **modo selector**: cerrado muestra el nombre de la opción elegida y la lista se cierra al elegir; abierto arranca con la lista completa, sin filtrar por ese nombre. Escape con la lista abierta cierra la lista, no el modal (no se pierde el formulario). El modal es más ancho (`max-w-5xl`) y Agente/Rol/Modelo/Esfuerzo van en 4 columnas en pantallas grandes.

### Fixed
- Al llegar al final de la pestaña **Agentes**, la página entera seguía scrolleando y dejaba un bloque oscuro vacío que no existía en el DOM. Causa: un `sr-only` (texto «sí/no» para lectores de pantalla) dentro del panel con scroll es `position: absolute`; sin un contenedor posicionado propio se escapaba del recorte del panel, quedaba en su posición natural al final de la lista y alargaba el documento (1519 px en una ventana de 720). Ahora `#root` es el contenedor posicionado y recorta lo que se escape, y la página nunca scrollea (cada panel scrollea por dentro). Medido en un navegador real en las 7 pantallas: el documento mide lo mismo que la ventana en todas, y los paneles internos siguen funcionando.
- Editar tarea ya no deja cambiar el proyecto (campo y dominios deshabilitados, con nota): el servidor nunca lo aceptó, y al intentarlo el formulario mandaba los componentes del proyecto anterior y el guardado fallaba con «Componentes que no pertenecen al proyecto: …».

## [1.0.0] - 2026-10-22

Primera versión estable. Cierra el checklist de release (F9).

### Added
- **Informes de consumo** por dominio → proyecto → agente (ejecuciones, costo, tokens, tiempo, permisos denegados) con rangos Hoy / 7 / 30 días / Todo. El costo en USD solo suma los runs que lo informaron: “—” significa *no se sabe*, y “(parcial)” avisa cuando solo algunos lo informaron. Consulta agregada en una sola pasada (`usageSummary`).
- **Exportación de runs** a CSV y JSON (`GET /export/runs`) con nombres de dominio, proyecto, tarea y rol. El CSV neutraliza las celdas que una hoja de cálculo ejecutaría como fórmula (`=`, `+`, `-`, `@`), lleva BOM UTF-8 y acota los textos largos; la descarga sale con `content-disposition: attachment` y `nosniff`.
- **Copias de seguridad**: `pnpm backup [carpeta] [--keep N]` usa la API de backup en línea de SQLite (consistente con el servidor corriendo), nunca pisa una copia y conserva las N más recientes tocando solo sus propios archivos.
- **Modo de producción**: `pnpm build && pnpm start` sirve la UI compilada desde el mismo origen que la API, con fallback de rutas de la app, assets inmutables, dotfiles denegados y sin salir de la carpeta (`..`, `%2e%2e`, doble codificación). Sin carpeta compilada el servidor sigue siendo solo API.
- **Cabeceras de seguridad en toda respuesta**: `X-Frame-Options: DENY` y `frame-ancestors 'none'` (una página ajena ya no puede enmarcar la UI para llevarte a hacer clic en “Permitir”), `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP, y una CSP estricta (`script-src 'self'`) en el HTML. Verificado en un navegador real: sin violaciones de CSP y el iframe queda bloqueado.
- **Revisión de privacidad** (`scripts/check-privacy.mjs`, parte de `pnpm verify`): rutas de home, IPs privadas, emails, claves y los nombres de tus proyectos tomados de tu `seeds.json` local, de modo que el repo público no necesita nombrar nada sensible para protegerlo. **Auditoría de licencias** (`scripts/check-licenses.mjs`): lee el `package.json` de cada paquete instalado (`pnpm licenses` omite en silencio los de licencia no estándar), separa producción de desarrollo y exige que toda excepción esté justificada; genera `THIRD_PARTY_NOTICES.md`.
- `scripts/export-public.sh`: exporta el árbol actual como un repositorio nuevo de **un solo commit** (el historial puede conservar datos ya borrados del árbol) y lo vuelve a verificar con tus términos locales.
- **Integración simple para cualquiera**: `pnpm configurar` crea `.env`, `agents.json` y `seeds.json` desde los ejemplos sin pisar nada; `pnpm diagnostico` diagnostica Node, archivos, puerto, UI compilada y cada agente (binario, versión, variable de clave) con los **comandos exactos** de instalación y de inicio de sesión de cada uno; `docs/AGENTES.md` documenta Claude (incluido el SDK propietario, que se descarga de npm y no se redistribuye), Codex, Qwen Code y OpenCode (DeepSeek, Ollama y cualquier proveedor OpenAI-compatible), diciendo qué está verificado y qué no. Los archivos de ejemplo se validan con los parsers reales en las pruebas; `.env.example` documenta toda clave que un agente pueda declarar. CI de GitHub (`pnpm verify` + `pnpm build`).
- `SECURITY.md` (modelo de amenazas y límites conocidos), `CONTRIBUTING.md`, README completo con la matriz de agentes, y `THIRD_PARTY_NOTICES.md`.

### Security
Revisión adversarial independiente previa al release; todo lo confirmado se corrigió y cada arreglo tiene una prueba que falla sin él:
- **Alta — ejecución de código a través del repositorio.** El servidor corría `git add -A` sobre repos que un agente puede modificar: un agente con solo `Write` podía dejar un `core.fsmonitor`, un filtro `clean` (`.gitattributes` + `.git/config`) o un hook y lograr que **el propio servidor** ejecutara un comando arbitrario, sin pasar por ninguna aprobación. Ahora la foto del árbol no usa `git add`: lista los archivos, calcula los blobs con `hash-object --no-filters`, arma un índice temporal a mano (los enlaces simbólicos se versionan como enlaces y no se siguen) y toda invocación de git anula `fsmonitor`, `hooksPath` y la configuración global/del sistema.
- El resumen y el error finales de un run (que incluyen hasta 2 KB de stderr de un CLI) ahora pasan por el redactor antes de guardarse y de viajar al paso siguiente.
- El diff mostrado y el que se inserta en el prompt del paso siguiente se redacta y se acota por línea; los archivos que parecen secretos (`.env*`, claves, `.npmrc`…) no entran en la foto ni en el diff. El redactor cubre además tokens de grano fino de GitHub, Stripe, Slack y claves privadas PEM.
- Modelo, esfuerzo y sesión no pueden empezar con `-` (un modelo `--yolo` se habría leído como una opción del CLI): se valida en la API, en los servicios y en cada adaptador.
- Tope de 20 solicitudes de permiso pendientes por run, catch-up del WebSocket por páginas, `limit` por defecto en los eventos y cierre del socket registrado antes del primer `await` (sin suscripciones colgadas).
- **Límite documentado, no corregido a propósito:** no hay autenticación de la API frente a otros procesos del mismo usuario. Un token en un archivo o cookie lo puede leer cualquier proceso de ese usuario —incluido un agente con `Bash`—, así que sería teatro; la política de permisos **no es un sandbox** frente a un agente con shell (ver `SECURITY.md`).

### Changed
- La versión sale del `package.json` raíz (antes estaba duplicada en el código y se desalineó); una prueba exige que todos los paquetes y el CHANGELOG coincidan.
- Los fixtures y ejemplos usan nombres genéricos; ningún dato laboral ni personal queda en lo versionado.

### Notes
- Siguen **sin verificarse contra los CLIs reales** (no hay binarios en la máquina de desarrollo): Codex, Qwen Code y OpenCode. Los scripts `pnpm e2e:codex|qwen|opencode` lo hacen cuando los tengas instalados.

## [0.7.0] - 2026-10-22

### Added
- F8 — **Permisos interactivos.** Cuando Claude quiere usar una herramienta que ninguna política auto-aprueba, el dashboard deja constancia (tabla `approvals`, migración `0003`: hora de pedido, vencimiento y motivo), muestra un **diálogo de aprobación** y el agente espera la respuesta. Reglas: denegada o vencida ⇒ el agente recibe *deny* y **el run continúa**, se cuenta en `runs.denegaciones` y la tarea termina en Revisión en vez de Hecha; vence sola tras `aprobacionExpiraSeg`; cancelar o terminar el run, apagar el servidor o un crash dejan toda solicitud pendiente en `expirado` (el agente nunca queda colgado y cancelar no cuenta como denegación). Soporta varias solicitudes simultáneas por run. Si no se puede ni registrar una solicitud, la respuesta es denegar.
- Ajuste `aprobacionInteractiva` (activado por defecto): apagado, lo no aprobado se deniega de plano (útil para colas sin supervisión).
- Endpoints `GET /approvals`, `POST /approvals/:id/decision` (409 si ya estaba resuelta o venció) y `GET /runs/:id/approvals`.
- UI: diálogo con quién pide qué, en qué tarea y proyecto, la entrada completa, cuenta regresiva y motivo opcional al denegar; "Decidir después" (o Escape) lo oculta sin decidir y deja un aviso en la barra lateral. **El foco inicial va a un texto neutro y "Denegar" es la primera acción**: un Enter o un espacio al azar mientras se escribe en otro lado no concede nada. Lo que escribió el agente se muestra siempre como texto. La consola del run muestra cada pedido y su resolución.
- Lo que se guarda y se muestra de la entrada de una herramienta pasa por el redactor de secretos y se acota a 20.000 caracteres.
- `pnpm e2e:permisos`: cuatro escenarios con Claude real (permitir, denegar, vencer en 5 s, cancelar con un permiso pendiente), 19 verificaciones.

### Fixed
- Pedidos de permiso que dos solicitudes simultáneas ordenaban de forma arbitraria dentro del mismo milisegundo: la lista no promete orden entre ellas (las pruebas ya no lo asumen).

## [0.6.0] - 2026-10-22

### Added
- F7 — **Pipelines multi-agente.** Una tarea puede tener hasta 10 pasos (`pasos`, además del atajo `paso`), cada uno con su agente, rol, modelo y esfuerzo; el paso N+1 arranca cuando el N termina bien. Entre pasos la tarea vuelve a `encolada` **conservando su lugar en el FIFO** (si pasara al final, otra tarea del proyecto podría colarse y tocar el árbol de trabajo en medio del handoff).
- **Handoff con diff real**: antes de cada run se fotografía el árbol de trabajo de los repositorios de los componentes declarados (o de todos los del proyecto) con un índice temporal —sin tocar el índice, las ramas ni crear commits—, y al terminar se calcula el diff contra esa foto, en streaming a un archivo (`diff.patch`) más un resumen (`changes.json`) en `<carpeta de la base>/runs/<runId>/`. Se mide ANTES de soltar el candado del proyecto, así que es exactamente lo que hizo ese run (no el trabajo previo sin commitear). El paso siguiente recibe el resumen, los archivos tocados y las primeras N líneas del diff (ajuste `handoffMaxLineas`, 400 por defecto) con la ruta del diff completo. Una plantilla de rol que no usa `{{handoff}}` lo recibe igual, al final del prompt.
- **Reintento desde Revisión/Fallida** reanuda en el primer paso que no terminó bien (los `ok` no se repiten y el handoff original se conserva). Cancelar, fallar, agotar el tiempo, una denegación de permisos o una caída del servidor dejan los pasos restantes en `saltado` y la tarea en Revisión/Fallida.
- **Plantillas de rol editables** (`PUT /roles/:rol`, pantalla Configuración): editar, restaurar la inicial y crear roles nuevos.
- `GET /runs/:id/changes` y panel **Cambios** en la consola (archivos, líneas, diff como texto; nunca como HTML). El tablero y la consola muestran "paso k/n".
- UI: editor de pipeline en la tarea (agregar, reordenar, quitar pasos; al cambiar el agente de un paso se reinician su modelo y esfuerzo).
- `pnpm e2e:pipeline`: dos pasos reales de Claude sobre un repo git, con diff de 600 líneas recortado a 50; el paso 2 repite la ruta del diff completo que aparece en su prompt (prueba de que el handoff truncado le llegó).

### Changed
- La poda por retención también borra el diff en disco de los runs eliminados.
- `BoardCard.pasos` lleva la configuración completa de cada paso; `paso` sigue siendo el actual (el primero no terminado).

## [0.5.0] - 2026-10-22

### Added
- F6 — **Runner OpenCode** (`tipo: "opencode"`): `opencode run --format json`, modelo como `proveedor/modelo`, sesiones desde `opencode session list`. La configuración del run viaja por la variable `OPENCODE_CONFIG_CONTENT` (no se escribe ningún archivo ni se toca el `opencode.json` del usuario): incluye el bloque del proveedor y **permisos explícitos derivados de la política** (lo no aprobado se deniega). OpenCode no emite un evento de resultado, así que el `fin` se construye al salir el proceso (éxito = código 0, sin error informado y sin cortar a mitad de un paso).
- **Sumar un proveedor OpenAI-compatible sin tocar código**: un agente en `agents.json` (`runner.provider`, `baseURL`, `modelos`, `auth.envKey`) alcanza; el bloque se sintetiza y se completa con los modelos declarados. `opencode.json` (opcional, `OPENCODE_CONFIG_FILE`) se valida al arrancar y **rechaza claves de API escritas como valor** (solo `{env:NOMBRE}`). Probado de punta a punta con un proveedor inventado (Mistral): se le pasa solo su clave y nunca aparece en la configuración inyectada.
- **Pantalla Agentes**: estado real de cada agente (binario y proveedor), versión, capacidades, si falta su variable de clave (nunca su valor), botón Chequear / Chequear todos, **descubrimiento de modelos** (`<baseURL>/models` para Ollama/LM Studio/vLLM; `opencode models <proveedor>` para los de fábrica) con aviso de discrepancias y "Agregar a los sugeridos", y edición en caliente de nombre, modelos y rol por defecto (se guarda en `agents.json` de forma atómica y revalidada; el binario y las credenciales no se editan desde la UI a propósito). Chequeo inicial en segundo plano al arrancar; el último resultado se persiste (`agent_state`).
- Endpoints `POST /agents/probe`, `PATCH /agents/:id`; `GET /agents` y `POST /agents/:id/probe` devuelven la vista completa.
- `pnpm e2e:opencode` (DeepSeek, Ollama u otro proveedor; se salta con aviso si no hay binario).

### Changed
- Un `probe` que lanza una excepción ya no produce un 500: queda registrado como agente no disponible, con un mensaje genérico (el detalle va al log del servidor).

### Notes
- **Sin verificar contra un OpenCode real** (no está instalado aquí): flags y formato de eventos siguen la documentación. `resume` figura `no-verificado`; no se informa costo en USD (un proveedor propio o local puede reportar 0, y un tope en dólares no sería confiable).

## [0.4.0] - 2026-10-22

### Added
- F5 — Adaptadores de **Codex CLI** y **Qwen Code**, sobre una base común de proceso (`dispatchCli`): el hijo corre en su propio grupo de procesos (cancelar mata también a las herramientas que lanzó), cancelación SIGINT → gracia → SIGKILL, tiempo máximo, un único `fin` por run, y el motivo del fallo (stderr o error informado por el CLI) en el mensaje. El prompt de Codex viaja por stdin y el de Qwen como `--prompt=<texto>`: un prompt que empiece con `-` nunca se lee como flag.
- Codex: `codex exec --json` / `exec resume <id>`, esfuerzo por `-c model_reasoning_effort`, sandbox derivado de la política de permisos (solo lectura salvo que se pre-aprueben herramientas que escriben), y **listado de sesiones desde `~/.codex/sessions`** (verificado contra los archivos reales de la máquina). Qwen: `-o stream-json`, `--resume`, modo de aprobación derivado de la política, sesiones desde `~/.qwen/projects/<cwd>/chats`.
- Capacidad `fork` en el contrato de adaptadores. El servidor y la UI ya no ofrecen ni aceptan **fork** ni **presupuesto en USD** para agentes que no los soportan (antes se habrían ignorado en silencio).
- Pruebas con "binarios" simulados que son procesos reales (señales, stdio y códigos de salida de verdad) y una prueba de motor completo que corre **la misma tarea en Codex y Qwen cambiando solo el selector**. Scripts `pnpm e2e:codex` / `pnpm e2e:qwen` contra los CLIs reales (se saltan con aviso si no están instalados).

### Notes
- **Sin verificar contra un CLI real**: en esta máquina no hay `codex` ni `qwen` instalados, así que flags y formato de eventos siguen la documentación y no se han ejecutado contra los binarios. Las capacidades `resume` de ambos figuran como `no-verificado` hasta correr los E2E reales.

## [0.3.0] - 2026-10-22

### Added
- F4 — Cola, resiliencia y ajustes. **Planificador de cola puro** (`planQueue`): FIFO estricto por proyecto, lock de proyecto (nunca dos runs en un proyecto, aunque sean agentes distintos), lock de sesión (varios proyectos pueden compartir una sesión de grupo), paralelismo global y pausa; la misma lógica arranca runs y explica por qué espera cada tarea. **Worker** que lee la cola desde la base de datos (sin cola en memoria: tras un reinicio se retoma sola), con despertares por evento y sondeo de respaldo. **Ejecutor** con transición atómica tarea→ejecutando/paso→corriendo/run creado, presupuesto genérico por tarea (cancela al exceder el costo informado, aunque el agente no tenga tope nativo) y mapeo de resultados a estados (cancelado o tiempo excedido → Revisión). El despacho directo pasa por el mismo motor y respeta los mismos candados.
- **Detección real de sesiones abiertas en otras terminales** (`~/.claude/sessions`), verificando pid vivo y hora de inicio del proceso contra la reutilización de pids. Una sesión abierta bloquea el despacho (intercalaría turnos).
- **Ejecutar en una copia (fork)**: hereda el contexto de la sesión y escribe en una sesión nueva sin tocar la original; se puede activar sobre una tarea ya encolada y bloqueada. Migración `0002` (`task_steps.fork`).
- Ajustes tipados con límites (paralelismo, tiempo máximo por run, **presupuesto diario de tiempo de ejecución**, retención, expiración de aprobaciones, pausa) y su formulario, que se arma solo a partir de las definiciones del servidor. Retención: poda de runs terminados viejos con sus eventos, conservando las tareas.
- UI: panel de **Cola** (qué corre, qué espera y por qué, medidor del presupuesto diario, pausar/reanudar, fork), motivo de espera en las tarjetas del tablero, marca de sesión ocupada en Sesiones, opción de fork en el modal de tarea.
- Endpoints `/queue`, `/queue/pause`, `/queue/resume`, `/settings`, `/tasks/:id/fork`.
- Prueba de recuperación con un **proceso real muerto con `kill -9`** (`crash.test.ts`) y E2E real ampliado con fork y cola (25 verificaciones).

### Fixed
- La recuperación tras un crash dejaba el PASO en `corriendo`, y como la máquina de estados no permite `corriendo → pendiente` la tarea no podía reanudarse jamás. Ahora la recuperación también cierra el paso.
- Pedir fork sin ninguna sesión que copiar no vinculaba la sesión nueva al proyecto.
- El detector de sesiones rechazaba todas las sesiones vivas: Claude Code registra la hora de inicio del proceso en UTC y `ps` informa hora local (descubierto contra la máquina real, no por los tests unitarios).

## [0.2.0] - 2026-10-22

### Added
- F3 — Tablero y sesiones. **Tablero kanban** con los estados del flujo (la columna Fallida aparece solo cuando tiene tareas), filtros por dominio y búsqueda sin distinguir acentos, selección múltiple y **encolado en lote** con resultado por tarea, menú de acciones por tarjeta con confirmación al descartar avance, panel de detalle (descripción, pasos, ejecuciones) y modal de nueva tarea / edición con validación, componentes afectados, sesión destino, esfuerzo y presupuesto. **Pantalla de Sesiones** que agrupa por dominio (por vínculo explícito o por contención de rutas, insensible a mayúsculas por el rename `interno`→`Interno`) y permite vincular/desvincular sesiones a proyectos. **Configuración** con políticas de permisos (alta, edición, borrado). Shell con navegación por hash y estado del servidor.
- Backend: `TaskService` (creación, edición, transiciones permitidas a una persona, encolado en lote, tablero sin N+1), `SessionService`, `PolicyService`, resolución de destino de ejecución (`resolveTarget`: sesión elegida > vínculo > componente), endpoints `/board`, `/tasks`, `/tasks/:id/transition`, `/tasks/enqueue`, `/bindings`, `/policies`, `/roles`.
- Migración `0001`: `tasks.component_ids`. Las tareas existentes sobreviven con valor por defecto (probado con la migración real, no sintética).
- Reabrir una tarea ejecutada (`→ Lista`) recrea sus pasos pendientes; reanudar desde Revisión/Fallida (`→ Encolada`) los conserva.
- DTO compartidos servidor/UI en `core` (`BoardCard`, `SessionView`) y `SessionInfo.rama`.

### Fixed
- Títulos invisibles en la UI: un token `--color-base` convertía `text-base` de Tailwind en un *color* igual al fondo. Renombrado a `--color-canvas` y agregado un test que impide cualquier token de color con nombre de utilidad de texto.
- Una sesión de la raíz que abarca varios dominios caía en el dominio con más proyectos; ahora queda en "General".
- Los botones de guardar del modal quedaban fuera de pantalla: el pie ahora está fijo.
- Elegir un proyecto bloqueaba el cambio hacia un proyecto de otro dominio (filtro pegajoso).
- Los filtros de dominio salían en orden alfabético en vez del orden definido.

## [0.1.0] - 2026-10-22

### Added
- F2 — Slice vertical con Claude Code: adaptador sobre el Agent SDK (probe, listSessions, dispatch con stream normalizado, cancelación en dos tiempos, continuación de sesiones); servidor Fastify con REST + WebSocket de catch-up sin huecos ni duplicados; `RunService` (despacho directo, ciclo de estados de tarea y run, vínculo automático de sesión nueva, redacción de secretos, recuperación de runs huérfanos al arrancar); política de auto-aprobación de herramientas; entorno de agente construido desde cero; UI mínima (despacho + consola en vivo con reconexión); prueba de aceptación real `pnpm e2e:claude`.
- Guarda de `Host`/`Origin` contra CSRF y DNS-rebinding en HTTP y WebSocket (`ALLOWED_ORIGINS`).
- El evento `inicio` informa la `credencial` del run (`none` = suscripción), para verificar la facturación.
- Validación de configuración: `modo: "suscripcion"` no admite `envKey`; campo opcional `ejecutable` por agente.

### Added (anteriores)
- F1 — Dominio y persistencia: tres máquinas de estado (tareas, runs, pasos) más aprobaciones en `core`; puertos de repositorios y del contrato `AgentAdapter`; esquema Drizzle con helpers de columna por dialecto y migración inicial; `UnitOfWork` con aislamiento transaccional real sobre un driver síncrono (exclusión mutua + `AsyncLocalStorage`); repositorios SQLite; runner de migraciones con backup previo (`VACUUM INTO`) y `schemaVersion`; seeds idempotentes; esquemas Zod de `agents.json` y `seeds.json` (claves desconocidas rechazadas, `envKey` solo acepta nombres de variable); plantillas de rol iniciales; ejemplos `agents.example.json`, `seeds.example.json`, `opencode.example.json`; suite de contrato de repositorios independiente del motor.
- Repos de `approvals` y `agent_state`: el esquema y las tablas existen, los repositorios llegan con F8 (`approvals`) y F6 (`agent_state`, junto a la pantalla Agentes).
- F0 — Fundaciones: monorepo pnpm (`packages/core`, `packages/adapters`, `apps/server`), TypeScript estricto, ESLint, Vitest, gate `pnpm verify`, licencia MIT, chequeo de puerto libre al arrancar (`127.0.0.1:8040`).
