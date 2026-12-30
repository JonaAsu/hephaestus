import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { lstat, mkdtemp, readlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Foto del árbol de trabajo de un repositorio en un instante: el árbol git que lo representa. */
export interface RepoSnapshot {
  raiz: string;
  arbol: string;
}

export interface RepoDiff {
  raiz: string;
  archivos: Array<{ estado: string; ruta: string }>;
  lineas: number;
  /** Árboles de antes y después: con ellos se puede deshacer el cambio. */
  base?: string;
  despues?: string;
}

/**
 * El contenido de un repositorio lo escribe, en última instancia, un AGENTE: puede dejar un `.git/config` o un
 * `.gitattributes` maliciosos. Estas opciones anulan los puntos por los que git ejecutaría un comando arbitrario
 * al ser invocado POR EL SERVIDOR (que corre sin sandbox y sin pasar por ninguna aprobación):
 *  - core.fsmonitor: programa que git lanza al refrescar el índice;
 *  - core.hooksPath: hooks;
 *  - log.showSignature: haría correr `gpg.program` al leer un commit firmado;
 *  - core.untrackedCache / core.pager / core.editor: desvíos secundarios.
 * Lo que lleva un nombre que elige el repositorio (filtros y ganchos) se anula en `disarm`.
 */
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.untrackedCache=false', '-c', 'core.pager=cat', '-c', 'core.editor=true', '-c', 'log.showSignature=false', '-c', 'commit.gpgSign=false'];

const GIT_ENV = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  PATH: process.env['PATH'] ?? '',
  HOME: process.env['HOME'] ?? '',
  LC_ALL: 'C',
  // Nunca preguntar nada ni esperar por locks opcionales: esto corre en segundo plano.
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  // Ni la configuración global ni la del sistema (el usuario puede tener filtros o hooks propios).
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  // Nada de acá usa la red: un objeto que falta es un error, no un pedido al remoto que diga el repositorio (`ext::…`).
  GIT_NO_LAZY_FETCH: '1',
  GIT_ALLOW_PROTOCOL: 'none',
  ...extra,
});

/**
 * Anula los programas que la configuración del repositorio define con un nombre propio, así que no hay una lista fija
 * que apagar: filtros (`filter.<x>.clean|smudge|process`, que corren también en `status`, `diff`, `apply` y
 * `worktree add`) y ganchos (`hook.<x>.command`, git 2.54+; `core.hooksPath` no los frena). Leer la configuración no
 * ejecuta nada. Va por variables y no con `-c`, que corta mal una clave con `=` en el nombre.
 */
async function disarm(cwd: string): Promise<Record<string, string>> {
  let keys: string[];
  try {
    const { stdout } = await execFileAsync('git', ['config', '-z', '--name-only', '--get-regexp', '^(filter|hook)\\.'], { cwd, env: GIT_ENV(), maxBuffer: 16 * 1024 * 1024 });
    keys = stdout.split('\0').filter((key) => key !== '');
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return {}; // no hay ninguna
    throw error; // sin saber qué anular no se corre nada
  }
  const off = new Map<string, string>();
  for (const key of keys) {
    const owner = key.slice(0, key.lastIndexOf('.'));
    if (key.startsWith('hook.')) off.set(`${owner}.enabled`, 'false');
    else for (const [name, value] of [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']] as const) off.set(`${owner}.${name}`, value);
  }
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(off.size) };
  [...off].forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await execFileAsync('git', [...SAFE_CONFIG, ...args], { cwd, env: GIT_ENV({ ...(await disarm(cwd)), ...env }), maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** Ejecuta git con stdin y devuelve stdout (para `hash-object --stdin-paths` y `update-index --index-info`). */
async function gitWithInput(cwd: string, args: string[], input: string | Buffer, extra: Record<string, string> = {}): Promise<string> {
  const env = { ...(await disarm(cwd)), ...extra };
  return new Promise((resolveRun, reject) => {
    const child = spawn('git', [...SAFE_CONFIG, ...args], { cwd, env: GIT_ENV(env), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolveRun(stdout) : reject(new Error(`git ${args[0]} terminó con código ${code}: ${stderr.trim()}`))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

/** Rutas cuyo contenido NO debe viajar en un diff (ni a la UI ni al prompt del paso siguiente): suelen ser secretos. */
export const SECRET_PATH = /(^|\/)(\.env(\..*)?|\.npmrc|\.pypirc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|[^/]*\.(pem|key|p12|pfx|keystore|jks))$/i;

/**
 * Raíz del repositorio que contiene `cwd`, o null si no está dentro de uno (o no hay git). También null si el
 * repositorio que la contiene IGNORA esa carpeta (p. ej. `projects/` en un repo de configuración): su foto no
 * vería ningún archivo de `cwd` y el diff diría «sin cambios» aunque el agente haya escrito.
 */
export async function findRepoRoot(cwd: string): Promise<string | null> {
  let raiz: string;
  try {
    raiz = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  } catch {
    return null;
  }
  if (raiz === '') return null;
  try {
    await git(cwd, ['check-ignore', '-q', '.']);
    return null; // exit 0: la carpeta está ignorada
  } catch {
    return raiz; // exit 1: no está ignorada
  }
}

/**
 * Archivos de `cwd` (rutas relativas a esa carpeta): lo versionado más lo nuevo que no está ignorado. Lanza si
 * `cwd` no está dentro de un repositorio. Solo lista nombres: no lee contenido ni corre filtros.
 */
export async function listRepoFiles(cwd: string): Promise<string[]> {
  const out = await git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(out.split('\0').filter((path) => path !== ''))].sort();
}

/**
 * Cuáles de estas rutas (relativas a `cwd`) ignora el repo; lo versionado nunca cuenta como ignorado. Vacío si `cwd`
 * no está en un repo o no hay ninguna (`check-ignore` termina con código 1 en ese caso).
 */
export async function ignoredPaths(cwd: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const out = await gitWithInput(cwd, ['check-ignore', '-z', '--stdin'], `${paths.join('\0')}\0`).catch(() => '');
  return new Set(out.split('\0').filter((path) => path !== ''));
}

/** Consultas con las rutas tomadas al pie de la letra (`GIT_OPTIONAL_LOCKS=0` ya evita que escriban el índice de paso). */
const readGit = (cwd: string, args: string[]): Promise<string> => git(cwd, ['--literal-pathspecs', ...args]);
/** Mirar adentro de un submódulo es correr git con la configuración de ESE repositorio, que nadie anuló. */
const IGNORE_SUBMODULES = '--ignore-submodules=dirty';
const DIFF_FLAGS = [IGNORE_SUBMODULES, '--no-color', '--no-ext-diff', '--no-textconv', '--relative'];

export interface WorkingChange {
  ruta: string;
  rutaAnterior: string | null;
  /** Las dos letras de `git status --porcelain` (índice y árbol de trabajo). */
  x: string;
  y: string;
}

/** Lo que `git status --porcelain -z` dice de `cwd`, con las rutas relativas a esa carpeta. */
export async function workingChanges(cwd: string): Promise<WorkingChange[]> {
  const prefix = (await readGit(cwd, ['rev-parse', '--show-prefix'])).trim();
  const relative = (path: string): string => (path.startsWith(prefix) ? path.slice(prefix.length) : path);
  const tokens = (await readGit(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', IGNORE_SUBMODULES, '--', '.'])).split('\0');
  const changes: WorkingChange[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const x = token[0]!;
    const y = token[1]!;
    // Un renombre o copia trae la ruta anterior como el token siguiente.
    const anterior = x === 'R' || x === 'C' || y === 'R' || y === 'C' ? (tokens[(i += 1)] ?? null) : null;
    changes.push({ ruta: relative(token.slice(3)), rutaAnterior: anterior === null ? null : relative(anterior), x, y });
  }
  return changes;
}

/** Rama actual y distancia a la remota; null donde no aplica. */
export async function branchState(cwd: string): Promise<{ rama: string | null; adelante: number | null; atras: number | null }> {
  const rama = (await readGit(cwd, ['branch', '--show-current']).catch(() => '')).trim();
  try {
    const [atras, adelante] = (await readGit(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])).trim().split(/\s+/).map(Number);
    return { rama: rama === '' ? null : rama, adelante: adelante ?? null, atras: atras ?? null };
  } catch {
    return { rama: rama === '' ? null : rama, adelante: null, atras: null };
  }
}

export interface GitBranch {
  nombre: string;
  actual: boolean;
  remota: boolean;
  fecha: number | null;
}

/**
 * Las ramas del repo: primero las locales (la actual al frente, el resto de la más reciente a la más vieja) y después
 * las remotas que no tienen copia local, sin `origin/HEAD`. Solo lee referencias: no consulta la red.
 */
export async function listBranches(cwd: string): Promise<GitBranch[]> {
  const out = await readGit(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%1f%(refname:short)%1f%(HEAD)%1f%(committerdate:unix)', 'refs/heads', 'refs/remotes']).catch(() => '');
  const rows = out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [ref = '', corto = '', head = '', fecha = ''] = line.split('\x1f');
      return { ref, corto, actual: head === '*', fecha: fecha === '' ? null : Number(fecha) * 1000 };
    });
  const locales = rows.filter((row) => row.ref.startsWith('refs/heads/'));
  const nombres = new Set(locales.map((row) => row.ref.slice('refs/heads/'.length)));
  const remotas = rows.filter((row) => row.ref.startsWith('refs/remotes/') && !row.ref.endsWith('/HEAD') && !nombres.has(row.ref.split('/').slice(3).join('/')));
  return [
    ...locales.filter((row) => row.actual),
    ...locales.filter((row) => !row.actual),
    ...remotas,
  ].map((row) => ({ nombre: row.corto, actual: row.actual, remota: row.ref.startsWith('refs/remotes/'), fecha: row.fecha }));
}

/** Los últimos commits que tocaron `cwd`; vacío en un repo sin commits. */
export async function recentCommits(cwd: string, limit: number): Promise<Array<{ hash: string; corto: string; autor: string; fecha: number; mensaje: string }>> {
  const out = await readGit(cwd, ['log', `-n${limit}`, '-z', '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s', '--', '.']).catch(() => '');
  return out
    .split('\0')
    .filter((line) => line !== '')
    .map((line) => {
      const [hash = '', corto = '', autor = '', fecha = '0', mensaje = ''] = line.split('\x1f');
      return { hash, corto, autor, fecha: Number(fecha) * 1000, mensaje };
    });
}

/** El diff de un cambio sin commitear; `nuevo` = sin seguimiento, que git solo muestra comparándolo contra nada. */
export async function workingDiff(cwd: string, change: { ruta: string; rutaAnterior: string | null; nuevo: boolean }): Promise<string> {
  if (change.nuevo) {
    // Con diferencias, `--no-index` termina con código 1: no es un fallo y el diff sale igual.
    return git(cwd, ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--', '/dev/null', change.ruta]).catch((error: { stdout?: string }) => {
      if (typeof error.stdout === 'string') return error.stdout;
      throw error;
    });
  }
  const base = (await headCommit(cwd)) === null ? ['--cached'] : ['HEAD'];
  return readGit(cwd, ['diff', ...DIFF_FLAGS, '-M', ...base, '--', change.ruta, ...(change.rutaAnterior === null ? [] : [change.rutaAnterior])]);
}

/** Qué archivos de `cwd` tocó un commit. Lanza si el commit no existe. */
export async function commitFiles(cwd: string, hash: string): Promise<string[]> {
  const out = await readGit(cwd, ['show', '--format=', '--name-only', '-z', '--relative', '-m', '--first-parent', hash, '--', '.']);
  return [...new Set(out.split('\0').filter((path) => path !== ''))];
}

/** El diff de un commit, solo de esas rutas. */
export function commitDiff(cwd: string, hash: string, paths: readonly string[]): Promise<string> {
  return readGit(cwd, ['show', '--format=', ...DIFF_FLAGS, '-m', '--first-parent', hash, '--', ...paths]);
}

/**
 * Fotografía el árbol de trabajo COMPLETO (lo versionado, lo modificado y lo nuevo no ignorado) sin tocar nada
 * del usuario ni ejecutar nada del repositorio: no usa `git add` (que correría los filtros `clean` definidos en
 * `.git/config` + `.gitattributes`) sino que lista los archivos, calcula sus blobs con `hash-object --no-filters`
 * y arma un índice TEMPORAL a mano. No crea commits, no mueve ramas ni toca el índice real; solo quedan objetos
 * sin referencia, que git recolecta solo. Los archivos que parecen secretos (`.env`, claves) se omiten.
 */
export async function snapshotWorkingTree(raiz: string): Promise<RepoSnapshot> {
  const scratch = await mkdtemp(join(tmpdir(), 'aisd-index-'));
  const index = join(scratch, 'index');
  try {
    const listed = (await git(raiz, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter((p) => p !== '');
    const paths = [...new Set(listed)].filter((p) => !p.endsWith('/') && !SECRET_PATH.test(p));

    const entries: Array<{ mode: string; path: string; sha: string }> = [];
    const regular: Array<{ mode: string; path: string }> = [];
    for (const path of paths) {
      let info;
      try {
        info = await lstat(join(raiz, path));
      } catch {
        continue; // borrado entre el listado y la lectura
      }
      if (info.isSymbolicLink()) {
        // Un enlace se versiona como un blob con el DESTINO (no se sigue): hash-object con la ruta leería el destino.
        const sha = (await gitWithInput(raiz, ['hash-object', '-w', '--no-filters', '--stdin'], await readlink(join(raiz, path)))).trim();
        entries.push({ mode: '120000', path, sha });
      } else if (info.isFile()) {
        if (path.includes('\n')) continue; // --stdin-paths es por líneas: una ruta con salto de línea no se puede pasar
        regular.push({ mode: (info.mode & 0o111) !== 0 ? '100755' : '100644', path });
      }
      // directorios (submódulos y repos anidados): fuera del alcance de la foto
    }

    if (regular.length > 0) {
      const hashes = (await gitWithInput(raiz, ['hash-object', '-w', '--no-filters', '--stdin-paths'], `${regular.map((r) => r.path).join('\n')}\n`))
        .split('\n')
        .filter((l) => l !== '');
      if (hashes.length !== regular.length) throw new Error('hash-object devolvió una cantidad inesperada de hashes');
      regular.forEach((r, i) => entries.push({ mode: r.mode, path: r.path, sha: hashes[i]! }));
    }

    if (entries.length > 0) {
      await gitWithInput(raiz, ['update-index', '--add', '-z', '--index-info'], entries.map((e) => `${e.mode} ${e.sha}\t${e.path}\0`).join(''), { GIT_INDEX_FILE: index });
    }
    const arbol = (await git(raiz, ['write-tree'], { GIT_INDEX_FILE: index })).trim();
    return { raiz, arbol };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Raíces git distintas de un conjunto de directorios, y los directorios que no están en ninguna (`sinRepo`). */
export async function uniqueRepoRoots(cwds: readonly string[]): Promise<{ roots: string[]; sinRepo: string[] }> {
  const unique = [...new Set(cwds)];
  const roots = await Promise.all(unique.map((cwd) => findRepoRoot(cwd)));
  return {
    roots: [...new Set(roots.filter((r): r is string => r !== null))],
    sinRepo: unique.filter((_, i) => roots[i] === null),
  };
}

function parseNameStatus(text: string): RepoDiff['archivos'] {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [estado = '?', ...paths] = line.split('\t');
      // Renombres: "R100\tviejo\tnuevo" → se muestra como "viejo → nuevo".
      return { estado: estado.charAt(0), ruta: paths.join(' → ') };
    });
}

/**
 * Diferencias entre dos fotos del mismo repositorio. El diff COMPLETO se agrega, en streaming, a `out`
 * (puede pesar cientos de MB: nunca se carga en memoria). Devuelve null si no hubo cambios.
 */
export async function diffSnapshots(base: RepoSnapshot, despues: RepoSnapshot, out: NodeJS.WritableStream): Promise<RepoDiff | null> {
  if (base.arbol === despues.arbol) return null;
  const archivos = parseNameStatus(await git(base.raiz, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--name-status', base.arbol, despues.arbol]));

  out.write(`# ===== repositorio: ${base.raiz} =====\n`);
  let lineas = 0;
  const env = GIT_ENV(await disarm(base.raiz));
  await new Promise<void>((resolveStream, reject) => {
    const child = spawn('git', [...SAFE_CONFIG, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', base.arbol, despues.arbol], {
      cwd: base.raiz,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk: Buffer) => {
      for (const byte of chunk) if (byte === 0x0a) lineas++;
      out.write(chunk);
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolveStream() : reject(new Error(`git diff terminó con código ${code}: ${stderr.trim()}`))));
  });
  return { raiz: base.raiz, archivos, lineas, base: base.arbol, despues: despues.arbol };
}

export const openAppend = (path: string): ReturnType<typeof createWriteStream> => createWriteStream(path, { flags: 'a' });

// --- Commits del trabajo de una tarea ---------------------------------------------------------------

export interface GitIdentity {
  nombre: string;
  email: string;
}

/**
 * La identidad que git usaría en ese repositorio (su configuración local o la global de la persona). Es la única
 * lectura que mira la configuración global: `config --get` no ejecuta nada. null si falta nombre o email.
 */
export async function readGitIdentity(raiz: string): Promise<GitIdentity | null> {
  const read = async (key: string): Promise<string> => {
    try {
      const { stdout } = await execFileAsync('git', ['config', '--get', key], {
        cwd: raiz,
        env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      });
      return stdout.trim();
    } catch {
      return '';
    }
  };
  const [nombre, email] = await Promise.all([read('user.name'), read('user.email')]);
  return nombre === '' || email === '' ? null : { nombre, email };
}

/** ¿Es un nombre de rama válido para git? (`check-ref-format --branch`, sin depender del repo). */
export async function isValidBranchName(raiz: string, rama: string): Promise<boolean> {
  if (rama.startsWith('-') || rama.startsWith('@')) return false;
  try {
    await git(raiz, ['check-ref-format', '--branch', rama]);
    return true;
  } catch {
    return false;
  }
}

/** SHA de la punta de una rama local, o null si no existe. */
export async function branchTip(raiz: string, rama: string): Promise<string | null> {
  try {
    return (await git(raiz, ['rev-parse', '--verify', '--quiet', `refs/heads/${rama}^{commit}`])).trim() || null;
  } catch {
    return null;
  }
}

/** `HEAD` del repositorio de `raiz`; null si todavía no tiene commits o no es un repositorio. */
/**
 * La URL del remoto `origin` del repo, sin credenciales embebidas (`https://usuario:token@host/…` → `https://host/…`):
 * va a la pantalla y a la base. null si la carpeta no es un repo o no tiene `origin`.
 */
export async function originUrl(cwd: string): Promise<string | null> {
  const raw = (await git(cwd, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
  if (raw === '') return null;
  return raw.replace(/^(https?:\/\/)[^/@]*@/i, '$1');
}

export async function headCommit(raiz: string): Promise<string | null> {
  try {
    return (await git(raiz, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).trim() || null;
  } catch {
    return null; // repositorio sin ningún commit
  }
}

export interface CommitPathsInput {
  raiz: string;
  rama: string;
  mensaje: string;
  /** Rutas relativas a la raíz: se toma su contenido ACTUAL del árbol de trabajo; las que ya no existen se borran. */
  rutas: readonly string[];
  autor: GitIdentity;
  /** Si la rama existe: true = el commit se suma encima de su punta; false = error. */
  continuar: boolean;
}

export interface CommitPathsResult {
  commit: string;
  /** Commit padre (la punta de la rama o el HEAD del repo); null en un repo sin commits. */
  padre: string | null;
  /** La rama se creó con este commit (no existía). */
  creada: boolean;
}

/**
 * Commitea el contenido actual de `rutas` en `rama`, SIN checkout: parte del árbol de la punta de la rama (o del HEAD
 * del repo si la rama es nueva), reemplaza solo esas rutas en un índice TEMPORAL y crea el commit con `commit-tree`.
 * El árbol de trabajo, el índice real, la rama actual y lo que la persona tenga sin commitear en otros archivos no se
 * tocan. Como la foto del handoff, no usa `git add` (filtros) ni corre hooks. La rama se mueve con `update-ref` y su
 * valor anterior esperado: si alguien la movió en el medio, falla en vez de pisarla. null = nada que commitear.
 */
export async function commitPathsToBranch(input: CommitPathsInput): Promise<CommitPathsResult | null> {
  const { raiz, rama } = input;
  if (!(await isValidBranchName(raiz, rama))) throw new Error(`«${rama}» no es un nombre de rama válido para git.`);
  for (const ruta of input.rutas) {
    if (ruta === '' || ruta.startsWith('/') || ruta.split('/').includes('..') || ruta.split('/').includes('.git') || ruta.includes('\0')) {
      throw new Error(`Ruta inválida para el commit: ${ruta}`);
    }
    // Igual que en las fotos: lo que parece un secreto nunca viaja (tampoco a un commit que después se puede pushear).
    if (SECRET_PATH.test(ruta)) throw new Error(`No se commitean archivos que parecen secretos: ${ruta}`);
  }

  const tip = await branchTip(raiz, rama);
  if (tip !== null && !input.continuar) throw new Error(`La rama «${rama}» ya existe.`);
  const padre = tip ?? (await headCommit(raiz));

  const scratch = await mkdtemp(join(tmpdir(), 'aisd-commit-'));
  const env = { GIT_INDEX_FILE: join(scratch, 'index') };
  try {
    if (padre !== null) await git(raiz, ['read-tree', padre], env);
    else await git(raiz, ['read-tree', '--empty'], env);

    const lines: string[] = [];
    for (const ruta of [...new Set(input.rutas)]) {
      const full = join(raiz, ruta);
      let info;
      try {
        info = await lstat(full);
      } catch {
        info = null;
      }
      if (info === null) {
        lines.push(`0 ${'0'.repeat(40)}\t${ruta}\0`); // modo 0 = quitar la entrada
      } else if (info.isSymbolicLink()) {
        const sha = (await gitWithInput(raiz, ['hash-object', '-w', '--no-filters', '--stdin'], await readlink(full))).trim();
        lines.push(`120000 ${sha}\t${ruta}\0`);
      } else if (info.isFile()) {
        const sha = (await git(raiz, ['hash-object', '-w', '--no-filters', '--', ruta])).trim();
        lines.push(`${(info.mode & 0o111) !== 0 ? '100755' : '100644'} ${sha}\t${ruta}\0`);
      }
      // un directorio (submódulo o repo anidado) no se commitea desde acá
    }
    if (lines.length > 0) await gitWithInput(raiz, ['update-index', '--add', '--remove', '-z', '--index-info'], lines.join(''), env);
    const arbol = (await git(raiz, ['write-tree'], env)).trim();
    if (padre !== null && arbol === (await git(raiz, ['rev-parse', `${padre}^{tree}`])).trim()) return null;

    const identity = {
      GIT_AUTHOR_NAME: input.autor.nombre,
      GIT_AUTHOR_EMAIL: input.autor.email,
      GIT_COMMITTER_NAME: input.autor.nombre,
      GIT_COMMITTER_EMAIL: input.autor.email,
    };
    const commit = (await gitWithInput(raiz, ['commit-tree', arbol, ...(padre === null ? [] : ['-p', padre]), '-F', '-'], input.mensaje, identity)).trim();
    // Valor anterior esperado: la punta leída (o vacío = la rama no debe existir). Si cambió, update-ref falla.
    await git(raiz, ['update-ref', '-m', 'hephaestus: commit de una tarea', `refs/heads/${rama}`, commit, tip ?? '']);
    return { commit, padre, creada: tip === null };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// --- Copias de trabajo de las tareas aisladas ---------------------------------------------------------

/**
 * Crea una copia de trabajo (`git worktree`) de `raiz` en `ruta`, parada en el commit actual y SIN rama (HEAD suelto):
 * no deja ramas nuevas en el repositorio. No corre hooks (`post-checkout` incluido, por `core.hooksPath`).
 */
export async function addWorktree(raiz: string, ruta: string): Promise<void> {
  await git(raiz, ['worktree', 'add', '--detach', '--', ruta, 'HEAD']);
}

/** Quita una copia de trabajo aunque tenga cambios sin guardar; si ya no está registrada, no falla. */
export async function removeWorktree(raiz: string, ruta: string): Promise<void> {
  await git(raiz, ['worktree', 'remove', '--force', '--', ruta]).catch(() => undefined);
  await rm(ruta, { recursive: true, force: true });
  await git(raiz, ['worktree', 'prune']).catch(() => undefined);
}

/** Archivos que cambian entre dos árboles del mismo repositorio. */
export async function treeChanges(raiz: string, base: string, arbol: string): Promise<RepoDiff['archivos']> {
  if (base === arbol) return [];
  return parseNameStatus(await git(raiz, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--name-status', base, arbol]));
}

/**
 * Lleva a la carpeta `raiz` las diferencias entre dos árboles (los de una copia de trabajo, que comparte los objetos).
 * Primero comprueba que TODO el parche entra (`--check`): si algún archivo cambió también en `raiz`, no se toca nada
 * y lanza con el detalle de git. Solo escribe archivos: ni índice, ni commits, ni ramas.
 */
export async function applyTreeDiff(raiz: string, base: string, arbol: string): Promise<void> {
  if (base === arbol) return;
  const patch = await git(raiz, ['diff', '--binary', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', base, arbol]);
  if (patch === '') return;
  await gitWithInput(raiz, ['apply', '--check', '--whitespace=nowarn', '-'], patch);
  await gitWithInput(raiz, ['apply', '--whitespace=nowarn', '-'], patch);
}
