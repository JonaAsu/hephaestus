#!/usr/bin/env bash
# Hace que el tablero arranque solo al iniciar sesión en macOS (un LaunchAgent de tu usuario, sin permisos de admin).
# Deshacer: quitar-inicio-automatico.command.
source "$(dirname "$0")/lib.sh"

find_node
AGENT_LABEL="local.aisd.dashboard"
AGENT_FILE="$HOME/Library/LaunchAgents/$AGENT_LABEL.plist"
mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"

# El plist se arma con plutil (viene con macOS): corre iniciar.command sin abrir el navegador.
# AbandonProcessGroup: el lanzador deja el servidor corriendo y termina; sin esto launchd mataría al servidor con él.
rm -f "$AGENT_FILE"
plutil -create xml1 "$AGENT_FILE"
plutil -insert Label -string "$AGENT_LABEL" "$AGENT_FILE"
plutil -insert ProgramArguments -json "[\"$APP_DIR/iniciar.command\"]" "$AGENT_FILE"
plutil -insert EnvironmentVariables -json "{\"AISD_HOME\":\"$AISD_HOME\",\"AISD_NO_OPEN\":\"1\",\"AISD_NODE\":\"$NODE\",\"PATH\":\"$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin\"}" "$AGENT_FILE"
plutil -insert RunAtLoad -bool true "$AGENT_FILE"
plutil -insert AbandonProcessGroup -bool true "$AGENT_FILE"
plutil -insert StandardOutPath -string "$LOG_DIR/inicio-automatico.log" "$AGENT_FILE"
plutil -insert StandardErrorPath -string "$LOG_DIR/inicio-automatico.log" "$AGENT_FILE"
plutil -lint "$AGENT_FILE" >/dev/null

launchctl bootout "gui/$(id -u)/$AGENT_LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$AGENT_FILE"
echo "✔ El tablero va a arrancar solo al iniciar sesión (y ya quedó arrancando). Para deshacerlo: quitar-inicio-automatico.command"
