# Cómo contribuir

Gracias por el interés. Es un proyecto personal y pequeño; las contribuciones que mejoran la fiabilidad, la seguridad o suman un agente son
bienvenidas. Antes de un cambio grande, abrí un issue para acordar el enfoque.

## Preparar el entorno

```bash
pnpm install
cp .env.example .env
cp agents.example.json agents.json && cp seeds.example.json seeds.json
pnpm verify          # typecheck + lint + tests + traducciones + privacidad + licencias
```

Necesitás Node ≥ 22 y pnpm ≥ 12. `pnpm verify` es **la puerta de entrada**: un cambio no se acepta si no pasa completo.

## Ramas y versiones

- **`main`**: lo publicado; cada versión sale de acá con su tag `vX.Y.Z`. **`develop`**: integración; los cambios nuevos entran acá.
- Trabajá en una rama `feature/<tema>` o `fix/<tema>` que parta de `develop` y abrí el PR contra `develop`. `main` se actualiza solo
  desde `develop` cuando se publica una versión.
- El CI (`pnpm verify` + `pnpm build`) tiene que estar en verde antes de integrar.
- **Versiones x.y.z**: x = mayor (cambios que rompen), y = funcionalidades nuevas (z vuelve a 0), z = parches de bugs. Cada cambio
  cerrado deja su entrada en `[Unreleased]` y sube la versión en el mismo commit: `pnpm version:minor` (funcionalidad) o
  `pnpm version:patch` (bug); `pnpm version:major` solo para cambios que rompen. El script actualiza todos los `package.json`
  y cierra `[Unreleased]` con la fecha; `pnpm verify` falla si los `package.json` y el CHANGELOG no coinciden.

## Licencia de las contribuciones

El proyecto está bajo [GNU AGPL v3](LICENSE). Al enviar un cambio aceptás que se distribuya bajo esa misma licencia.

## Reglas que se aplican de verdad

- **Cero deuda.** TypeScript estricto, ESLint sin advertencias, nada de `any` ni de `!` sobre cadenas opcionales.
- **Cada comportamiento tiene una prueba que puede fallar.** Antes de dar un cambio por bueno, rompé a propósito la defensa que agregaste
  (comentá la línea, invertí la condición) y comprobá que alguna prueba lo detecta. Si no falla, la prueba no prueba nada.
- **Nada de datos reales.** Ni nombres de proyectos o empleadores, ni rutas de tu home, ni claves, ni IPs privadas en lo versionado.
  `pnpm verify` ejecuta `scripts/check-privacy.mjs`. Usá nombres genéricos (`tienda`, `blog`, `/x/projects/Trabajo/...`).
  Podés listar tus propios términos sensibles en `.privacy-denylist` (gitignoreado) para que también se bloqueen.
- **La UI está en español** (rioplatense, voseo; es el idioma fuente) **y en inglés** (ver abajo). El código y los identificadores de dominio, en español.
- Commits en formato convencional (`feat:`, `fix:`, `docs:`…), explicando el *porqué* en el cuerpo.

## Textos de la interfaz (idiomas)

Todo texto visible pasa por `t()` y tiene su traducción al inglés (`apps/web/src/i18n/en/`); `pnpm i18n` (parte de
`pnpm verify`) lo comprueba. El texto en español es la clave. Ver [docs/IDIOMAS.md](docs/IDIOMAS.md).

## Agregar un agente

1. Implementá `AgentAdapter` (`packages/core/src/ports/agent-adapter.ts`) en `packages/adapters/src/<agente>/`.
2. **Declarar solo las capacidades que de verdad tiene** (`fork`, `reporteCosto`, `esfuerzos`, `aprobacionInteractiva`…). La UI y el servidor
   rechazan lo que un agente no soporta; declarar de más es mentirle a la persona. Marcá `resume: 'no-verificado'` hasta probarlo contra el CLI real.
3. Respetá el **contrato de eventos**: el primero es `inicio`, hay exactamente un `fin` y es el último, y cada `herramienta_fin` sigue a una `herramienta`.
4. Si lanza un proceso, usá `dispatchCli` (`packages/adapters/src/cli/cli-process.ts`): grupo de procesos, cancelación SIGINT → gracia → SIGKILL, un solo `fin`.
   Pasá el prompt por stdin o tras `--`, y validá con `assertFlagSafe` todo valor que vaya a la línea de comandos.
5. Probalo con un **binario simulado** (`makeFakeCli`: un proceso real que emite el formato documentado) y agregá un script `e2e:<agente>` que se
   **salte con un aviso** si el CLI no está instalado.
6. Registralo en `apps/server/src/adapters.ts`, el esquema de `packages/core/src/config.ts` y el README (matriz de agentes).

Un proveedor OpenAI-compatible **no necesita código**: se declara en `agents.json` con `tipo: "opencode"`.

## Agregar un motor de base de datos

Ver *Bases de datos* en el README: la suite `repos.contract.ts` define el comportamiento exigible a cualquier implementación.

## Pull requests

- Un cambio por PR, con sus pruebas y su entrada en `CHANGELOG.md` (sección *Unreleased*).
- Describí qué verificaste y **qué no pudiste verificar** (por ejemplo, contra un CLI que no tenés instalado).
- Si tocás algo de seguridad, explicá la amenaza y cómo la prueba la reproduce. Para vulnerabilidades, ver [SECURITY.md](SECURITY.md).
