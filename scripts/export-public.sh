#!/usr/bin/env bash
# Genera un repositorio NUEVO, con un único commit, a partir del árbol versionado actual (HEAD).
#
# Para qué: el historial de este repositorio puede conservar datos que ya se borraron del árbol (nombres de proyectos,
# rutas, fixtures viejos). Publicar el historial completo los filtraría. Este script publica solo el estado actual,
# verificado con la revisión de privacidad usando TUS términos locales (seeds.json / .privacy-denylist).
#
#   scripts/export-public.sh <carpeta-destino>      (la carpeta no debe existir o debe estar vacía)
#
# No hace push: revisá el resultado y publicalo vos.
set -euo pipefail

cd "$(dirname "$0")/.."
REPO="$(pwd)"
DEST="${1:?Uso: scripts/export-public.sh <carpeta-destino>}"

if ! command -v node >/dev/null 2>&1 && [ -d /opt/homebrew/opt/node@22/bin ]; then
  export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:$PATH"
fi

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Hay cambios sin commitear en lo versionado: commiteá (o descartá) antes de exportar, así lo exportado es exactamente HEAD." >&2
  exit 1
fi
if [ -e "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ]; then
  echo "La carpeta de destino ya existe y no está vacía: $DEST" >&2
  exit 1
fi

echo "▶ revisión de privacidad del árbol actual"
node scripts/check-privacy.mjs

VERSION="$(node -p "require('./package.json').version")"
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"

echo "▶ exportando HEAD (v$VERSION) a $DEST"
git archive HEAD | tar -x -C "$DEST"

(
  cd "$DEST"
  git init -q -b main
  git add -A
  git commit -q -m "Hephaestus v$VERSION"
  git tag -a "v$VERSION" -m "v$VERSION"
)

echo "▶ revisión de privacidad del repositorio exportado (con tus términos locales)"
node scripts/check-privacy.mjs --root "$DEST" --terms-from "$REPO"

COMMITS="$(git -C "$DEST" rev-list --count HEAD)"
echo
echo "Listo: $DEST ($COMMITS commit, tag v$VERSION). Revisalo y publicalo con:"
echo "  cd $DEST && git remote add origin <url> && git push -u origin main --tags"
