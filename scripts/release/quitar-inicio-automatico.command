#!/usr/bin/env bash
# Deshace instalar-inicio-automatico.command. No detiene el tablero si está corriendo (para eso: detener.command).
source "$(dirname "$0")/lib.sh"

AGENT_LABEL="local.aisd.dashboard"
AGENT_FILE="$HOME/Library/LaunchAgents/$AGENT_LABEL.plist"
launchctl bootout "gui/$(id -u)/$AGENT_LABEL" 2>/dev/null || true
rm -f "$AGENT_FILE"
echo "✔ Ya no arranca solo al iniciar sesión."
