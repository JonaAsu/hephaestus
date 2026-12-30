#!/usr/bin/env bash
# Arranca el tablero (doble clic en Finder) y lo abre en el navegador. Si ya está corriendo, solo lo abre.
# Primera vez: instala las dependencias (necesita Internet) y crea tu configuración a partir de los ejemplos.
source "$(dirname "$0")/lib.sh"

find_node
mkdir -p "$AISD_HOME" "$LOG_DIR"

# Configuración inicial (nunca pisa la tuya).
[ -f "$AISD_HOME/.env" ] || cp "$APP_DIR/ejemplos/.env.example" "$AISD_HOME/.env"
[ -f "$AISD_HOME/agents.json" ] || cp "$APP_DIR/ejemplos/agents.example.json" "$AISD_HOME/agents.json"
[ -f "$AISD_HOME/seeds.json" ] || cp "$APP_DIR/ejemplos/seeds.example.json" "$AISD_HOME/seeds.json"
read_port

if running_pid >/dev/null && health; then
  echo "El tablero ya está corriendo en http://127.0.0.1:$PORT"
  [ -n "${AISD_NO_OPEN:-}" ] || open "http://127.0.0.1:$PORT"
  exit 0
fi
if lsof -ti "tcp:$PORT" >/dev/null 2>&1; then
  fail "El puerto $PORT ya lo usa otro programa (¿el tablero del repo?). Cambiá PORT en $AISD_HOME/.env."
fi

# Dependencias: exactamente las del package-lock.json (npm ci falla si algo no coincide).
# better-sqlite3 se recompila si se cambió de versión de Node.
STAMP="$APP_DIR/node_modules/.aisd-node"
if [ ! -f "$STAMP" ] || [ "$(cat "$STAMP")" != "$("$NODE" -p 'process.versions.modules')" ]; then
  echo "▶ Instalando dependencias (primera vez o Node nuevo)…"
  (cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund) || fail "No se pudieron instalar las dependencias. ¿Hay Internet?"
  "$NODE" -p 'process.versions.modules' > "$STAMP"
fi

echo "▶ Arrancando el tablero (datos en $AISD_HOME, log en $LOG_DIR/servidor.log)"
cd "$AISD_HOME"
AISD_APP_DIR="$APP_DIR" AISD_HOME="$AISD_HOME" WEB_DIST="$APP_DIR/web" \
  nohup "$NODE" "$APP_DIR/server/main.mjs" >> "$LOG_DIR/servidor.log" 2>&1 &
echo $! > "$PID_FILE"

for _ in $(seq 1 60); do
  if health; then
    echo "✔ Listo: http://127.0.0.1:$PORT"
    [ -n "${AISD_NO_OPEN:-}" ] || open "http://127.0.0.1:$PORT"
    exit 0
  fi
  kill -0 "$(cat "$PID_FILE")" 2>/dev/null || break
  sleep 0.5
done
tail -20 "$LOG_DIR/servidor.log" >&2
fail "El tablero no arrancó (arriba, el final del log)."
