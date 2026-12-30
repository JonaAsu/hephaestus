# Hephaestus

**Español** · [English](README.en.md)

Tablero **local** para cargar tareas, categorizarlas por dominio y proyecto, y despacharlas a agentes de IA de código —Claude Code, Codex, Qwen Code y cualquier proveedor OpenAI-compatible vía OpenCode—, solos o encadenados en un pipeline. Todo corre en tu máquina; nada sale salvo lo que cada agente ya enviaría a su proveedor.

> **Estado.** Claude Code y Codex (0.166, con el login de ChatGPT) están verificados de punta a punta con ejecuciones reales. De OpenCode (2.2.5) están verificados los permisos, el proveedor y el esfuerzo; el resto de OpenCode y Qwen Code completo se probaron solo con binarios simulados (ver la [matriz de agentes](#agentes)). Leé [SECURITY.md](SECURITY.md) antes de usarlo: ejecuta agentes sobre tus repositorios.

![Tablero con tareas de tres proyectos repartidas en las siete columnas, de Backlog a Fallida](docs/capturas/tablero.png)

<sub>Las capturas de esta página usan proyectos, tareas y consumos de ejemplo.</sub>

## Qué hace

- **Tablero kanban** (Backlog → Lista → Encolada → Ejecutando → Revisión → Hecha / Fallida) o listado, con filtros por dominio y proyecto, arrastre, selección múltiple y encolado en lote. Las tareas se pueden programar, relacionar para que corran en orden y [repetir cada tantos días](#más-opciones-de-una-tarea).
- **Cola con candados**: un proyecto nunca corre dos runs a la vez, orden FIFO por proyecto, paralelismo configurable entre proyectos y presupuesto diario de tiempo. Sobrevive a reinicios.
- **Pipelines multi-agente**: hasta 10 pasos por tarea, cada uno con su agente, rol, modelo y esfuerzo; cada paso recibe el resumen, los archivos tocados y el diff del anterior. Con **pasos de verificación** que corren tus tests y **revisores con veredicto**: lo que falla vuelve solo al agente para que lo corrija.
- **Permisos interactivos**: lo que ninguna política aprueba se te pregunta mientras el agente espera; si no respondés, se deniega solo.
- **Revisión de cambios** (opcional, por tarea): si la tarea cambió archivos, termina en Revisión con el diff de cada run por archivo; la aprobás o pedís cambios, y el mismo agente los hace en su sesión.
- **Git sin tocar tu carpeta** (opcional): el trabajo de cada tarea va a un commit en una rama propia, solo con sus archivos y sin checkout; rama, mensaje y autor salen de patrones y se editan en cada commit.
- **Tareas aisladas y competencia** (opcional): una tarea corre en su propia copia del repositorio, o varios agentes resuelven la misma y te quedás con la mejor.
- **Sesiones**: lista las de cada agente, las vincula a proyectos, detecta las abiertas en una terminal y ofrece ejecutar en una copia (*fork*).
- **Informes**: consumo por dominio, proyecto y agente en un rango de fechas, y qué agente resuelve mejor a la primera, con exportación a CSV y JSON.
- **Agentes**: estado real de cada uno, capacidades, uso del plan (Claude y Codex), descubrimiento de modelos y edición en caliente.
- **Conexiones**: qué bases de datos puede consultar cada proyecto por MCP y con qué permisos; en producción, sin escritura directa.
- **Proyectos con historial**: el prompt exacto y la respuesta final de cada run, con búsqueda, consumo por día y sesiones vinculadas.
- **Plantillas y mejora de prompts**: plantillas por rol o fijas, y un mejorador con un modelo local (LM Studio, Ollama) o con uno de tus agentes.
- **Memoria de sesiones** (opcional): bitácora y resumen de cada sesión en la base y en tus notas, para no perder el contexto.
- **Mapa del proyecto** (opcional): un escaneo de cada repo (archivos, imports, rutas, tablas) que los agentes reciben como índice corto y leen completo solo si lo necesitan. Se elige por tarea (viene marcado según el ajuste), se genera solo al crear un componente, se regenera al cambiar el commit, se puede ver y descargar desde el proyecto y, si lo activás, un modelo describe en una línea qué hace cada archivo (solo lo nuevo o cambiado). Ver [docs/INTEGRACIONES.md](docs/INTEGRACIONES.md).
- **Integraciones**: servidor MCP del tablero, espejo en Obsidian, Logseq o una carpeta Markdown, y avisos por webhook firmados ([docs/INTEGRACIONES.md](docs/INTEGRACIONES.md)).
- **Búsqueda global** (Ctrl/⌘ + K) de tareas, proyectos, componentes y ejecuciones.
- **Preferencias**: tema (Fragua, Claro, Oscuro o el del sistema), densidad, menú lateral o superior, tamaño del texto, idioma (español o inglés), zona horaria y formato de fecha. Se guardan en el navegador.
- **Pensado primero para el celular**: todas las pantallas funcionan en uno.

<img src="docs/capturas/celular.png" alt="El tablero en un celular" width="300">

## Principios

- **Local primero.** El servidor escucha en `127.0.0.1`. El acceso desde otra PC es opcional y solo por una VPN WireGuard con token ([docs/ACCESO-REMOTO.md](docs/ACCESO-REMOTO.md)). No hay multiusuario.
- **Agentes configurables.** Cada agente declara sus capacidades; los proveedores OpenAI-compatibles se suman por configuración, sin código.
- **Una escritura a la vez.** Los candados por proyecto y por sesión evitan que dos agentes pisen el mismo repositorio.
- **Sin secretos ni datos personales en el repo.** Claves en `.env`; `agents.json`, `seeds.json` y `opencode.json` reales están gitignoreados.
- **Honestidad.** Lo que un agente no soporta no se ofrece, y lo que no se pudo verificar está dicho.

## Requisitos

- Node.js ≥ 22 y pnpm ≥ 12.
- Los CLIs de los agentes que quieras usar, ya autenticados. **Los pasos exactos de cada uno están en [docs/AGENTES.md](docs/AGENTES.md)** y `pnpm diagnostico` te dice cuáles faltan.
- **Claude Code** funciona vía `@anthropic-ai/claude-agent-sdk`, un paquete **propietario de Anthropic** que *no es parte de este proyecto*: es una dependencia **opcional** que instalás vos, bajo los términos de Anthropic, y el adaptador la carga solo al usarla (sin ella, los demás agentes funcionan y la pantalla Agentes te dice cómo instalarla). En un clon para desarrollar, `pnpm install` la trae como dependencia de desarrollo (tipos y pruebas); si instalás solo producción, agregala con `pnpm add -w @anthropic-ai/claude-agent-sdk`. Quien copie o redistribuya el proyecto es responsable de cumplir esos términos. Solo necesitás haber iniciado sesión una vez con Claude Code. Detalle en [docs/AGENTES.md](docs/AGENTES.md#claude-code-tipo-claude) y [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- El dashboard corre **en el host**, no en Docker: necesita `~/.claude`, `~/.codex`, los binarios de los CLIs y el llavero. Probado en **macOS**; en Linux debería funcionar; en Windows no está soportado.

## Instalación y uso

```bash
pnpm install
pnpm configurar                             # crea .env, agents.json y seeds.json desde los ejemplos (nunca pisa los tuyos)
# editá seeds.json (tus proyectos y las rutas reales) —o hacelo después desde la pantalla Proyectos— y dejá en agents.json solo los agentes que uses
pnpm diagnostico                            # qué falta para cada agente, con los comandos exactos
pnpm build && pnpm start               # UI + API en http://127.0.0.1:8040
```

Para desarrollar: `pnpm dev:server` (API y worker en :8040) y `pnpm dev:web` (UI en http://localhost:5173 con proxy; requiere `ALLOWED_ORIGINS=http://localhost:5173`, que ya viene en `.env.example`).

Antes de despachar tareas que editen archivos, abrí **Configuración → Políticas de permisos** y creá una política global con `Read`, `Edit` y `Write`. Sin políticas, cada herramienta te la pregunta (o se deniega, si apagás los permisos interactivos).

## Agentes

| | **Claude Code** | **Codex CLI** | **Qwen Code** | **OpenCode** (runner) |
| --- | --- | --- | --- | --- |
| Cómo se ejecuta | Agent SDK (`query`) | `codex exec --json` | `qwen -o stream-json` | `opencode run --standalone --format json` |
| Proveedores | Anthropic (tu suscripción) | OpenAI (tu login) | Alibaba / compatibles | DeepSeek, Ollama, LM Studio, DashScope y cualquier OpenAI-compatible |
| Continuar una sesión | Sí | Sí | Sí\* | Sí\* |
| Ejecutar en una copia (fork) | Sí | Sí | No | No |
| Esfuerzo por run | `low` … `max` | Configurable (`model_reasoning_effort`) | No | Configurable (`modelo#esfuerzo`) |
| Costo en USD y presupuesto | Sí | Valor calculado al terminar con la lista de precios de OpenAI; sin presupuesto | No (tokens) | No (tokens) |
| Permisos interactivos | **Sí** | No: los modos (manual, planificar, edición, automático) se traducen al sandbox | No: el modo de aprobación se deriva de la política | No: los modos se traducen a reglas de permisos explícitas |
| Listar sesiones | Sí | Sí (`~/.codex/sessions`) | Sí, por directorio | Sí (`opencode session list`) |
| Detecta sesión abierta en una terminal | Sí | No | No | No |
| **Verificación** | **E2E real** (`pnpm e2e:claude`, `e2e:pipeline`, `e2e:permisos`) | **E2E real** (`pnpm e2e:codex`) | Binario simulado | Permisos, proveedor y esfuerzo contra el CLI real (2.2.5, `pnpm e2e:confinamiento opencode`); el resto, binario simulado |

\* Sin verificar contra el CLI real: `pnpm e2e:qwen` y `pnpm e2e:opencode` lo hacen (se saltan con un aviso si el CLI no está instalado). Si los probás y algo difiere, un issue con la salida real es muy valioso.

Lo que un agente no soporta no se ofrece en la UI y el servidor lo rechaza con un mensaje. Cómo configurar cada uno, con los comandos exactos y qué está verificado: **[docs/AGENTES.md](docs/AGENTES.md)**. La pantalla **Agentes** muestra el estado real de cada uno, si falta su variable de clave y compara los modelos declarados con los que el proveedor dice tener.

### Seguir una ejecución

**Ejecuciones** muestra la cola, por qué espera cada tarea y la consola en vivo del agente: lo que dice, las herramientas que usa y su resultado. Se puede cancelar en cualquier momento.

![Consola en vivo de una ejecución, con la cola y las tareas recientes al costado](docs/capturas/consola.png)

### Permisos: qué pasa con lo que ninguna política aprueba

Las **políticas** (Configuración) definen qué herramientas puede usar un agente sin preguntar. Para todo lo demás, con Claude, aparece un diálogo para **permitir o denegar** mientras el agente espera. Si no respondés a tiempo (60 s por defecto) se deniega solo y el agente sigue trabajando; esa tarea termina en **Revisión**, no en Hecha, para que mires qué quedó sin hacer. Si preferís que lo no aprobado se deniegue sin preguntar (colas sin supervisión), apagá *Preguntar antes de usar herramientas no aprobadas* en Configuración. Cancelar un run con un permiso pendiente lo expira sin colgar al agente.

### Pipelines: varios agentes en una misma tarea

En **Nueva tarea** se pueden agregar pasos (hasta 10). Cada uno tiene su agente, rol, modelo y esfuerzo, y recibe lo que hizo el anterior: el resumen, los archivos modificados y el diff (las primeras 400 líneas por defecto —ajuste *Diff que se pasa al paso siguiente*—; el diff completo queda en un archivo y su ruta se le indica al agente). El diff se mide contra una foto del árbol de trabajo tomada justo antes de cada run, sin tocar tu índice ni crear commits. Si un paso falla o se cancela, la tarea pasa a Revisión/Fallida y **reintentar** continúa desde ese paso, sin repetir los anteriores. Los prompts de cada rol son plantillas editables en Configuración.

![Diálogo de tarea nueva con un paso de verificación y uno de revisión con veredicto](docs/capturas/pipeline.png)

**Pipelines guardados y propuesta.** Arriba de los pasos, «Guardar este pipeline…» guarda la combinación armada con un nombre y «Pipeline guardado» la aplica a otra tarea. «Proponer pipeline» le pide a un modelo (el motor de *Mejora de prompts*) que lea la tarea y sugiera los pasos: una consulta es un paso; un cambio de lógica puede llevar verificación y revisión. La propuesta solo llena el formulario, con su motivo, y se ajusta a lo que existe: un modelo o un permiso que el agente no tiene se reemplazan por los suyos y se avisa; un agente inventado la invalida.

**Verificación.** Entre los pasos se puede agregar una **verificación** («+ Agregar verificación»): no usa un modelo, ejecuta el *comando de verificación* de cada componente de la tarea (el que cargues en Proyectos → Componentes: `pnpm test`, `composer test`, un lint, un build) en su carpeta. Si el comando falla, su salida vuelve al agente del paso anterior, que la corrige en la misma sesión, y se verifica otra vez; hasta 2 veces por defecto (ajuste *Correcciones automáticas tras una verificación fallida*). Si sigue fallando, se corta por tiempo o no hay un agente antes, la tarea queda en **Revisión**. El comando corre con un entorno mínimo (sin las claves del servidor) y lo define una persona, nunca un agente; es código de tu proyecto ejecutándose en tu máquina, igual que cuando lo corrés vos.

**Revisión con veredicto.** Un paso puede marcarse con «Su veredicto decide» (los que usan la plantilla *revisar* arrancan así). El agente de ese paso termina con `aprobado` o `cambios`; con `cambios`, la lista de lo que hay que corregir vuelve al agente del paso anterior, que la aplica en su misma sesión, y el revisor mira de nuevo. Hasta 2 veces por defecto (ajuste *Correcciones automáticas cuando un revisor pide cambios*); después la tarea queda en **Revisión** para que decidas vos. Si el revisor no escribe su veredicto, el paso cuenta como uno común y el pipeline sigue.

### Revisar lo que hizo el agente

Con «Revisar los cambios antes de darla por hecha», una tarea que modificó archivos termina en **Revisión** con el diff de cada ejecución. La aprobás, o escribís qué cambiar y el mismo agente lo hace en su sesión. Desde ahí también podés dejar el trabajo en un commit, en una rama propia de la tarea.

![Revisión de una tarea: descripción, criterios de aceptación y diff por archivo](docs/capturas/revision.png)

### Más opciones de una tarea

**Tareas aisladas.** En «Más opciones», «Aislar en una copia de trabajo»: la tarea corre en un `git worktree` propio (una copia del repositorio en `<datos>/copias/<tarea>/`), en una sesión nueva, sin tocar la carpeta del proyecto, y puede correr a la par de otras tareas del mismo proyecto. Al terminar, desde el detalle se **aplican** los cambios al proyecto (si chocan con algo que cambió ahí, se rechaza sin tocar nada) o se **descarta** la copia. Requiere que los componentes estén en un repositorio git; la copia parte del último commit, así que no ve cambios sin commitear del proyecto. Lo que git ignora (dependencias instaladas, `.env`) se enlaza según el ajuste «qué enlazar en la copia».

**Adjuntos.** En el detalle de una tarea, «Adjuntar archivos…»: capturas, un PDF o un log. El agente recibe la ruta de cada uno y los abre si le sirven.

**Agente de respaldo.** En Agentes, «Agente de respaldo»: si un paso con ese agente falla (límite alcanzado, CLI caído), se reintenta una vez con el otro, en una sesión nueva y con su modelo por defecto.

**Presupuesto por proyecto.** En Proyectos → Sesiones y políticas → «Presupuesto»: un tope mensual en dólares (API + equivalente de suscripción). Al alcanzarlo, las tareas de ese proyecto esperan en la cola hasta el mes siguiente o hasta que lo subas.

**Deshacer los cambios.** En el detalle de una tarea terminada, «Deshacer los cambios…» devuelve sus archivos a como estaban antes (del último paso al primero). Si alguno cambió después, no toca nada y avisa. No deshace commits.


**Competencia entre agentes.** «Competir con otros agentes…» en una tarea sin ejecutar: la misma tarea con hasta 3 agentes más, cada una en su copia de trabajo y a la par. Comparás, aplicás la mejor y descartás el resto.

**Tareas recurrentes.** En «Más opciones» de la tarea, «Repetir cada N días»: al terminar deja programada la siguiente (una tarea nueva en Lista, con la misma configuración), que se encola sola a su hora. Sirve para mantenimiento: actualizar dependencias, regenerar documentación, un análisis semanal.

**Lecciones del proyecto.** Al pedir cambios en una revisión podés marcar «Recordarlo para este proyecto»: la corrección queda como lección y la reciben los agentes en las próximas tareas de ese proyecto. También se cargan y se borran a mano en Proyectos → Sesiones y políticas (hasta 40 por proyecto, cortas).

**Criterios de aceptación.** Cada tarea puede llevar sus criterios (uno por línea). Viajan en el prompt de todos los pasos de agente: el que implementa sabe cuándo terminó, y un revisor con veredicto los usa como lista de control.

### Proyectos

Cada proyecto reúne su consumo, sus tareas con el prompt exacto y la respuesta de cada ejecución, sus sesiones y políticas, y sus componentes (las carpetas donde trabajan los agentes, con sus archivos y su estado de git en solo lectura).

![Resumen de un proyecto: tareas por estado, última ejecución y consumo](docs/capturas/proyectos.png)

### Sumar un proveedor OpenAI-compatible sin tocar código

Mistral, LM Studio, vLLM casero, DashScope… alcanza con **declarar un agente** en `agents.json`:

```json
{
  "id": "mistral",
  "tipo": "opencode",
  "nombre": "Mistral",
  "runner": { "provider": "mistral", "baseURL": "https://api.mistral.ai/v1" },
  "modelos": ["codestral-latest"],
  "esfuerzos": [],
  "auth": { "modo": "api-key", "envKey": "MISTRAL_API_KEY" }
}
```

El dashboard arma el bloque de proveedor de OpenCode a partir de eso (y de tu `opencode.json`, opcional, si querés límites de contexto u otras opciones; ver `opencode.example.json`). Se le pasa a cada run **solo su** variable de clave; en las configuraciones la clave se escribe como referencia `{env:NOMBRE}`, nunca como valor (un valor literal se rechaza al arrancar). Proveedores que OpenCode trae de fábrica (como `deepseek`) no necesitan `baseURL`. Reiniciá el servidor para que tome el agente nuevo; los nombres, modelos sugeridos y rol por defecto se pueden editar en caliente desde la pantalla Agentes.

## Informes y exportación

![Informes: consumo por dominio, proyecto y agente](docs/capturas/informes.png)

La pantalla **Informes** muestra el consumo por dominio → proyecto → agente (ejecuciones, tokens, caché, tiempo, costo y permisos denegados) para hoy, 7 días, 30 días o todo el historial. Los **tokens** (entrada nueva → salida, sin lo leído de la caché) son la medida para comparar agentes: es lo que consume la cuota de una suscripción. El valor en USD se separa según cómo se paga cada run: **Costo API** es lo pagado por uso con una clave, y **Equiv. suscripción** es lo que habría costado por API lo hecho con Claude o ChatGPT por suscripción (no se cobra aparte; en el tablero y la consola va con «≈»). Cada run guarda su forma de pago al crearse. Codex informa tokens, no dólares: su valor se calcula con la lista pública de precios de LiteLLM, que se descarga una vez por día (ajuste *Consultar los precios de OpenAI*; botón «Actualizar precios» en Informes). Un “—” significa *no se sabe*, nunca *costó cero*.

**Eficacia.** Informes muestra, por agente + modelo y por plantilla, qué porcentaje de los pasos se resuelve «a la primera» (sin fallo, corrección ni reintento), con duración y costo medios: sirve para decidir qué modelo usar para qué.

**Exportar CSV / JSON** descarga los runs del rango con los nombres de dominio, proyecto, tarea y rol. En el CSV, las celdas que empezarían con `=`, `+`, `-` o `@` se neutralizan para que una hoja de cálculo no las ejecute como fórmulas.

## Versión compilada (sin terminal)

`pnpm release` genera `dist-release/hephaestus-<versión>/` y su `.tar.gz`: el servidor empaquetado, la UI, las migraciones y lanzadores para macOS. Se abre con **doble clic en `iniciar.command`**, que arranca el tablero y lo abre en el navegador (si ya corría, solo lo abre). Se cierra con `detener.command`, y `instalar-inicio-automatico.command` lo deja arrancando solo al iniciar sesión (un LaunchAgent de tu usuario, sin admin). Requiere Node 22. La primera vez instala `better-sqlite3`, que es nativo, y el SDK de Claude Code, que es propietario y no se redistribuye. Usa `npm ci` con las versiones exactas que pasaron los tests, así que hace falta Internet. Tus datos viven en `~/.ai-services-dashboard` (o en `AISD_HOME`): actualizar es descomprimir la versión nueva. Detalle en el `LEEME.md` del paquete.

## Datos, copias de seguridad y actualización

Todo vive en `data/` (junto a la base; cambiá `DATABASE_URL` para moverlo):

| Qué | Dónde |
| --- | --- |
| Tareas, runs, eventos, permisos, ajustes | `data/dashboard.db` (SQLite, modo WAL) |
| Diff y resumen de cambios de cada run | `data/runs/<id>/` (se borra al vencer la retención) |
| Mapa completo de cada componente (el que lee el agente) | `data/mapas/<componente>.md` (se regenera solo; el índice y las descripciones están en la base) |
| Copias de trabajo de las tareas aisladas | `data/copias/<tarea>/` (se borran al aplicar o descartar) |
| Archivos adjuntos a las tareas | `data/adjuntos/<tarea>/` |
| Copias de seguridad | `data/backups/` |
| Tus agentes y proyectos | `agents.json`, `seeds.json`, `opencode.json` (en la raíz del repo; gitignoreados) |

```bash
pnpm backup                    # copia consistente en data/backups/ (se conservan las 10 últimas)
pnpm backup ~/Respaldos --keep 30
```

La copia usa la API de backup en línea de SQLite: es **consistente aunque el servidor esté corriendo** (copiar el archivo a mano durante una escritura puede dejarlo roto). **Restaurar**: detené el servidor, reemplazá `data/dashboard.db` por la copia y borrá `dashboard.db-wal` y `dashboard.db-shm` si existen.

**Actualizar**: `git pull && pnpm install && pnpm build && pnpm start`. Al arrancar se aplican las migraciones pendientes y, si la base ya tenía datos, se hace antes una copia automática en `dashboard.db.bak`; un salto de varias versiones aplica todas en orden con un único respaldo. **Retención**: de los runs terminados más viejos que el ajuste *Retención de ejecuciones* (30 días por defecto) se borran los eventos de la consola y el diff. El run queda en el historial del proyecto con su prompt, su respuesta final y su consumo, y las tareas no se tocan.

## Cómo funciona la cola

- Encolás tareas desde el tablero (o en lote). El worker lee la cola **desde la base de datos**; si el servidor se reinicia, lo encolado se retoma solo en el mismo orden.
- **Un proyecto nunca corre dos runs a la vez**, y dentro de un proyecto el orden es estrictamente FIFO (un pipeline en curso conserva su lugar entre pasos). Proyectos distintos corren en paralelo hasta el máximo configurado.
- Una **sesión abierta en una terminal o en el editor** no recibe tareas (intercalaría turnos en su historial); el panel de Cola te lo dice y ofrece **ejecutar en una copia**.
- El **presupuesto diario** de tiempo de ejecución pausa la cola al agotarse (es lo que de verdad consume la ventana de uso de tu suscripción).
- Si el servidor muere en pleno run, ese run queda `interrumpido`, su tarea en Revisión y sus permisos pendientes vencidos: nunca se re-despacha solo.

## Seguridad

Resumen; el detalle, el modelo de amenazas y los **límites conocidos** están en [SECURITY.md](SECURITY.md). Lo más importante:

- El servidor escucha solo en `127.0.0.1` (o, si lo pedís, también en tu VPN con token: [docs/ACCESO-REMOTO.md](docs/ACCESO-REMOTO.md)) **y** valida `Host` y `Origin` (HTTP y WebSocket) contra CSRF y DNS-rebinding; ninguna respuesta puede enmarcarse en otra página (clickjacking) y la UI tiene una CSP estricta.
- Cada agente corre con un entorno construido **desde cero**: una `ANTHROPIC_API_KEY` de tu shell jamás llega a Claude Code.
- Lo que escriben los agentes se muestra como texto plano y pasa por un redactor de secretos; los archivos que parecen secretos no entran en los diffs.
- El servidor nunca ejecuta nada del contenido de un repositorio al medir cambios (ni hooks, ni filtros de git, ni `fsmonitor`).
- **Límite que conviene recordar:** la política de permisos no es un sandbox frente a un agente al que le diste `Bash`; ese agente puede hablarle a la API local. Para aislamiento real usá un contenedor o un usuario aparte.

## Desarrollo

```bash
pnpm verify              # typecheck + lint + tests + privacidad + versionado + licencias (la puerta de cada cambio)
pnpm diagnostico              # diagnóstico de tu instalación y de cada agente
pnpm seguridad           # pnpm audit + gitleaks (historial y árbol) + semgrep, en contenedores efímeros (necesita Docker)
pnpm acceso              # token para entrar desde otra máquina (--rotar genera otro)
pnpm webhook             # secreto con que se firman los avisos (--rotar genera otro); ver docs/INTEGRACIONES.md
pnpm release             # versión compilada con lanzadores de doble clic (dist-release/)
pnpm version:minor       # sube la versión (minor = funcionalidad, patch = bug, major = rompe) y cierra [Unreleased]
pnpm e2e:claude          # pruebas REALES contra Claude Code (gastan centavos; usan un directorio temporal)
pnpm e2e:pipeline        #   pipeline de 2 pasos con un diff grande recortado
pnpm e2e:permisos        #   permitir, denegar, vencer y cancelar con un permiso pendiente
pnpm e2e:mapa            #   mapa del proyecto: escaneo, descripciones y lectura por el agente
pnpm e2e:codex | e2e:qwen | e2e:opencode   # contra esos CLIs si los tenés (E2E_MODEL=<modelo>)
pnpm e2e:codex-pipeline  # pipeline mixto Claude → Codex → Codex
pnpm e2e:confinamiento   # que cada modo de permisos haga lo que dice (claude | codex | opencode | qwen)
```

Las pruebas E2E despachan tareas reales con el modelo más barato dentro de un directorio temporal descartable (no tocan tus repos ni tus sesiones) y borran lo que crean. Ver [CONTRIBUTING.md](CONTRIBUTING.md) para las reglas del proyecto y cómo agregar un agente.

**Antes de publicar un fork**: `pnpm verify` incluye `scripts/check-privacy.mjs` (rutas de home, IPs privadas, emails, claves y los nombres de tus proyectos de `seeds.json`) y `scripts/check-licenses.mjs`. El historial de git puede conservar datos que ya borraste del árbol: `scripts/export-public.sh <carpeta>` genera un repositorio nuevo con un único commit del árbol actual, verificado.

## Estructura

```
apps/server        API + worker + persistencia (Fastify, Drizzle, SQLite)
apps/web           UI (React 19, Vite, Tailwind)
packages/core      dominio puro: entidades, máquinas de estado, puertos, planificador de cola
packages/adapters  un módulo por agente + la base de procesos CLI
scripts/           verificación (privacidad, licencias, compuerta) y exportación pública
```

## Bases de datos

Por defecto todo vive en **SQLite** (`data/dashboard.db`): cero configuración. Para usar **PostgreSQL**
(p. ej. un servidor propio por WireGuard), **Configuración → Base de datos** lo administra completo: conexión
(la contraseña se cifra con AES-256-GCM usando la clave local `data/.dbkey`, nunca se guarda ni viaja en
claro), prueba de conexión, migraciones sobre la base creada (`CREATE DATABASE` lo hacés vos), traslado
de datos **en ambos sentidos** (tabla por tabla, con verificación de conteos) y elección del motor (se
aplica al reiniciar). La capa de datos es doble (espejo SQLite/PG validado por la misma suite de
contratos); para correr esos tests contra un Postgres real:

```bash
docker run -d --name aisd-pg-test -e POSTGRES_PASSWORD=test -p 5433:5432 postgres:16-alpine
PG_TEST_URL=postgres://postgres:test@127.0.0.1:5433 pnpm test
```

## Licencia

[GNU AGPL v3](LICENSE) © Jonathan Valenzuela: podés usarlo, estudiarlo, modificarlo y redistribuirlo. Si distribuís una versión modificada, o la ofrecés a otras personas como servicio por red, tenés que darles el código fuente completo de tu versión bajo esta misma licencia. Modificarlo para tu propio uso no obliga a publicar nada. La licencia cubre **solo el código de este repositorio**: depende de `@anthropic-ai/claude-agent-sdk`, que es software propietario de Anthropic (no se redistribuye aquí; ver [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
