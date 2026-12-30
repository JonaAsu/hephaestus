import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { readEnv } from './config/env';
import { loadOrCreateAccessToken, writeAccessToken } from './http/access';
import { homeDir } from './paths';

/**
 * `pnpm acceso`: muestra el token de acceso para la otra máquina (lo crea si no existe).
 * `pnpm acceso --rotar`: genera uno nuevo; el anterior deja de valer al reiniciar el servidor.
 * Es el único lugar donde el token se imprime: el servidor nunca lo escribe en el log.
 */
const baseDir = homeDir();
const dotEnv = resolve(baseDir, '.env');
if (existsSync(dotEnv)) process.loadEnvFile(dotEnv);
const env = readEnv(process.env, baseDir);
const rotate = process.argv.includes('--rotar');
const token = rotate ? writeAccessToken(env.accessTokenPath) : loadOrCreateAccessToken(env.accessTokenPath);

console.log(token);
console.error(
  [
    '',
    rotate ? 'Token nuevo generado: reiniciá el servidor para que el anterior deje de valer.' : `Token de ${env.accessTokenPath}.`,
    env.remoteAccess.length === 0
      ? 'Ojo: REMOTE_ACCESS está vacío, así que el servidor no acepta conexiones de otras máquinas todavía (ver docs/ACCESO-REMOTO.md).'
      : `Desde la otra máquina: abrí http://${env.allowedHosts[0] ?? '<host>:<puerto>'} y pegá el token, o usá «Authorization: Bearer <token>».`,
  ].join('\n'),
);
