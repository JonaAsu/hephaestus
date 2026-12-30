import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { readEnv } from './config/env';
import { loadOrCreateSecret, writeSecret } from './http/access';
import { homeDir } from './paths';

/**
 * `pnpm webhook`: muestra el secreto con que se firman los avisos (lo crea si no existe), para configurarlo en quien
 * los recibe. `pnpm webhook --rotar` genera otro; vale desde el próximo aviso, sin reiniciar.
 */
const baseDir = homeDir();
const dotEnv = resolve(baseDir, '.env');
if (existsSync(dotEnv)) process.loadEnvFile(dotEnv);
const env = readEnv(process.env, baseDir);
const rotate = process.argv.includes('--rotar');
console.log(rotate ? writeSecret(env.webhookSecretPath) : loadOrCreateSecret(env.webhookSecretPath, 'El secreto del webhook'));
console.error(
  `\n${rotate ? 'Secreto nuevo: actualizalo en quien recibe los avisos.' : `Secreto de ${env.webhookSecretPath}.`} Verificación: HMAC-SHA256 de «<X-AISD-Fecha>.<cuerpo>» = X-AISD-Firma (ver docs/INTEGRACIONES.md).`,
);
