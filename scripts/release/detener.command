#!/usr/bin/env bash
# Detiene el tablero que arrancó iniciar.command (solo ese proceso; termina ordenado lo que esté corriendo).
source "$(dirname "$0")/lib.sh"

if ! pid="$(running_pid)"; then
  echo "El tablero no está corriendo (desde esta carpeta)."
  rm -f "$PID_FILE"
  exit 0
fi
kill -TERM "$pid"
for _ in $(seq 1 40); do
  kill -0 "$pid" 2>/dev/null || { rm -f "$PID_FILE"; echo "✔ Detenido."; exit 0; }
  sleep 0.5
done
fail "No terminó en 20 s (pid $pid): revisá $LOG_DIR/servidor.log."
