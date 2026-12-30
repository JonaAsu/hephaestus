import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pino } from 'pino';
import { ConfigError } from '@aisd/core';
import { createAdapters } from './adapters';
import { AgentKeyStore } from './config/agent-keys';
import { readEnv } from './config/env';
import { editSeedsFile, loadAgentsConfig, loadOpenCodeProviders, loadSeedsConfig, patchAgentsFile } from './config/files';
import { buildPgUrl, decryptSecret, loadOrCreateKey, readDbConfig } from './config/db-settings';
import { openDatabase, type OpenedDb } from './db/open';
import { openPgDatabase } from './db/pg/open';
import { pgJournalTotal } from './db/pg/journal';
import type { DbEnd } from './db/transfer';
import { applySeeds, seedTemplates } from './db/seed';
import { RunEventBus } from './events/bus';
import { buildApp } from './http/app';
import { AccessControl, loadOrCreateAccessToken, loadOrCreateSecret } from './http/access';
import { isPortFree } from './port';
import { privateDir, restrictDir } from './private-files';
import { createRuntime } from './runtime';
import { OPENAI_PRICES_URL } from './services/openai-prices';
import { appDir, homeDir } from './paths';
import { readVersion } from './version';

const SHUTDOWN_GRACE_MS = 15_000;

async function main(): Promise<void> {
  // Las rutas relativas del .env se resuelven contra la raíz de los datos (el repo, o AISD_HOME en una versión compilada).
  const baseDir = homeDir();
  const VERSION = readVersion(appDir());
  loadDotEnv(resolve(baseDir, '.env'));
  const env = readEnv(process.env, baseDir);
  const logger = pino({ level: env.logLevel });

  if (!(await isPortFree(env.port, env.bindHost))) {
    logger.fatal(`El puerto ${env.port} ya está en uso en ${env.bindHost}. Cambiá PORT en .env o liberá el puerto.`);
    process.exit(1);
  }

  const agentsConfig = await loadAgentsConfig(env.agentsConfigPath);

  // El motor lo decide data/db.json (lo administra el módulo Base de datos); sin archivo, SQLite de siempre.
  const dbConfig = readDbConfig(env.dbConfigPath);
  let database: OpenedDb;
  let activeEnd: DbEnd;
  if (dbConfig.motor === 'postgres' && dbConfig.postgres !== undefined) {
    if (dbConfig.postgres.password === undefined) {
      logger.fatal('db.json elige postgres pero no hay contraseña guardada. Configurala en el módulo Base de datos (arrancando en SQLite: borrá "motor" de data/db.json).');
      process.exit(1);
    }
    const password = decryptSecret(loadOrCreateKey(env.dbKeyPath), dbConfig.postgres.password);
    try {
      const opened = await openPgDatabase({ url: buildPgUrl(dbConfig.postgres, password) });
      database = opened;
      activeEnd = { driver: 'postgres', ctx: opened.context };
      logger.info({ ...opened.migration, host: dbConfig.postgres.host, base: dbConfig.postgres.database }, 'base de datos lista (postgres)');
    } catch (error) {
      logger.fatal(
        { err: error },
        `No se pudo abrir Postgres en ${dbConfig.postgres.host}:${dbConfig.postgres.port}. ¿La VPN de WireGuard está activa? Para volver a SQLite: editá ${env.dbConfigPath} y poné "motor": "sqlite".`,
      );
      process.exit(1);
    }
  } else {
    const opened = openDatabase({ driver: env.dbDriver, url: env.databaseUrl });
    database = opened;
    activeEnd = { driver: 'sqlite', ctx: opened.context };
    logger.info({ ...opened.migration, base: env.databaseUrl }, 'base de datos lista (sqlite)');
  }
  const { uow } = database;

  const plantillas = await seedTemplates(uow.repos);
  if (plantillas > 0) logger.info({ plantillas }, 'plantillas iniciales sembradas');
  if (existsSync(env.seedsConfigPath)) {
    logger.info(await applySeeds(uow.repos, await loadSeedsConfig(env.seedsConfigPath)), 'seeds aplicados');
  } else {
    logger.warn(`No hay ${env.seedsConfigPath}: sin dominios ni proyectos precargados (copiá seeds.example.json).`);
  }

  // Entorno que ven los servicios: una COPIA de process.env + las claves cargadas desde la pantalla (nada toca process.env).
  const processEnv: Record<string, string | undefined> = { ...process.env };
  const agentKeys = new AgentKeyStore(env.agentKeysPath, env.dbKeyPath, { ...process.env }, processEnv);
  agentKeys.load((message) => logger.warn(message));

  const adapters = createAdapters(agentsConfig, logger, await loadOpenCodeProviders(env.opencodeConfigPath));
  const bus = new RunEventBus();
  // Todos los secretos que conoce el servidor, para tacharlos de lo que produzca CUALQUIER run (no solo la clave del
  // agente que corre): claves guardadas y del .env de todos los agentes, el token de acceso y la contraseña de Postgres.
  const declaredKeys = new Set(agentsConfig.agentes.flatMap((a) => [a.auth.envKey, a.tipo === 'claude' || a.tipo === 'codex' ? a.api?.envKey : undefined]));
  const secrets = (): string[] => {
    const values = [...agentKeys.values(), ...[...declaredKeys].map((name) => (name === undefined ? undefined : processEnv[name]))];
    for (const path of [env.accessTokenPath, env.webhookSecretPath,
    ]) if (path !== undefined && existsSync(path)) values.push(readFileSync(path, 'utf8').trim());
    const pg = readDbConfig(env.dbConfigPath).postgres?.password;
    if (pg !== undefined) {
      try {
        values.push(decryptSecret(loadOrCreateKey(env.dbKeyPath), pg));
      } catch {
        // ilegible: no hay nada que tachar
      }
    }
    return values.filter((v): v is string => v !== undefined && v.length >= 8);
  };

  // Lo que se guarda junto a la base también es privado (y lo que ya estaba, de versiones anteriores, se corrige).
  const dataDir = env.databaseUrl === ':memory:' ? null : dirname(env.databaseUrl);
  if (dataDir !== null) for (const name of ['runs', 'mapas', 'copias', 'adjuntos']) privateDir(resolve(dataDir, name));
  if (dataDir !== null) restrictDir(resolve(dataDir, 'backups')); // la crea `pnpm backup`

  const runtime = createRuntime({
    uow,
    adapters,
    bus,
    logger,
    processEnv,
    agentKeys,
    secrets,
    // El secreto se crea recién cuando haga falta firmar el primer aviso.
    webhookSecret: () => loadOrCreateSecret(env.webhookSecretPath, 'El secreto del webhook'),
    // El diff de cada run vive junto a la base de datos (con una base en memoria no se guardan).
    ...(env.databaseUrl === ':memory:' ? {} : { artifactsDir: resolve(dirname(env.databaseUrl), 'runs'), mapsDir: resolve(dirname(env.databaseUrl), 'mapas'), worktreesDir: resolve(dirname(env.databaseUrl), 'copias'), attachmentsDir: resolve(dirname(env.databaseUrl), 'adjuntos') }),
    persistAgent: (agentId, patch) => patchAgentsFile(env.agentsConfigPath, agentId, patch),
    openAiPricesUrl: OPENAI_PRICES_URL,
    catalogFile: { path: env.seedsConfigPath, edit: (edit, snapshot) => editSeedsFile(env.seedsConfigPath, edit, snapshot) },
    dbAdmin: {
      motorActivo: activeEnd.driver,
      activeEnd,
      dbConfigPath: env.dbConfigPath,
      dbKeyPath: env.dbKeyPath,
      sqlitePath: env.databaseUrl,
      pgJournalTotal,
    },
  });
  // Acceso remoto: el token se crea solo la primera vez y NUNCA se escribe en el log (`pnpm acceso` lo muestra).
  const access = env.remoteAccess.length > 0 ? new AccessControl(env.remoteAccess, loadOrCreateAccessToken(env.accessTokenPath)) : undefined;
  if (access !== undefined) {
    logger.warn(
      { redes: env.remoteAccess.map((n) => n.text), hosts: env.allowedHosts },
      'acceso remoto ENCENDIDO: se escucha en todas las interfaces; desde fuera de esta máquina solo esas redes y con token (pnpm acceso)',
    );
  }

  const app = await buildApp({
    uow,
    adapters,
    runService: runtime.runService,
    taskService: runtime.taskService,
    sessionService: runtime.sessionService,
    sessionMemory: runtime.sessionMemory,
    projectMaps: runtime.projectMaps,
    componentFiles: runtime.componentFiles,
    connections: runtime.connections,
    taskCommits: runtime.taskCommits,
    policyService: runtime.policyService,
    agentService: runtime.agentService,
    agentUsage: runtime.agentUsage,
    approvalService: runtime.approvalService,
    reportService: runtime.reportService,
      historyService: runtime.historyService,
      openAiPrices: { status: () => runtime.openAiPrices.status(), refresh: () => runtime.refreshOpenAiPrices() },
    artifacts: runtime.artifacts,
    settingsService: runtime.settings,
    promptImprover: runtime.promptImprover,
      pipelines: runtime.pipelines,
      lessons: runtime.lessons,
      worktrees: runtime.worktrees,
      taskUndo: runtime.taskUndo,
      budgets: runtime.budgets,
      attachments: runtime.attachments,
      competition: runtime.competition,
      search: runtime.search,
    catalogService: runtime.catalogService,
    dbAdminService: runtime.dbAdminService,
    worker: runtime.worker,
    bus,
    logger,
    port: env.port,
    version: VERSION,
    webDist: env.webDist,
    extraOrigins: env.allowedOrigins,
    extraHosts: env.allowedHosts,
    ...(access === undefined ? {} : { access }),
    fastifyLogger: logger,
  });

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'apagando…');
    const watchdog = setTimeout(() => {
      logger.error('el apagado excedió el plazo; se fuerza la salida');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    watchdog.unref();

    await app.close(); // deja de aceptar conexiones
    await runtime.stop('servidor detenido'); // no arranca nada nuevo, cancela lo que corre y espera a que cierre
    database.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // Una excepción no capturada deja al proceso en estado desconocido: se registra y se sale limpio.
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'excepción no capturada');
    void shutdown('uncaughtException');
  });
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'promesa rechazada sin manejar');
    void shutdown('unhandledRejection');
  });

  await app.listen({ port: env.port, host: env.bindHost });
  await runtime.start(); // recupera huérfanos, retoma lo encolado y arranca el worker
  logger.info(`Hephaestus ${VERSION} escuchando en http://${env.bindHost}:${env.port}`);
}

/** Carga un .env simple (KEY=valor) sin pisar variables que ya estén definidas en el entorno. */
function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  process.loadEnvFile(path);
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exit(1);
});
