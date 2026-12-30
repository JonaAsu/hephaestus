#!/usr/bin/env bash
# Escaneo de seguridad del propio tablero: dependencias, secretos y análisis estático.
# Las herramientas corren en contenedores efímeros (--rm, repo montado solo lectura): no se instala nada en la máquina.
# Sale con error si alguna encuentra algo. Los falsos positivos revisados viven en .gitleaksignore y en
# comentarios `nosemgrep` con su motivo, nunca en un apagado general.
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1 && [ -d /opt/homebrew/opt/node@22/bin ]; then
  export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:$PATH"
fi

GITLEAKS_IMAGE="${GITLEAKS_IMAGE:-zricethezav/gitleaks:v8.30.1}"
SEMGREP_IMAGE="${SEMGREP_IMAGE:-semgrep/semgrep:1.181.1}"

step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
failed=0

step "dependencias (pnpm audit)"
pnpm audit || failed=1

if ! docker info >/dev/null 2>&1; then
  printf '\n\033[31m✗ Docker no responde: gitleaks y semgrep corren en contenedores. Arrancá Docker y repetí.\033[0m\n'
  exit 1
fi

step "secretos en todo el historial de git (gitleaks)"
docker run --rm -v "$PWD:/repo:ro" -w /repo "$GITLEAKS_IMAGE" git . --log-opts=--all --redact --no-banner || failed=1

step "secretos en el árbol de trabajo, incluidos archivos sin versionar (gitleaks)"
# data/ guarda la base y las claves cifradas: si aparece algo en claro ahí, es un hallazgo real.
docker run --rm -v "$PWD:/repo:ro" -w /repo "$GITLEAKS_IMAGE" dir . --redact --no-banner || failed=1

step "análisis estático (semgrep: reglas generales, TypeScript, Node y GitHub Actions)"
# Los tests quedan fuera: sus «secretos» y regex dinámicas son fixtures a propósito.
docker run --rm -v "$PWD:/src:ro" -w /src "$SEMGREP_IMAGE" semgrep scan \
  --config p/default --config p/typescript --config p/nodejs \
  --metrics=off --error --quiet \
  --exclude node_modules --exclude dist --exclude dist-release --exclude data \
  --exclude '*.test.ts' --exclude '*.test.tsx' --exclude 'src/test' \
  . || failed=1

if [ "$failed" -ne 0 ]; then
  printf '\n\033[31m✗ El escaneo encontró problemas (ver arriba).\033[0m\n'
  exit 1
fi
printf '\n\033[32m✔ seguridad OK\033[0m\n'
