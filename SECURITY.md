# Seguridad

## Reportar una vulnerabilidad

**No abras un issue público.** Usá los *Security advisories* privados del repositorio (pestaña *Security → Report a vulnerability*).
Incluí qué versión usás, cómo reproducirlo y qué impacto tiene. Es un proyecto personal mantenido en tiempo libre: se responde en el
mejor esfuerzo, y un problema que permita ejecutar código o leer datos sin que la persona lo apruebe tiene prioridad sobre todo lo demás.

Solo se da soporte a la **última versión** publicada.

## Qué es este programa (y por qué importa)

Un servidor local que **ejecuta agentes de IA sobre tus repositorios**: editan archivos y corren comandos con tus permisos de usuario.
Es una superficie de alto impacto aunque no esté expuesta a internet. El diseño asume una sola persona en una máquina de confianza.

## Qué defiende

| Amenaza | Defensa |
| --- | --- |
| Una página web que abrís en tu navegador manda requests a `127.0.0.1` (CSRF) | El servidor valida `Origin` en cada request que cambia estado y en el handshake de WebSocket |
| Un dominio ajeno que resuelve a `127.0.0.1` (DNS rebinding) | Se valida `Host` contra una lista exacta (`127.0.0.1`, `localhost`, `[::1]` + el puerto) |
| Una página que enmarca la UI para que hagas clic en "Permitir" sin saberlo (clickjacking) | `X-Frame-Options: DENY` y `frame-ancestors 'none'` en toda respuesta; CSP estricta (`script-src 'self'`) |
| Una clave de API de tu shell llega a un agente y cambia la facturación | El entorno de cada agente se construye desde cero: lista blanca mínima + solo la variable que el agente declara |
| Secretos en lo que escribe un agente (logs, resúmenes, diffs, permisos) | Redactor de secretos antes de guardar o mostrar; los archivos que parecen secretos (`.env`, claves) no entran en los diffs |
| Salida de un agente que intenta ejecutar HTML/JS en la UI | Todo se muestra como texto; no se usa `innerHTML` |
| Un agente que usa una herramienta que no le diste | Política de auto-aprobación; lo demás se pregunta (o se deniega) y vence solo |
| Un repositorio hostil que hace ejecutar código al **servidor** desde su `.git/config` (`core.fsmonitor`, filtros, ganchos, programa de firmas, submódulos, remotos `ext::`) | Cada invocación de git anula los filtros y ganchos que declare el repositorio, `fsmonitor`, `hooksPath` y la verificación de firmas; no mira adentro de los submódulos y no usa la red. `git-hostil.test.ts` prueba cada camino con un repositorio preparado |
| Un valor tipo `--yolo` como "modelo" que active un modo sin confirmaciones del CLI | Se rechaza todo valor que empiece con `-` (HTTP, servicios y adaptadores) |
| Fórmulas en un CSV exportado (`=HYPERLINK(...)`) | Las celdas se neutralizan con un apóstrofo |
| Claves de API escritas en archivos de configuración | Solo se aceptan referencias `{env:NOMBRE}` |
| Otra máquina (o cualquiera en tu red) le habla al servidor | Por defecto escucha solo en `127.0.0.1`. Con `REMOTE_ACCESS` (ver `docs/ACCESO-REMOTO.md`) se filtra por la IP de origen del socket —solo las subredes declaradas, el resto recibe 403— y fuera de loopback se exige un token de 256 bits (`Bearer` o cookie `HttpOnly; SameSite=Strict`), comparado en tiempo constante, con bloqueo tras 10 intentos fallidos. La decisión se toma sobre la ruta que resolvió el router (una URL con `%61pi` no saltea el token) y el `Host` remoto también tiene que estar declarado |
| La contraseña de Postgres termina en un servidor ajeno | Cambiar host, puerto o usuario exige volver a escribirla: la guardada solo se usa contra el servidor para el que se cargó |
| Un servicio local redirige la descripción de una tarea fuera de la máquina | El mejorador de prompts no sigue redirecciones |
| Mejorar un prompt con un agente le da acceso a un proyecto | Consulta efímera en una carpeta temporal vacía, sin herramientas (Claude) o en solo lectura sin aprobaciones, con el entorno armado desde cero; la descripción sí viaja al proveedor del agente, como cualquier tarea (lo avisa la ayuda del ajuste) |
| El mapa del proyecto filtra secretos o sigue enlaces fuera del repo | El escaneo solo abre archivos regulares del repo (nunca enlaces simbólicos) y deja afuera `.env`, claves y similares; de cada archivo saca nombres, no contenido. Las descripciones opcionales mandan al modelo un fragmento por archivo con los secretos conocidos tachados |
| Un archivo del repo con órdenes manipula al modelo que lo describe, y de ahí al agente que lee el mapa | El prompt trata el contenido como datos, la descripción se limpia (una línea, sin formato) y se acota a 160 caracteres. Reduce el riesgo, no lo elimina: ver el límite 3 |
| Un agente escribe en su resumen algo que un plugin de Obsidian ejecutaría | Lo que el tablero copia al vault (descripciones, resúmenes) va sin bloques de código ni HTML; solo se reescriben archivos con su `aisd_id`, dentro del vault (con `.obsidian`, sin salir por enlaces simbólicos), y nunca se borra una nota |
| Un aviso por webhook falsificado o reenviado | Firma HMAC-SHA256 sobre fecha y cuerpo (el receptor verifica y rechaza lo viejo); el envío no sigue redirecciones |
| Claves de API cargadas desde la pantalla Agentes | Cifradas con AES-256-GCM en `data/agent-keys.json` (0600, gitignoreado) con la clave local `data/.dbkey`; la API no las devuelve nunca (solo «hay / de dónde viene»); se aplican a una copia del entorno, no a `process.env`. Como todo lo del servidor, un proceso de tu mismo usuario con acceso a `data/` puede descifrarlas |

## Límites conocidos (lo que NO defiende)

Estos son límites reales, decididos a conciencia o inherentes al diseño. Léelos antes de confiar en el programa.

1. **No hay autenticación de la API frente a otros procesos de tu usuario.** La guarda de `Host`/`Origin` frena a los *navegadores*; un
   proceso local (curl, un script, **un agente al que le diste `Bash`**) puede hablarle a `127.0.0.1:8040` sin `Origin` y, por ejemplo,
   aprobar sus propios permisos o ampliar su política. Un token no lo resolvería: cualquier proceso del mismo usuario podría leerlo de
   donde se guarde. **La política de permisos no es un sandbox frente a un agente con shell.** Si le das `Bash` a un agente, asumí que
   puede hacer todo lo que tu usuario puede hacer. Para aislamiento real hace falta un contenedor o un usuario aparte.
2. **Otros usuarios de la misma máquina** pueden alcanzar `127.0.0.1:8040`. Usalo en una máquina de una sola persona. Lo mismo vale para
   los **contenedores de Docker Desktop**: los que llegan por `host.docker.internal` pueden entrar como loopback.
3. **Inyección de prompts entre pasos.** En un pipeline, el resumen y el diff del paso N entran en el prompt del paso N+1 (que puede ser otro
   proveedor). Un archivo del repo con instrucciones maliciosas puede influir en el agente siguiente, y también en las descripciones del mapa del proyecto, que entran al prompt de las sesiones nuevas. El redactor y la exclusión de archivos
   secretos reducen el riesgo de fuga, no el de manipulación.
4. **El redactor no es infalible.** Cubre los formatos comunes (Anthropic, OpenAI, GitHub, AWS, Google, Stripe, Slack, JWT, Bearer, claves
   PEM) y todos los secretos que conoce el servidor (las claves de todos los agentes, el token de acceso y la contraseña de Postgres), pero no formas codificadas (base64, URL) ni claves con un formato propio.
5. **Qwen Code recibe el prompt por argumentos de línea de comandos**, visible para otros usuarios locales con `ps`. Codex y OpenCode lo
   reciben por stdin o tras `--`.
6. **Codex en modo «Automático» corre sin sandbox** (`danger-full-access`) y, si activás `usarConfigUsuario`, carga los servidores MCP y plugins de tu `~/.codex/config.toml` (p. ej. control del navegador o del equipo), que tampoco pasan por el sandbox. Por defecto el dashboard **no** carga ese archivo (`--ignore-user-config`).
7. **Los datos están en claro en disco**, legibles solo por tu usuario (`data/dashboard.db`, `data/runs/`, `data/mapas/`): prompts, resúmenes, diffs, rutas y el mapa de tus repos (nombres de archivos, rutas, funciones y descripciones). Protegelos con el cifrado de
   disco del sistema y no subas copias de seguridad a lugares compartidos.
8. **Los CLIs de terceros son código de terceros**: Codex, Qwen Code y OpenCode se ejecutan con tu usuario y se confía en ellos; el
   dashboard no los aísla. Los formatos de salida de Qwen Code y OpenCode se implementaron según su documentación y **no se verificaron contra
   los binarios reales** (ver el README); el de Codex sí (0.166).
9. **`opencode.json`** valida que `apiKey` sea una referencia `{env:X}`, pero otros campos (por ejemplo `options.headers`) podrían llevar un
   token literal; no pongas valores secretos ahí.
10. **El token de acceso y la clave de cifrado viven en `data/`**, al alcance de tu usuario (y de un agente con shell). El Keychain de macOS
   está pendiente; mientras, no le des a un agente acceso a la carpeta del dashboard.

## Recomendaciones de uso

- Dejá **activados los permisos interactivos** y mantené las políticas mínimas (`Read`, `Edit`, `Write`); evitá `Bash` global y los patrones amplios.
- Corré el dashboard solo mientras lo usás. Si lo usás desde otra máquina, hacelo solo por la VPN (`REMOTE_ACCESS` con la subred de WireGuard, nunca la LAN entera) y nunca detrás de un proxy local: el proxy haría que todo llegue como loopback, que no pide token.
- Corré `pnpm seguridad` (dependencias, secretos en el historial y análisis estático, en contenedores efímeros) antes de cada versión.
- Revisá siempre lo que queda en **Revisión** (denegaciones, cancelaciones, tiempos excedidos) antes de dar una tarea por buena.
- Antes de publicar tu propio fork, corré `pnpm verify`: incluye una revisión de que no haya datos personales ni laborales en lo versionado.
