import { existsSync, statSync } from 'node:fs';
import pg from 'pg';
import type { Logger } from '@aisd/core';
import {
  buildPgUrl,
  decryptSecret,
  encryptSecret,
  loadOrCreateKey,
  readDbConfig,
  writeDbConfig,
  type DbFileConfig,
  type DbMotor,
  type PgSettings,
} from '../config/db-settings';
import { openPgDatabase } from '../db/pg/open';
import { openDatabase } from '../db/open';
import { transferData, TransferTargetNotEmptyError, type DbEnd, type TransferReport } from '../db/transfer';
import type { ActiveRuns } from './active-runs';
import { ConflictError, UpstreamError, ValidationError } from './errors';

export interface DbStatus {
  motor: DbMotor;
  archivoConfig: string;
  sqlite: { ruta: string; bytes: number | null };
  postgres: {
    configurado: boolean;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    ssl?: boolean;
    /** Hay contraseña guardada (cifrada); el valor jamás viaja por la API. */
    passwordGuardada: boolean;
  };
}

export interface PgTestResult {
  ok: boolean;
  version?: string;
  migraciones?: { aplicadas: number; total: number };
  error?: string;
}

export interface DbAdminDeps {
  /** Motor sobre el que está corriendo el servidor AHORA (decidido al arrancar). */
  motorActivo: DbMotor;
  /** Contexto del motor activo, para leer sus datos al transferir. */
  activeEnd: DbEnd;
  dbConfigPath: string;
  dbKeyPath: string;
  /** Ruta del archivo SQLite (origen o destino del traslado según el motor activo). */
  sqlitePath: string;
  active: ActiveRuns;
  logger: Logger;
  /** Total de migraciones del journal de Postgres (para informar pendientes sin abrir la base). */
  pgJournalTotal: () => number;
}

const HOST_RE = /^[a-zA-Z0-9.:_-]+$/;

/** El host caído, la VPN apagada o la base inexistente, dichos de forma accionable. */
function describePgError(error: unknown, settings: PgSettings): string {
  const e = error as { code?: string; message?: string };
  const donde = `${settings.host}:${settings.port}`;
  if (e.code === 'ETIMEDOUT' || e.code === 'EHOSTUNREACH' || e.message?.includes('timeout')) {
    return `No se llegó a ${donde} (tiempo agotado). Si el servidor está detrás de una VPN (p. ej. WireGuard), ¿está activa?`;
  }
  if (e.code === 'ECONNREFUSED') return `${donde} rechazó la conexión: ¿Postgres está corriendo y escuchando en ese puerto?`;
  if (e.code === 'ENOTFOUND') return `No se resolvió el host "${settings.host}".`;
  if (e.code === '3D000') return `La base "${settings.database}" no existe: creala primero (CREATE DATABASE ${settings.database};).`;
  if (e.code === '28P01' || e.code === '28000') return 'Usuario o contraseña rechazados por el servidor.';
  return e.message ?? String(error);
}

/**
 * Módulo Base de datos: configuración de Postgres (contraseña cifrada con la clave local), prueba de
 * conexión, migraciones sobre la base creada, traslado de datos en ambos sentidos y elección del motor.
 * El motor elegido se aplica EN EL PRÓXIMO ARRANQUE: cambiar de base con el worker vivo no es seguro.
 */
export class DbAdminService {
  constructor(private readonly deps: DbAdminDeps) {}

  private config(): DbFileConfig {
    return readDbConfig(this.deps.dbConfigPath);
  }

  status(): DbStatus {
    const config = this.config();
    const sqliteExists = existsSync(this.deps.sqlitePath);
    return {
      motor: this.deps.motorActivo,
      archivoConfig: this.deps.dbConfigPath,
      sqlite: { ruta: this.deps.sqlitePath, bytes: sqliteExists ? statSync(this.deps.sqlitePath).size : null },
      postgres:
        config.postgres === undefined
          ? { configurado: false, passwordGuardada: false }
          : {
              configurado: true,
              host: config.postgres.host,
              port: config.postgres.port,
              database: config.postgres.database,
              user: config.postgres.user,
              ssl: config.postgres.ssl,
              passwordGuardada: config.postgres.password !== undefined,
            },
    };
  }

  /** Guarda la conexión. La contraseña se cifra; si no viene, se conserva la guardada. */
  savePostgres(input: { host: string; port: number; database: string; user: string; password?: string; ssl?: boolean }): DbStatus {
    const host = input.host.trim();
    if (host === '' || !HOST_RE.test(host)) throw new ValidationError(`Host inválido: "${input.host}".`);
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new ValidationError('El puerto debe estar entre 1 y 65535.');
    const database = input.database.trim();
    const user = input.user.trim();
    if (database === '' || user === '') throw new ValidationError('Base y usuario no pueden estar vacíos.');

    const config = this.config();
    const before = config.postgres;
    // La guardada solo se conserva hacia el MISMO servidor y usuario: si no, apuntar el host a una máquina ajena y
    // tocar «Probar conexión» le entregaría la contraseña descifrada (un Postgres falso la pide en claro).
    const sameServer = before !== undefined && before.host === host && before.port === input.port && before.user === user;
    const typed = input.password !== undefined && input.password !== '';
    if (!typed && before?.password !== undefined && !sameServer) {
      throw new ValidationError('Cambiaste el servidor o el usuario: volvé a escribir la contraseña (la guardada solo vale para el servidor anterior).');
    }
    const password = typed ? encryptSecret(loadOrCreateKey(this.deps.dbKeyPath), input.password ?? '') : before?.password;
    if (password === undefined) throw new ValidationError('Falta la contraseña (no hay una guardada).');

    writeDbConfig(this.deps.dbConfigPath, {
      motor: config.motor,
      postgres: { host, port: input.port, database, user, ssl: input.ssl === true, password },
    });
    return this.status();
  }

  private pgUrl(): { url: string; settings: PgSettings } {
    const config = this.config();
    if (config.postgres === undefined) throw new ValidationError('Postgres no está configurado todavía: guardá host, base, usuario y contraseña.');
    if (config.postgres.password === undefined) throw new ValidationError('Falta la contraseña de Postgres.');
    const password = decryptSecret(loadOrCreateKey(this.deps.dbKeyPath), config.postgres.password);
    return { url: buildPgUrl(config.postgres, password), settings: config.postgres };
  }

  /** Conecta y mira (sin tocar nada): versión del servidor y migraciones aplicadas vs. esperadas. */
  async testPostgres(): Promise<PgTestResult> {
    const { url, settings } = this.pgUrl();
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 6_000 });
    try {
      await client.connect();
      const version = (await client.query('SHOW server_version')).rows[0] as { server_version: string };
      const table = await client.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'");
      const aplicadas = (table.rowCount ?? 0) === 0 ? 0 : ((await client.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0] as { n: number }).n;
      return { ok: true, version: version.server_version, migraciones: { aplicadas, total: this.deps.pgJournalTotal() } };
    } catch (error) {
      return { ok: false, error: describePgError(error, settings) };
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  /** Corre las migraciones pendientes sobre la base (ya creada) de Postgres. */
  async migrateSchema(): Promise<{ aplicadas: number; total: number }> {
    const { url, settings } = this.pgUrl();
    try {
      const opened = await openPgDatabase({ url });
      const report = opened.migration;
      await opened.context.close();
      return { aplicadas: report.applied, total: report.total };
    } catch (error) {
      throw new UpstreamError(describePgError(error, settings));
    }
  }

  /**
   * Traslada TODOS los datos del motor activo al otro (o al revés). Con runs activos se rechaza:
   * copiar una base que está cambiando daría una foto inconsistente.
   */
  async transfer(input: { destino: DbMotor; reemplazar: boolean }): Promise<TransferReport & { origen: DbMotor; destino: DbMotor }> {
    if (this.deps.active.size > 0) throw new ConflictError('Hay runs en ejecución: esperá a que terminen (o cancelalos) antes de trasladar datos.');
    if (input.destino === this.deps.motorActivo) {
      throw new ValidationError(`El motor activo ya es ${input.destino}: el traslado va del motor activo hacia el otro.`);
    }

    const origen = this.deps.motorActivo;
    if (input.destino === 'postgres') {
      const { url, settings } = this.pgUrl();
      let opened;
      try {
        opened = await openPgDatabase({ url }); // corre las migraciones si faltan
      } catch (error) {
        throw new UpstreamError(describePgError(error, settings));
      }
      try {
        const report = await transferData(this.deps.activeEnd, { driver: 'postgres', ctx: opened.context }, { reemplazar: input.reemplazar });
        this.deps.logger.info({ report }, 'datos trasladados a Postgres');
        return { ...report, origen, destino: 'postgres' };
      } catch (error) {
        if (error instanceof TransferTargetNotEmptyError) throw new ConflictError(error.message);
        throw error;
      } finally {
        await opened.context.close();
      }
    }

    // destino sqlite: el servidor corre en Postgres y se vuelve al archivo local.
    const opened = openDatabase({ driver: 'sqlite', url: this.deps.sqlitePath });
    try {
      const report = await transferData(this.deps.activeEnd, { driver: 'sqlite', ctx: opened.context }, { reemplazar: input.reemplazar });
      this.deps.logger.info({ report }, 'datos trasladados a SQLite');
      return { ...report, origen, destino: 'sqlite' };
    } catch (error) {
      if (error instanceof TransferTargetNotEmptyError) throw new ConflictError(error.message);
      throw error;
    } finally {
      opened.close();
    }
  }

  /** Elige el motor del PRÓXIMO arranque (el cambio en caliente no es seguro con el worker vivo). */
  setMotor(motor: DbMotor): { motor: DbMotor; requiereReinicio: boolean } {
    const config = this.config();
    if (motor === 'postgres' && config.postgres === undefined) {
      throw new ValidationError('Configurá y probá la conexión a Postgres antes de elegirlo como motor.');
    }
    writeDbConfig(this.deps.dbConfigPath, { ...config, motor });
    return { motor, requiereReinicio: motor !== this.deps.motorActivo };
  }
}
