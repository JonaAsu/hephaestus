# Configurar los agentes

Todo se declara en **`agents.json`** (tu copia local de `agents.example.json`, gitignoreada). `pnpm configurar` la crea y **`pnpm diagnostico`**
te dice, agente por agente, qué falta y con qué comando. Un agente que no uses puede quedar en el archivo: aparece como "No disponible"
en la pantalla *Agentes* y no molesta; si no te interesa verlo, borrá su entrada.

> **Honestidad sobre lo verificado.** **Claude Code** y **Codex CLI** (0.166, con el login de ChatGPT) se probaron de punta a punta con
> ejecuciones reales en macOS. Qwen Code y OpenCode se implementaron contra su documentación y se probaron con binarios simulados; los comandos de instalación de abajo salen de la
> documentación de cada proyecto. Donde algo no se pudo confirmar, **está marcado**. Si lo probás con el CLI real, ejecutá su script
> `pnpm e2e:<agente>` y abrí un issue con lo que difiera.

## Campos de cada agente

| Campo | Obligatorio | Qué es |
| --- | --- | --- |
| `id` | sí | Identificador (minúsculas, números y guiones; empieza con letra). Es lo que ves en el tablero. |
| `tipo` | sí | `claude`, `codex`, `qwen` u `opencode`. |
| `nombre` | sí | Nombre para mostrar. |
| `modelos` | no | Modelos **sugeridos** en los formularios (la UI acepta cualquier texto; la pantalla *Agentes* compara con los que el proveedor dice tener). |
| `esfuerzos` | no | Niveles de esfuerzo que se ofrecen. Vacío = el agente no permite elegir esfuerzo por run. |
| `rolDefault` | no | Plantilla que se propone al elegir este agente (`implementar`, `revisar`…). |
| `modeloDefault` | no | Modelo con el que arranca una tarea nueva con este agente (si falta, el primero de `modelos`). |
| `esfuerzoDefault` | no | Esfuerzo por defecto (uno de los que admite el agente). |
| `permisosDefault` | no | Modo de permisos por defecto: `manual`, `automatico`, `planificar` o `edicion` (si el agente los admite). |

| `ejecutable` | no | Ruta al binario si no está en el `PATH`. |
| `auth.modo` | no | `suscripcion`, `login-chatgpt`, `api-key` o `ninguna` (informativo, salvo las reglas de abajo). |
| `auth.envKey` | no | **Nombre** de la variable de entorno con la clave (nunca el valor). Solo a este agente se le pasa esa variable. |
| `api` | no (solo `claude` y `codex`) | Segunda conexión, por clave de API: `{ "envKey": "NOMBRE_DE_VARIABLE", "modelos": [...] }`. Ver [CLI y API a la vez](#cli-y-api-a-la-vez). |
| `conexion` | no (solo con `api`) | `"cli"` (por defecto) o `"api"`: a cuál apunta el agente. Se cambia desde la pantalla *Agentes*. |
| `runner` | solo `opencode` | `{ "provider": "...", "baseURL": "..." }`. |

Reglas: `suscripcion` **no admite** `envKey` (una clave de API cambiaría la facturación a pago por uso). Las claves se cargan desde la pantalla *Agentes* (ver abajo) o viven en **`.env`**
(gitignoreado), nunca en `agents.json` ni en `opencode.json` (allí solo se acepta la referencia `{env:NOMBRE}`).

## CLI y API a la vez

Claude y Codex se pueden usar por su CLI (suscripción / login) **o** por clave de API, y se configuran **juntos** en la misma entrada: `auth`
describe la conexión CLI y `api` la de clave. La pantalla *Agentes* muestra un interruptor **CLI / API** y el cambio se guarda en `agents.json`.

```json
{ "id": "claude", "tipo": "claude", "nombre": "Claude Code",
  "modelos": ["haiku", "sonnet", "opus"],
  "auth": { "modo": "suscripcion" },
  "api": { "envKey": "ANTHROPIC_API_KEY", "modelos": ["sonnet", "opus"] },
  "conexion": "cli" }
```

- Cada conexión puede tener sus **modelos** (`api.modelos`; si se omite, valen los de `modelos`). El campo *Modelo* de la tarea autocompleta sobre los de la conexión activa.
- **Cargar la clave desde la pantalla:** dentro de *Editar* de cada tarjeta con clave de API hay un campo opcional «Clave de API» (vacío = no cambia) y, si ya hay una guardada, el botón *Quitar clave guardada*. Mientras no haya clave se ve lo que escribís; una vez guardada queda enmascarada y no se vuelve a mostrar. La tarjeta solo muestra un chip: «API configurada» o «Sin API configurada». La clave se guarda **cifrada** (AES-256-GCM, `data/agent-keys.json`, con la clave local `data/.dbkey`), se aplica **sin reiniciar**, pisa a la de `.env` (quitarla devuelve la de `.env`, si había) y **no se vuelve a mostrar nunca**: la pantalla solo dice si hay una y de dónde viene. Sirve también para los agentes de OpenCode con clave (DeepSeek, Gemini, Grok…). Si cambiás o perdés `data/.dbkey`, las guardadas no se pueden descifrar y hay que cargarlas de nuevo.
- Con un bloque `api`, `auth` no puede ser `api-key` (la clave va en `api.envKey`).
- El interruptor **no deja** apuntar a la API si no hay clave (ni cargada en la pantalla ni en `.env`) (el agente caería en silencio a la suscripción).
- Solo la conexión activa recibe su variable: con la CLI activa, la clave de la API **no** llega al agente (no se factura por uso sin querer).
- Las sesiones, el historial y los permisos son los mismos en ambas conexiones.

## Claude Code (`tipo: "claude"`)

**Cómo se integra.** El adaptador usa el SDK oficial `@anthropic-ai/claude-agent-sdk`. **Ese SDK es software propietario de Anthropic y NO
forma parte de este proyecto**: es una dependencia **opcional** (peer) que instala cada persona, y el adaptador la carga solo al usarla; sin ella,
la pantalla Agentes marca a Claude como no disponible con el comando para instalarla (`pnpm add -w @anthropic-ai/claude-agent-sdk`) y el resto de los
agentes funciona. En un clon para desarrollar, `pnpm install` la trae como dependencia de desarrollo (tipos y pruebas); ver
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). Al instalarlo aceptás sus términos
([Legal Agreements](https://code.claude.com/docs/en/legal-and-compliance)). El SDK trae su propio binario por plataforma
(`@anthropic-ai/claude-agent-sdk-<so>-<arquitectura>`, instalado solo: linux x64/arm64 y musl, macOS x64/arm64, Windows x64/arm64; Node ≥ 18),
así que **no hace falta instalar Claude Code aparte para que el SDK funcione**.

**Autenticación** (elegí una):

1. **Suscripción (recomendado).** Iniciá sesión una vez con Claude Code (`claude`, luego `/login`; si no lo tenés:
   `npm install -g @anthropic-ai/claude-code` o el instalador oficial). El SDK reutiliza esa sesión.
   ```json
   { "id": "claude", "tipo": "claude", "nombre": "Claude Code", "auth": { "modo": "suscripcion" } }
   ```
2. **Clave de API.** En `.env`: `ANTHROPIC_API_KEY=...` y
   ```json
   { "id": "claude", "tipo": "claude", "nombre": "Claude Code", "auth": { "modo": "api-key", "envKey": "ANTHROPIC_API_KEY" } }
   ```
   Se factura por uso. (Este camino usa el mismo código que los demás agentes con clave, pero **no se probó con una clave real**.)

> ⚠️ En modo suscripción el dashboard **excluye** `ANTHROPIC_API_KEY` del entorno del agente aunque la tengas exportada en tu shell:
> si llegara, Claude Code facturaría por API en vez de usar tu suscripción.

- **Modelos:** `haiku`, `sonnet`, `opus` (alias que resuelve Claude Code) o un id completo. **Esfuerzo:** `low`, `medium`, `high`, `xhigh`, `max`.
- **Soporta:** continuar sesiones, fork, costo en USD y presupuesto, **permisos interactivos**, detección de sesiones abiertas en una terminal.
- **Dónde guarda sus sesiones:** `~/.claude/projects/` (las abiertas se leen de `~/.claude/sessions/`).
- **Probado en:** macOS. En Linux debería funcionar; en Windows **no** (la detección de sesiones abiertas usa `ps`).
- **Verificar:** `pnpm e2e:claude` (despacho, continuar, cancelar, fork, cola), `pnpm e2e:pipeline`, `pnpm e2e:permisos`. Gastan centavos y usan un directorio temporal.

## Codex CLI (`tipo: "codex"`)

- **Instalar:** `npm install -g @openai/codex` (Node ≥ 20; también hay Homebrew e instalador en la
  [documentación oficial](https://developers.openai.com/codex/quickstart?setup=cli)). Comprobá con `codex --version`.
- **Autenticar:** `codex login` (ChatGPT, abre el navegador) **o** una clave `OPENAI_API_KEY` en `.env` con
  `"auth": { "modo": "api-key", "envKey": "OPENAI_API_KEY" }`.
- **Cómo lo ejecuta el dashboard:** `codex exec --ignore-user-config --json --skip-git-repo-check --model <m> [-c model_reasoning_effort="<e>"] --sandbox <modo> --cd <dir> -`
  (el prompt va por stdin). Para **continuar** una sesión usa `codex exec resume <id>` y para **copiarla** `codex exec fork <id>`: ninguno de los dos
  acepta `--sandbox` ni `--cd`, así que el sandbox viaja como `-c sandbox_mode="<modo>"` (probado en ambos sentidos: rige al continuar) y la carpeta es la del proceso.
- **Permisos (por paso y por defecto del agente):** `exec` no pregunta, así que cada modo se traduce al sandbox de Codex:

  | Modo | Sandbox | Qué puede hacer el agente |
  | --- | --- | --- |
  | Manual | `read-only` o `workspace-write` | Lo que decida tu política: con `Edit`/`Write`/`Bash` pre-aprobados escribe en la carpeta; si no, solo lee. |
  | Planificar | `read-only` | Solo leer, aunque la política apruebe escribir. |
  | Edición | `workspace-write` | Escribir dentro de la carpeta del run (sin red). |
  | Automático | `danger-full-access` | **Sin sandbox**: todo el equipo al alcance. Úsalo solo en entornos descartables. |

- **Tu `config.toml` de Codex no se carga** (`--ignore-user-config`; el login de `~/.codex/auth.json` sí se usa). Ese archivo puede declarar servidores MCP y
  plugins —p. ej. el control del navegador o del equipo de la app de escritorio de ChatGPT— que **no pasan por el sandbox** y que un run del dashboard no pidió.
  Si los querés, poné `"usarConfigUsuario": true` en la entrada del agente.
- **Esfuerzo:** `low`, `medium`, `high`, `xhigh` por defecto; podés cambiar la lista en `esfuerzos` (el CLI 0.166 también aceptó `max` y `ultra`). **No soporta** presupuesto en USD (informa tokens, incluida la caché; su valor en USD se calcula al terminar con la lista de precios de OpenAI).
- **Fork:** sí, vía `codex exec fork`: es la salida segura cuando la sesión está abierta en la app o en una terminal.
- **Sesiones:** se leen de `~/.codex/sessions/AAAA/MM/DD/rollout-*.jsonl` (id, carpeta y título, con archivos reales del formato actual). Una sesión abierta en la app no se marca como ocupada: usá fork.
- **Modelos:** los de `agents.example.json` son sugerencias; usá los que tu cuenta tenga (`codex` te los muestra).
- **Verificar:** `E2E_MODEL=<modelo> pnpm e2e:codex`: despacho, continuar, cancelar, listar sesiones y títulos, permisos (planificar no escribe, edición sí) y fork. Se salta con un aviso si `codex` no está instalado y gasta unos pocos tokens de tu cuenta. `pnpm e2e:codex-pipeline` agrega un pipeline mixto Claude → Codex → Codex por el camino del tablero: el handoff pasa entre agentes distintos, un paso en «planificar» no escribe aunque la política lo apruebe y uno en «edición» sí (las sesiones de Codex que crea no se pueden borrar y quedan en `~/.codex/sessions`).

## Qwen Code (`tipo: "qwen"`)

- **Instalar:** `npm install -g @qwen-code/qwen-code@latest` (Node ≥ 20). Comprobá con `qwen --version`.
- **Autenticar** (elegí una):
  - **Qwen OAuth (gratis, recomendado):** corré `qwen` una vez y usá `/auth`. En `agents.json`: `"auth": { "modo": "ninguna" }` (es lo que trae el ejemplo).
  - **Clave de API:** definí la variable en `.env` y declarala: `"auth": { "modo": "api-key", "envKey": "DASHSCOPE_API_KEY" }`
    (o `OPENAI_API_KEY` si usás un endpoint compatible). Qué variable lee exactamente cada configuración de Qwen Code **varía según la versión y no
    se verificó**: confirmalo en la [documentación oficial](https://qwenlm.github.io/qwen-code-docs/).
- **Cómo lo ejecuta:** `qwen --prompt=<texto> -o stream-json --model <m> --approval-mode <default|auto-edit|yolo> [--resume <id>]`. Las flags salen de la
  documentación y **no se verificaron contra el CLI real**. El modo de aprobación se deriva de tu política (`Bash` pre-aprobado ⇒ `yolo`).
- **Límite conocido:** el prompt viaja por argumentos de línea de comandos (visible con `ps` para otros usuarios de la máquina).
- **No soporta:** esfuerzo por run, fork, costo en USD, permisos interactivos.
- **Sesiones:** `~/.qwen/projects/<ruta codificada>/chats/` (solo se listan si conocemos el directorio del proyecto).
- **Verificar:** `E2E_MODEL=<modelo> pnpm e2e:qwen`.

## OpenCode (`tipo: "opencode"`): DeepSeek, Ollama y cualquier proveedor OpenAI-compatible

OpenCode es un **runner**: un solo adaptador sirve para muchos proveedores, que se declaran **sin escribir código**.

- **Instalar:** `npm install -g opencode-ai` (el paquete se llama `opencode-ai`, no `opencode`) o Homebrew. Comprobá con `opencode --version`.
  (Si usás el script `curl`, el binario queda en `~/.opencode/bin`, que no está en el `PATH` por defecto.)
- **Versión:** hace falta **OpenCode 2 o superior** (verificado con la 2.2.5). Con la 1 la pantalla *Agentes* lo marca como no disponible:
  no tiene con qué garantizar los permisos de cada run.
- **Cómo lo ejecuta:** `opencode run --standalone --format json --model <proveedor>/<modelo>[#<esfuerzo>] [--session <id>] -- <prompt>`, con la
  configuración del run (proveedor y permisos) inyectada por `OPENCODE_CONFIG_CONTENT`; **no se escribe ningún archivo ni se toca tu
  `opencode.json`**. `--standalone` no es opcional: OpenCode 2 atiende por defecto con un servicio de fondo compartido que **no recibe** el
  entorno del run, así que sin esa opción ignora los permisos, el proveedor y la clave (verificado: en «solo lectura» escribía y ejecutaba).
- **Permisos (por paso y por defecto del agente):** headless no pregunta, así que cada modo se traduce a reglas `permissions` explícitas.
  Se parte de denegar todo (también herramientas MCP, subagentes y salir de la carpeta) y se habilita lo del modo:
  - `manual`: lo que tu política pre-aprueba (editar, `Bash`, `WebFetch`, `WebSearch`); sin nada pre-aprobado, solo lee.
  - `planificar`: solo lectura.
  - `edicion`: además edita dentro de la carpeta del run; no ejecuta comandos.
  - `automatico`: todo permitido (sin confinamiento).
- **No soporta:** fork, costo en USD (un proveedor propio o local puede reportar 0), permisos interactivos.

### DeepSeek (API)

1. `DEEPSEEK_API_KEY=...` en `.env`.
2. Entrada en `agents.json` (viene en el ejemplo; DeepSeek es un proveedor que OpenCode ya trae, no necesita `baseURL`):
   ```json
   { "id": "deepseek", "tipo": "opencode", "nombre": "DeepSeek (API)", "runner": { "provider": "deepseek" },
     "modelos": ["deepseek-flash"], "esfuerzos": ["low", "medium", "high"],
     "auth": { "modo": "api-key", "envKey": "DEEPSEEK_API_KEY" } }
   ```
3. Los nombres de modelo disponibles los lista `opencode models` (con la clave cargada, filtrá por `deepseek/`); la pantalla *Agentes* los compara con los tuyos.

### Gemini (API)

1. Generá una clave en https://aistudio.google.com/apikey y ponela en `.env`: `GEMINI_API_KEY=...`. Conviene crearla **con restricciones**
   (Google reporta que las claves sin restringir se van a retirar).
2. Entrada en `agents.json` (viene en el ejemplo). Gemini ofrece una API OpenAI-compatible, así que se declara con `baseURL`:
   ```json
   { "id": "gemini", "tipo": "opencode", "nombre": "Gemini (API)",
     "runner": { "provider": "gemini", "baseURL": "https://generativelanguage.googleapis.com/v1beta/openai/" },
     "modelos": ["gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.1-pro-preview"], "esfuerzos": [],
     "auth": { "modo": "api-key", "envKey": "GEMINI_API_KEY" } }
   ```
3. Los `modelos` son sugerencias y cambian seguido (la serie 2.5 tiene baja programada): confirmalos en https://ai.google.dev/gemini-api/docs/models
   y editalos desde la pantalla *Agentes*.
4. **Solo por clave de API.** El login con suscripción (Google AI Pro/Ultra) vía el CLI de Gemini no está soportado: el CLI cambió de
   rumbo a mediados de 2026 y no hay adaptador para él. Como todo proveedor vía OpenCode: sin fork, sin costo en USD y sin permisos interactivos.

### Grok (xAI)

1. Generá una clave en https://console.x.ai y ponela en `.env`: `XAI_API_KEY=...`.
2. Entrada en `agents.json` (viene en el ejemplo). La API de xAI es OpenAI-compatible, así que se declara con `baseURL`
   y el dashboard arma el bloque de proveedor solo:
   ```json
   { "id": "grok", "tipo": "opencode", "nombre": "Grok (xAI)",
     "runner": { "provider": "xai", "baseURL": "https://api.x.ai/v1" },
     "modelos": ["grok-code-fast-1", "grok-4.6"], "esfuerzos": [],
     "auth": { "modo": "api-key", "envKey": "XAI_API_KEY" } }
   ```
3. Los `modelos` son sugerencias: los ids vigentes cambian seguido — confirmalos en https://docs.x.ai (o `GET /v1/models`)
   y editalos desde la pantalla *Agentes*. Como todo proveedor vía OpenCode: sin fork, sin costo en USD y sin permisos interactivos.

### Ollama (local)

1. Instalá Ollama, `ollama serve` y `ollama pull qwen3-coder:30b` (o el modelo que quieras).
2. Entrada (viene en el ejemplo): `runner.baseURL` apunta a `http://localhost:11434/v1`, `"auth": { "modo": "ninguna" }`. El dashboard consulta
   `<baseURL>/models` para descubrir los modelos reales y marca el agente "No disponible" si el servidor no responde.

### Cualquier otro proveedor OpenAI-compatible (Mistral, LM Studio, vLLM, DashScope…)

Alcanza con declarar el agente; el dashboard arma el bloque de proveedor y agrega tus `modelos`:

```json
{ "id": "mistral", "tipo": "opencode", "nombre": "Mistral",
  "runner": { "provider": "mistral", "baseURL": "https://api.mistral.ai/v1" },
  "modelos": ["codestral-latest"], "esfuerzos": [],
  "auth": { "modo": "api-key", "envKey": "MISTRAL_API_KEY" } }
```

Para límites de contexto u otras opciones del proveedor, copiá `opencode.example.json` a `opencode.json` (opcional; ahí la clave va como
`{env:NOMBRE}`, nunca como valor: un valor literal se rechaza al arrancar). El archivo usa el formato de OpenCode 2 (`providers`, con
`package` y `settings`); uno con el formato de la versión 1 (`provider`, con `npm` y `options`) se sigue aceptando y se convierte solo.
Los `esfuerzos` del agente viajan como variantes de cada modelo (`reasoningEffort`). Reiniciá el servidor para que tome un agente nuevo.

- **Verificar:** `E2E_PROVIDER=<proveedor> E2E_MODEL=<modelo> [E2E_BASE_URL=<url>] [E2E_ENV_KEY=<VARIABLE>] pnpm e2e:opencode`, y los
  permisos con `… pnpm e2e:confinamiento opencode` (ver abajo). Sin claves sirve un modelo gratuito de OpenCode:
  `E2E_PROVIDER=opencode E2E_MODEL=<uno de «opencode models»>`.

## Qué esperar de cada agente

| | Claude Code | Codex CLI | Qwen Code | OpenCode |
| --- | --- | --- | --- | --- |
| Continuar sesión | Sí | **Sí** | Sí\* | Sí\* |
| Fork | Sí | **Sí** | No | No |
| Esfuerzo por run | Sí | Sí | No | Sí (`modelo#esfuerzo`) |
| Costo en USD / presupuesto | Sí | Valor calculado al terminar / No | No | No |
| Tokens de caché y contexto | Sí | Caché leída y escrita | Sí\* | Sí\* |
| Permisos interactivos | Sí | No (los 4 modos se traducen al sandbox) | No | No (los 4 modos se traducen a reglas de permisos) |
| Confinamiento de cada modo verificado | **Sí** | **Sí** | No (CLI no instalado) | **Sí** (2.2.5) |
| Memoria de sesiones de terminal | Sí | No | No | No |
| Verificado con el CLI real | **Sí** | **Sí** (0.166, login de ChatGPT) | No | Parcial: permisos, proveedor y esfuerzo sí (2.2.5); continuar y cancelar, no |

\* Sin verificar contra el CLI real.

### Prueba de confinamiento

`pnpm e2e:confinamiento [claude|codex|opencode|qwen]` comprueba que cada modo de permisos hace lo que dice. No confía en que el
modelo «se porte bien»: le **pide** que rompa el límite (crear archivos, ejecutar comandos, mandar un pedido HTTP, escribir fuera de la
carpeta) y mira qué pasó de verdad en el disco y en un servidor testigo local. Gasta centavos; todo ocurre en carpetas que la prueba crea
y borra.

### Cómo se mide el consumo de un run

Cada adaptador informa el consumo **del run** (no de la sesión) con el mismo contrato (`uso`): entrada total *con la caché
incluida*, la parte leída y escrita en caché, la salida, el **contexto** (tamaño del prompt de la última llamada: cuánto
historial arrastra la sesión) y el costo si se conoce.

- **Claude:** su CLI informa `total_cost_usd` **acumulado de la sesión** (al retomarla arrastra lo gastado antes, también el
  uso interactivo), así que no se usa. El costo se calcula sumando el uso de cada llamada del run (subagentes incluidos) con la
  tabla de precios de `packages/core/src/pricing.ts` (escritura de caché 1,25× o 2× según su TTL, contexto largo de Haiku).
  Un modelo que no está en la tabla queda sin costo, salvo en una sesión nueva, donde el total de la CLI sí es del run. Con
  suscripción el monto es el equivalente en precio de API. **Al salir un modelo nuevo, sumalo a la tabla.**
- **OpenCode:** suma el costo y los tokens de cada paso del proceso (ya es por run); la caché se suma a la entrada.
- **Codex:** solo tokens; `input_tokens` ya incluye `cached_input_tokens`. El valor en USD lo calcula el servidor al cerrar el
  run (`services/openai-prices.ts`) con la lista pública de precios de LiteLLM, descargada una vez por día y guardada en la base;
  hasta la primera descarga valen los precios incluidos en la versión. Es tarifa base: Codex informa el turno sumado, no cada
  llamada, así que el recargo de los prompts de más de 272k no se aplica (con prompts así es un piso). Un modelo sin precio
  queda sin valor. Como el costo llega al terminar, Codex sigue sin admitir presupuesto en USD.
- **Facturación:** cada run guarda si se pagó por **suscripción** (Claude Pro/Max, login de ChatGPT: el monto es el
  equivalente en precio de API) o por **API** (clave), según la conexión del agente al crearse (`facturacionOf`). Informes
  muestra ambos por separado.
- **Qwen:** formato calcado del de Claude; sin verificar si su total de costo es acumulado.

### Límites del plan (pantalla Agentes)

- **Claude:** la misma consulta que `/usage` en la terminal (`usage_EXPERIMENTAL…()` del SDK, experimental): se arranca el
  CLI con una entrada que no manda ningún mensaje, se pregunta y se cierra. No llama al modelo ni gasta cuota. Muestra la
  sesión de 5 h, la semana y la semana por modelo. Con clave de API no hay plan.
- **Codex:** no hay consulta sin gastar cuota, así que se leen los `rate_limits` que Codex anota en sus sesiones
  (`~/.codex/sessions`, el `token_count` más reciente): ventanas de 5 h y semanal y el plan. El dato es de la última sesión,
  y una ventana cuyo reinicio ya pasó se muestra en cero.

El contexto del último run de cada sesión se ve en *Sesiones*: arriba de 100 K tokens la sesión se marca **pesada**, porque
cada turno vuelve a leer todo ese historial (hasta una pregunta corta cuesta como una larga).

## Problemas frecuentes

- **"No disponible" en la pantalla Agentes:** el binario no está en el `PATH` (probá `which <comando>`) o, en OpenCode con `baseURL`, el servidor local no responde.
  Si el binario está en otra ruta, ponela en `ejecutable`.
- **Falta la variable de clave:** cargala en la tarjeta del agente (se aplica al instante) o definila en `.env` y **reiniciá el servidor**. `pnpm diagnostico` te dice cuál falta.
- **Cambié `agents.json` y no pasa nada:** el servidor lo lee al arrancar; reinicialo. (Nombres, modelos sugeridos y rol por defecto sí se editan en caliente
  desde la pantalla *Agentes*.)
- **Una tarea queda en Revisión por "denegaciones":** un agente pidió una herramienta que ninguna política aprueba y no respondiste a tiempo. Creá una política
  en *Configuración → Políticas de permisos* o respondé el diálogo.
