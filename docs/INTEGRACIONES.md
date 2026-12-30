# Integraciones

Cómo conectar el tablero con otras herramientas (un bot, otra PC, tu vault de Obsidian). Hay dos mecanismos, con roles
distintos:

| | Webhook (avisos) | MCP (control) |
|---|---|---|
| Dirección | el tablero → afuera, cuando algo cambia | afuera → el tablero, cuando el cliente quiere |
| Sirve para | enterarse: «la tarea X pasó a Revisión» | consultar y actuar: listar, crear, encolar, leer resultados |
| Garantía | best-effort (se reintenta, pero puede perderse) | lo que responde es la base, siempre al día |

Lo robusto es combinarlos: el aviso dice *que* algo cambió y, si hace falta el detalle, el cliente lo pide por MCP o por
la API. Si un aviso se pierde, la próxima consulta igual muestra el estado real.

## Webhook

Configuración → **Avisos: webhook**: una URL `http(s)`. Vacía = apagado. Se manda un `POST` por cada tarea **creada** o
que **cambia de estado**. Los cambios menores, como editar el título o archivar, no avisan.

```json
{
  "evento": "tarea.estado",
  "entrega": "0b6f…",
  "fecha": "2026-10-28T21:15:03.120Z",
  "tarea": {
    "id": "…",
    "titulo": "Arreglar el login",
    "estado": "revision",
    "anterior": "ejecutando",
    "archivada": false,
    "proyecto": { "id": "…", "nombre": "mi-api" }
  },
  "resumen": "Corregí la validación de acentos y agregué tests."
}
```

- `evento`: `tarea.creada`, `tarea.estado` (`anterior` solo viene en este último) o `permiso.pendiente`.
- `permiso.pendiente`: un agente quedó esperando que alguien permita o deniegue una herramienta. Trae, además de la
  tarea, `permiso: { id, runId, herramienta, detalle, venceAt }` (`detalle` son los primeros 500 caracteres de lo que
  quiere hacer; la entrada completa de la herramienta no viaja). Pasado `venceAt` se deniega solo. Para responder:
  `POST /api/v1/approvals/<id>/decision` con `{ "decision": "permitir" }` o `{ "decision": "denegar", "motivo": "…" }`.
- El tablero mira la base cada 3 segundos: si una tarea cambia varias veces entre dos lecturas, se avisa el estado
  final (una tarea que se crea y falla enseguida llega como `tarea.creada` con `estado: fallida`).
- `resumen`: el del último run, cuando la tarea llega a `revision` o `hecha`. Ya pasó por el redactor de secretos.
- Cabeceras: `X-AISD-Evento`, `X-AISD-Entrega` (igual en todos los reintentos de un mismo aviso: sirve para
  deduplicar), `X-AISD-Fecha` (segundos unix) y `X-AISD-Firma`.
- Si el destino responde 5xx, 429 o no responde (5 s), se reintenta 3 veces (a 1, 5 y 25 s). Un 4xx no se reintenta.
  No se siguen redirecciones. Con el destino caído, quedan como mucho 200 avisos pendientes en memoria; un reinicio
  los pierde.

### Verificar la firma

El secreto lo muestra `pnpm webhook` (con `--rotar` se genera otro; vale desde el próximo aviso). La firma es
`sha256=` + HMAC-SHA256 en hex de `<X-AISD-Fecha>.<cuerpo crudo>`. Rechazá los avisos con firma inválida o con una
fecha de hace más de 5 minutos (así no se puede reenviar uno viejo):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function avisoValido(secreto, cabeceras, cuerpoCrudo) {
  const fecha = cabeceras['x-aisd-fecha'];
  if (Math.abs(Date.now() / 1000 - Number(fecha)) > 300) return false;
  const esperada = `sha256=${createHmac('sha256', secreto).update(`${fecha}.${cuerpoCrudo}`).digest('hex')}`;
  const recibida = String(cabeceras['x-aisd-firma'] ?? '');
  return recibida.length === esperada.length && timingSafeEqual(Buffer.from(recibida), Buffer.from(esperada));
}
```

### Con un bot (Grok, Telegram…)

El bot expone una URL que recibe el aviso, verifica la firma y te escribe («✅ *Arreglar el login* pasó a Revisión: …»).
Si el bot corre en otra máquina, la URL tiene que ser alcanzable desde el tablero (por ejemplo, por WireGuard). Para
que el bot además **consulte o encole** tareas, usá el MCP.

## MCP

El tablero es un servidor MCP en `/mcp` (transporte *Streamable HTTP*, sin estado), en el mismo puerto. Pasa por las
mismas guardas que la API: desde esta máquina no pide token; desde otra (por WireGuard) hace falta
`Authorization: Bearer <token>` (ver [ACCESO-REMOTO.md](ACCESO-REMOTO.md)).

| Herramienta | Qué hace |
|---|---|
| `listar_proyectos` | dominios, proyectos y componentes, con sus ids (sin rutas del disco) |
| `listar_agentes` | agentes, modelos y rol por defecto (sin claves) |
| `listar_tareas` | tareas del tablero, filtrables por proyecto y estado |
| `ver_tarea` | descripción, pasos y ejecuciones con su resumen |
| `ver_ejecucion` | estado, costo y resumen de un run |
| `estado_cola` | qué corre, qué espera y por qué |
| `historial_proyecto` | ejecuciones de un proyecto, la más nueva primero, con el prompt que recibió el agente y su respuesta final (recortados); filtrable por texto |
| `listar_prompts` | plantillas (nombre, título, para qué sirve y si usa variables o es texto fijo) |
| `crear_tarea` | crea en Backlog (o encola con `encolar: true`); sin modelo usa el primero del agente; sin rol, el del agente o ninguno (`directo` = sin plantilla: la descripción llega tal cual); `prompt: "<nombre>"` es lo mismo que `rol` (la plantilla del paso; si van los dos, deben coincidir) |
| `encolar_tarea` | pasa una tarea a la cola (desde Backlog, pasando por Lista) |

Además, cada **plantilla** (Configuración → Plantillas) se publica como *prompt* MCP: Claude Code y otros
clientes la muestran como un comando (`/mcp__tablero__seguridad`, por ejemplo), con un argumento opcional `detalle`
que es el pedido: ocupa `{{descripcion}}` o, en una de texto fijo, va debajo del texto.

**Lo que no expone, a propósito:** borrar, editar ajustes o políticas, claves, sesiones, modos de permiso ni la base.
Las tareas creadas por MCP corren con el modo de permisos por defecto (pregunta): un cliente MCP no puede pedir que un
agente corra sin confirmaciones. Todo pasa por los mismos servicios y validaciones que la UI.

### Conectarlo

- **Claude Code, en esta máquina:** `claude mcp add --transport http tablero http://127.0.0.1:8040/mcp`
- **Claude Code, desde la otra PC:**
  `claude mcp add --transport http tablero http://100.64.0.1:8040/mcp --header "Authorization: Bearer <token>"`
- Cualquier otro cliente con soporte de *Streamable HTTP* se configura igual: URL y cabecera.

### Con el bot de Grok

El MCP **remoto** de la API de xAI lo llama la nube de xAI, así que el servidor tendría que estar en Internet. Eso
queda descartado: el tablero no se expone fuera de la VPN. Las dos formas que sí funcionan:

1. El bot corre en una máquina de la VPN y actúa él como **cliente MCP** (o llama a la API REST), con el token.
   Para enterarse de los cambios sin preguntar, recibe los **webhooks**.
2. El bot habla con Grok por la API de xAI para entender el pedido («encolá la revisión del login») y él ejecuta las
   herramientas del MCP. Grok decide qué hacer, y el bot, que está en la VPN, lo hace.

## Notas: Obsidian, Logseq o una carpeta Markdown (el cerebro central)

Configuración → Integraciones → **Notas**. Elegí la **aplicación** y poné en **vault o carpeta raíz** su ruta absoluta.
**Carpeta** es dónde van las notas (`tablero` por defecto).

| Aplicación | La ruta debe tener | Las notas van en | El índice enlaza | Contexto del proyecto en |
|---|---|---|---|---|
| Obsidian | `.obsidian/` | `<vault>/<carpeta>` | `[[tablero/tarea-x\|Título]]` | `proyectos/` |
| Logseq | `logseq/` | `<grafo>/pages/<carpeta>` | `[[tarea-x]] — Título` (Logseq no tiene alias en `[[…]]`) | `pages/` |
| Carpeta Markdown (Foam, Zettlr, Dendron, VS Code…) | nada: cualquier carpeta existente, salvo la raíz del disco o tu carpeta personal | `<carpeta raíz>/<carpeta>` | `[[tarea-x\|Título]]` | `proyectos/` y la raíz |

Si la ruta no tiene la marca de su aplicación, no se escribe nada: así un error de tipeo no llena otra carpeta de
notas. Las tres leen el mismo formato (frontmatter YAML, `[[enlaces]]` y `#etiquetas`), así que cambiar de aplicación
no cambia las notas, solo dónde van y cómo enlaza el índice.

Otras aplicaciones que se evaluaron y por qué no están:

- **Notion, Anytype, Capacities**: guardan las notas en su nube o en una base propia, no en archivos. Habría que
  escribirles por su API con una clave, y la descripción de cada tarea saldría de la máquina.
- **Joplin**: tiene una API local (Web Clipper, con token), pero guarda las notas en su base, no en archivos `.md`
  editables, y no usa `[[enlaces]]`. Es candidata para una integración aparte si hace falta.
- **SiYuan, Trilium**: también usan base propia y API; mismas razones.

Qué escribe:

- **Una nota por tarea**, `tarea-<título>.md`, con las convenciones del vault:
  - frontmatter con `fecha`, `tipo: tarea`, `estado` (`activo`, `completado`, `pausado` o `archivado`), `estado_tablero`,
    `proyecto: [[proyecto-<nombre>]]`, `aisd_id` y `tags`;
  - en el cuerpo, título, estado, descripción y las últimas 10 ejecuciones con su resumen.

  El enlace `[[proyecto-…]]` cae en la nota de proyecto que ya tengas, así las tareas aparecen en el grafo.
- **Un índice**, `moc-tablero.md`, con las tareas activas agrupadas por estado.

Se actualiza solo: al configurarlo, al arrancar el servidor y cada vez que una tarea cambia (por el feed de cambios, unos
segundos después).

Cómo convive con lo que escribís vos:

- el tablero reescribe **solo su bloque**, el que está entre `<!-- aisd:inicio … -->` y `<!-- aisd:fin -->`, y el
  frontmatter. Lo que escribas **debajo** del bloque se conserva siempre;
- el nombre del archivo se fija al crear la nota: renombrar la tarea no la mueve, así no se rompen tus enlaces;
- solo toca archivos con su `aisd_id`. Si ya existe una nota tuya con el mismo nombre, usa otro;
- **nunca borra notas**. Una tarea eliminada deja su nota;
- el texto que viene de agentes o de clientes MCP (descripciones, resúmenes) queda **inerte**: sin bloques de código ni
  HTML. Así, un plugin que ejecuta código (Dataview JS, por ejemplo) no corre nada que haya escrito un agente.

**Contexto del proyecto** (apagado por defecto): al ejecutar, el agente recibe además la nota
`proyecto-<nombre>.md`, buscada en las carpetas de la tabla de arriba hasta 4 niveles y recortada a 8000 caracteres. Así lo que tu
bot de Grok mantiene al día en el vault llega a los agentes. Ojo: esa nota viaja al proveedor del agente.

**Memoria de sesiones** (Configuración → Datos, apagada por defecto): de cada sesión se rescata una **bitácora** (los
runs del dashboard y los pedidos de la conversación, sin costo) y, si está activado, un **resumen** que destila un modelo
(objetivo, decisiones, reglas, estado y pendientes). Se guarda en la base y, con «también en el vault», como nota
`sesion-<id>.md` en `<carpeta>/sesiones/`, con frontmatter `tipo: sesion`, `aisd_sesion`, enlace `[[proyecto-…]]` y las
mismas reglas de convivencia (solo se reescribe su bloque). Así lo importante de una sesión no se pierde cuando el agente
borra su transcripción (Claude Code lo hace a los 30 días), sin tener que guardar las transcripciones enteras.

- **De qué sesiones:** *runs del dashboard* (al terminar cada run), *sesiones de terminal y editor* (al arrancar y cada
  6 horas, las que cambiaron y pertenecen a un proyecto: por su vínculo o porque un único proyecto tiene un componente en
  su carpeta) o *ambas*. Con cualquiera, también se guarda antes de eliminar una sesión desde Sesiones. Leer la
  conversación de una sesión de terminal requiere que el agente lo permita (hoy, Claude Code).
- **Resumen:** usa el motor de *Mejora de prompts*. Con el servidor local no sale nada de la máquina; con un agente, la
  conversación viaja a su proveedor y consume su cuota. Es incremental: cada guardado le pasa al modelo solo lo nuevo y
  la memoria anterior. Si falla, se guarda la bitácora y queda el resumen anterior.
- **Dársela a las sesiones nuevas:** cuando una tarea arranca una sesión nueva, el agente recibe los resúmenes de las
  últimas 3 sesiones del proyecto (hasta 8000 caracteres). No se agrega al continuar una sesión, que ya tiene ese
  historial. Ojo: ese texto viaja al proveedor del agente.
- En *Sesiones*, el detalle de cada una muestra su memoria y el botón **Guardar memoria**, que funciona aunque el guardado
  automático esté apagado. Los secretos conocidos (claves de agentes, token de acceso) se tachan antes de guardar.

**Mapa del proyecto** (Configuración → Datos; el ajuste decide si viene marcado en cada tarea nueva, apagado por defecto): para que el agente no tenga que explorar el repo desde
cero en cada run, cada componente se **escanea** (sin modelo ni tokens: `git ls-files`, imports locales de JS/TS/PHP/Python,
rutas de Express/Fastify/Laravel/FastAPI y `CREATE TABLE` de SQL) y se guarda en la base (tabla `project_maps`, uno por
componente). Es un escaneo de patrones, no un compilador: encuentra la mayoría de las conexiones, no todas.

- **Qué recibe el agente:** al arrancar una sesión **nueva**, un **índice corto** (carpetas, lenguajes, archivos más
  importados, cuántas rutas y tablas hay; hasta 6000 caracteres entre todos los componentes) y la **ruta del mapa
  completo**, un `.md` en la carpeta `mapas/` junto a la base. El agente decide, según la tarea y el índice, si le alcanza
  o si lee el completo (qué exporta e importa cada archivo, rutas, tablas). Una sesión que continúa no lo recibe: ya lo tiene.
- **Por tarea:** el diálogo de tarea nueva tiene el interruptor **«Darle al agente el mapa del código»**. Su valor inicial
  es el ajuste de Configuración y se puede quitar (o poner) en esa tarea; así una tarea chica de un solo archivo no gasta
  prompt en un índice que no necesita. El despacho directo sigue el ajuste.
- **Al crear un componente:** con el ajuste encendido, su mapa se genera en segundo plano al darlo de alta, para que la
  primera tarea ya lo encuentre listo (con descripciones puede tardar varios minutos en un repo grande).
- **Verlo y guardarlo:** *Proyectos → Componentes → Ver mapa* muestra el resumen (lo que recibe el agente) y el mapa
  completo, con la ruta del archivo, **Copiar ruta** y **Descargar .md**. Queda guardado en la base y como archivo en
  `mapas/`; con «también en el vault», además como nota.
- **Qué componentes:** los que declara la tarea o, si no declara ninguno, todos los del proyecto.
- **Cuándo se regenera:** solo cuando cambia el último commit (`HEAD`) del repo; lo sin commitear no cuenta. Se hace al
  lanzar el run, con un tope de 60 s (pasado eso el run sigue con el mapa anterior). También a mano: en
  *Proyectos → Componentes*, **Generar mapa** / **Actualizar mapa**, que además muestra si está al día.
- **Descripciones con un agente** (opcional, `mapaDescripciones`, apagado por defecto): un modelo escribe una línea sobre
  qué hace cada archivo de código (de 5 líneas o más; SQL no), que aparece en el mapa completo y junto a los archivos más
  importados del índice. Usa el motor de *Mejora de prompts* (solo texto, sin herramientas): con el servidor local no sale
  nada de la máquina; con un agente, un fragmento de cada archivo (hasta 1800 caracteres, con los secretos conocidos
  tachados) viaja a su proveedor y consume su cuota. Se piden en lotes de 12 y **hasta 120 archivos por pasada**, primero
  los más importados; el resto queda para la próxima regeneración. **Solo se describe lo nuevo o cambiado**: cada
  descripción guarda la huella del contenido y se reutiliza mientras no cambie, aunque el archivo se mueva o renombre.
  Con el ajuste apagado igual se conservan y se muestran las que ya había. Si el motor falla, el mapa se guarda igual y la
  UI avisa que quedó incompleto. El contenido de los archivos se trata como datos (el prompt pide ignorar órdenes que
  aparezcan dentro) y cada descripción se limpia y se acota a 160 caracteres, porque termina en el prompt de otro agente.
- **Falla abierto:** si un componente no es un repositorio git o el escaneo falla, el run sigue sin su mapa.
- **En el vault:** con «también en el vault», cada mapa se escribe como `mapa-<proyecto>-<componente>.md` en
  `<carpeta>/mapas/` (frontmatter `tipo: mapa`, `aisd_mapa`, `commit`), con las mismas reglas de convivencia.
- **Qué se lee y qué viaja:** solo archivos regulares del repo (nunca enlaces simbólicos); `.env`, claves y similares ni se
  abren, y de cada archivo se sacan nombres, no contenido. Aun así, los **nombres de archivos, rutas y funciones** viajan al
  proveedor del agente. Con permisos manuales, leer el mapa completo (que está fuera de la carpeta del componente) puede pedir
  aprobación; una política que pre-apruebe `Read` lo evita.

Con dos PCs, cada tablero escribe en su propio vault. Si sincronizás el vault entre las dos (Obsidian Sync, git),
configurá carpetas distintas en cada tablero (por ejemplo `tablero/pc1` y `tablero/pc2`), así no se pisan.

## Git: el trabajo de cada tarea en una rama

Apagado por defecto (Configuración → Integraciones → Git). Guarda lo que hizo una tarea en un commit, en una rama
propia, **sin checkout**: tu carpeta, tu índice, la rama en la que estás y lo que tengas sin commitear en otros archivos
no se tocan, así que tus contenedores y servidores siguen viendo los cambios donde siempre.

- **Qué entra:** solo los archivos que cambiaron los runs de la ejecución actual de la tarea (los mismos de la revisión),
  con su contenido de **ahora**. Si editaste a mano alguno, tu versión entra. Nunca entran archivos que parecen
  secretos (`.env`, claves).
- **Cuándo:** con «Con un botón en la tarea», «Commit en rama…» en Revisión y en Hecha. Con «Al aprobar la revisión»,
  además, «Aprobar y commitear…» reemplaza a «Aprobar» (y queda «Aprobar sin commit»).
- **El diálogo** propone, por repositorio, la rama, el mensaje y los archivos, todo editable antes de confirmar. Una
  tarea con componentes en varios repos hace un commit en cada uno.
- **Patrones** (ajustes `gitRama`, `gitAsunto`, `gitCuerpo`, `gitPie`, `gitAutor`): variables `{tarea}` (título en
  minúsculas y con guiones), `{titulo}`, `{id}`, `{proyecto}`, `{agente}` y `{fecha}`. Ejemplos: rama
  `feature/{proyecto}/{tarea}`, asunto `feat: {titulo}`, línea final `Co-Authored-By: Claude <noreply@anthropic.com>`.
  El autor vacío usa el `user.name`/`user.email` de git en cada repo.
- **Rondas:** si después pedís cambios y volvés a commitear, el commit se suma encima en la misma rama. Una rama que ya
  existe y no es de la tarea se rechaza: hay que elegir otro nombre.
- **Qué no hace:** no corre los hooks de commit del repo (el commit se arma con `commit-tree`), no hace push ni abre PRs.
  Lo del árbol de trabajo queda sin commitear: decidís vos si lo descartás, lo mezclás o seguís sobre la rama.
