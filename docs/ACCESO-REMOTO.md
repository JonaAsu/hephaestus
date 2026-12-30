# Acceso desde otra máquina (WireGuard)

Por defecto el tablero escucha solo en `127.0.0.1`: nada fuera de esta máquina lo alcanza. Esta guía lo abre a **una
segunda PC por una VPN WireGuard**, con token. No es un login de personas (eso llega más adelante): es la llave de la
máquina.

## Cómo funciona

Con `REMOTE_ACCESS` definido, el servidor escucha en todas las interfaces y cada request pasa por dos filtros:

1. **Red.** La IP de origen del socket tiene que ser loopback o caer en una de las subredes declaradas. Cualquier otra
   (la LAN, el Wi-Fi público) recibe `403` sin más detalle. Se mira el socket, no un header: no se puede falsear.
2. **Token.** Desde fuera de loopback hace falta el token de acceso:
   - el navegador de la otra PC lo pega una vez en la pantalla de acceso y queda una cookie `HttpOnly; SameSite=Strict`
     (30 días);
   - el MCP y los scripts mandan `Authorization: Bearer <token>`.

   Desde esta misma máquina todo sigue igual, sin token. Tras 10 intentos fallidos, la IP queda bloqueada 15 minutos.

La guarda anti CSRF/DNS-rebinding sigue firme: el `Host` con que llega la otra PC tiene que estar en `ALLOWED_HOSTS`, y un
`POST` con un `Origin` que no sea ese se rechaza aunque traiga una cookie válida.

## Paso a paso

En los ejemplos, la subred de WireGuard es `100.64.0.0/24`, el equipo que corre el tablero es `100.64.0.1` y la otra PC
es `100.64.0.2`. Usá los tuyos.

1. **WireGuard.** Levantá el túnel entre las dos PCs y comprobá desde la otra con `ping 100.64.0.1`. Conviene que el
   `AllowedIPs` del peer de la otra PC sea solo su IP (`100.64.0.2/32`).
2. **`.env` del equipo del tablero:**

   ```
   REMOTE_ACCESS=100.64.0.0/24
   ALLOWED_HOSTS=100.64.0.1:8040
   ```

   Si la subred tiene más equipos, declarar solo la IP de la otra PC (`REMOTE_ACCESS=100.64.0.2/32`) es más estricto.
3. **Reiniciá el tablero.** En el log aparece `acceso remoto ENCENDIDO` con las redes y los hosts. El token se crea
   solo la primera vez en `data/.access-token` (permisos 0600) y **nunca se escribe en el log**.
4. **El token:** `pnpm acceso` lo imprime. Pasalo a la otra PC por un canal seguro (no por chat).
5. **Desde la otra PC:** abrí `http://100.64.0.1:8040`, pegá el token y listo.

## Rotar el token

`pnpm acceso --rotar` genera uno nuevo. **Reiniciá el tablero** para que el anterior deje de valer. Las cookies de los
navegadores remotos quedan inválidas y vuelven a pedirlo.

## Qué NO hacer

- **No pongas un proxy local delante** (nginx, Caddy, un túnel tipo ngrok/cloudflared). Todo llegaría desde loopback, que
  no pide token. Si alguna vez hace falta, primero hay que agregar el login.
- **No declares la LAN entera** (toda tu red local) ni `0.0.0.0/0`: el token sería la única barrera. Las subredes válidas
  van de `/8` a `/32`, y solo IPv4.
- **No expongas el puerto a Internet.** El tablero ejecuta agentes con acceso a tus repos: quien tenga el token puede
  encolar tareas.

## Dos PCs, dos tableros

Los agentes corren donde está el código. Si la segunda PC solo **usa** el tablero (mirar, crear y encolar tareas sobre los
repos de la primera), alcanza con lo de arriba. Si la segunda PC tiene **sus propios repos**, que corra su propio tablero:
cada uno ejecuta lo suyo y se pueden consultar entre sí por la API o el MCP con el token del otro. No hay un worker
distribuido sobre una misma cola a propósito: dos procesos tomando tareas de la misma base necesitarían locks entre
máquinas, y es la clase de error que no se ve hasta que una tarea corre dos veces.
