#!/usr/bin/env node
// Versión compilada del tablero, lista para abrir con doble clic:
//
//   pnpm release        → dist-release/hephaestus-<versión>/ y su .tar.gz
//
// Qué lleva: el servidor empaquetado con esbuild (un .mjs por comando), la UI compilada, las migraciones, los
// ejemplos de configuración, los lanzadores y un package.json + package-lock.json con las versiones EXACTAS de las
// dependencias que no se empaquetan:
//   - better-sqlite3: es nativo; se compila/descarga para el Node de la máquina donde se instala;
//   - @anthropic-ai/claude-agent-sdk: es propietario de Anthropic; no se redistribuye, se baja de npm en la máquina
//     de quien lo instala (el lanzador, la primera vez). Para el proyecto es opcional: sin él, los demás agentes andan.
// El lanzador corre `npm ci` la primera vez. Nada de esto toca tus datos: viven en AISD_HOME.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const name = `hephaestus-${version}`;
const out = join(root, 'dist-release', name);
const server = join(root, 'apps/server');

/**
 * Carpeta de una dependencia tal como la vería `from`: se recorren los node_modules hacia arriba, como hace Node.
 * (No se usa require.resolve: hay paquetes sin entrada raíz en "exports", como el SDK de MCP.)
 */
function packageDir(dep, from) {
  for (let dir = realpathSync(from); ; dir = dirname(dir)) {
    for (const candidate of [join(dir, 'node_modules', dep), basename(dir) === 'node_modules' ? join(dir, dep) : null]) {
      if (candidate !== null && existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    }
    if (dirname(dir) === dir) throw new Error(`No encontré ${dep} desde ${from}`);
  }
}

/** Versión instalada (la que pasó los tests) de una dependencia. */
const installedVersion = (dep, from) => JSON.parse(readFileSync(join(packageDir(dep, from), 'package.json'), 'utf8')).version;

const step = (text) => console.log(`\n▶ ${text}`);

step(`versión ${version}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'server'), { recursive: true });

step('UI (vite build)');
execFileSync('pnpm', ['--filter', '@aisd/web', 'build'], { cwd: root, stdio: 'inherit' });
cpSync(join(root, 'apps/web/dist'), join(out, 'web'), { recursive: true });

step('servidor (esbuild)');
const external = ['better-sqlite3', '@anthropic-ai/claude-agent-sdk', 'pg-native'];
const esbuild = await import('esbuild');
await esbuild.build({
  absWorkingDir: server,
  entryPoints: { main: 'src/main.ts', acceso: 'src/access-cli.ts', webhook: 'src/webhook-cli.ts', diagnostico: 'src/doctor.ts', backup: 'src/backup.ts',
  },
  outdir: join(out, 'server'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external,
  // Las dependencias CommonJS empaquetadas usan require(): en ESM hay que dárselo.
  banner: { js: "import { createRequire as __aisdCreateRequire } from 'node:module'; const require = __aisdCreateRequire(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
});

step('migraciones, ejemplos y licencias');
cpSync(join(server, 'drizzle'), join(out, 'migrations/sqlite'), { recursive: true });
cpSync(join(server, 'drizzle-pg'), join(out, 'migrations/pg'), { recursive: true });
mkdirSync(join(out, 'ejemplos'));
for (const file of ['agents.example.json', 'seeds.example.json', 'opencode.example.json', '.env.example']) cpSync(join(root, file), join(out, 'ejemplos', file));
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md', 'SECURITY.md']) cpSync(join(root, file), join(out, file));
cpSync(join(root, 'docs'), join(out, 'docs'), { recursive: true });

step('dependencias externas (versiones exactas)');
const sdkDir = packageDir('@anthropic-ai/claude-agent-sdk', join(root, 'packages/adapters'));
const sdk = installedVersion('@anthropic-ai/claude-agent-sdk', join(root, 'packages/adapters'));
const peerVersion = (dep) => installedVersion(dep, sdkDir);
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'hephaestus',
      version,
      private: true,
      license: 'AGPL-3.0-only',
      type: 'module',
      engines: { node: '>=22 <23' },
      dependencies: {
        'better-sqlite3': installedVersion('better-sqlite3', server),
        '@anthropic-ai/claude-agent-sdk': sdk,
        // Pares del SDK, fijados a lo que se probó (si no, npm elegiría la última compatible).
        '@anthropic-ai/sdk': peerVersion('@anthropic-ai/sdk'),
        '@modelcontextprotocol/sdk': peerVersion('@modelcontextprotocol/sdk'),
        zod: peerVersion('zod'),
      },
    },
    null,
    2,
  )}\n`,
);
// El lock con integridad: `npm ci` instala exactamente esto o falla.
execFileSync('npm', ['install', '--package-lock-only', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: out, stdio: 'inherit' });

step('lanzadores');
cpSync(join(root, 'scripts/release'), out, { recursive: true });
for (const file of ['iniciar.command', 'detener.command', 'instalar-inicio-automatico.command', 'quitar-inicio-automatico.command', 'lib.sh']) chmodSync(join(out, file), 0o755);

step('empaquetado');
const tarball = join(root, 'dist-release', `${name}-${process.platform}-${process.arch}.tar.gz`);
execFileSync('tar', ['-czf', tarball, '-C', join(root, 'dist-release'), name]);
console.log(`\n✔ ${out}\n✔ ${tarball}\n\nAbrí ${name}/iniciar.command (doble clic). La primera vez instala las dependencias (necesita Internet).`);
