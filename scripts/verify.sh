#!/usr/bin/env bash
# Gate de calidad del repo: typecheck + lint + tests + privacidad + licencias. Cada fase debe cerrar con esto en verde.
set -euo pipefail

cd "$(dirname "$0")/.."

# Homebrew instala node@22 keg-only; lo sumamos al PATH si hace falta.
if ! command -v node >/dev/null 2>&1 && [ -d /opt/homebrew/opt/node@22/bin ]; then
  export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:$PATH"
fi

step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }

step "typecheck"
pnpm -r --if-present typecheck

step "lint"
pnpm exec eslint .

step "tests"
pnpm exec vitest run

step "traducciones (todo texto de la interfaz pasa por t() y está en cada idioma)"
pnpm i18n

step "privacidad (sin datos laborales ni personales en lo versionado)"
node scripts/check-privacy.mjs

step "versionado (package.json y CHANGELOG alineados)"
node scripts/version.mjs --check

step "licencias de dependencias"
node scripts/check-licenses.mjs

printf '\n\033[32m✔ verify OK\033[0m\n'
