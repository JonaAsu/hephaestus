#!/usr/bin/env bash
# Funciones comunes de los lanzadores de la versión compilada. Se incluye con `source`.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Tus datos (configuración, base, claves, logs) viven aparte: actualizar la versión no los toca.
# Para usar los de una copia del repo: AISD_HOME=/ruta/al/repo ./iniciar.command
AISD_HOME="${AISD_HOME:-$HOME/.ai-services-dashboard}"
LOG_DIR="$AISD_HOME/logs"
PID_FILE="$AISD_HOME/servidor.pid"

fail() {
  printf '\n\033[31m✗ %s\033[0m\n' "$1" >&2
  exit 1
}

# Node 22: better-sqlite3 es nativo y se compila para un Node concreto.
find_node() {
  local candidate
  for candidate in "${AISD_NODE:-}" "$(command -v node 2>/dev/null || true)" /opt/homebrew/opt/node@22/bin/node /usr/local/opt/node@22/bin/node; do
    [ -n "$candidate" ] && [ -x "$candidate" ] || continue
    if [ "$("$candidate" -p 'process.versions.node.split(".")[0]')" = "22" ]; then
      NODE="$candidate"
      export PATH="$(dirname "$NODE"):$PATH"
      return 0
    fi
  done
  fail "Hace falta Node 22 (por ejemplo: brew install node@22). Si lo tenés en otro lado: AISD_NODE=/ruta/a/node"
}

# Puerto: el del .env de tus datos, o 8040.
read_port() {
  PORT=8040
  if [ -f "$AISD_HOME/.env" ]; then
    local value
    value="$(grep -E '^PORT=' "$AISD_HOME/.env" | tail -1 | cut -d= -f2 | tr -d '[:space:]"' || true)"
    [ -n "$value" ] && PORT="$value"
  fi
}

# ¿El proceso del pidfile es este tablero? (un pid viejo puede haberlo reusado otro programa)
running_pid() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE")"
  if kill -0 "$pid" 2>/dev/null && ps -o command= -p "$pid" | grep -q "$APP_DIR/server/main.mjs"; then
    echo "$pid"
    return 0
  fi
  return 1
}

health() {
  curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1
}
