/** `pnpm diagnostico`: diagnostica qué falta para que cada agente funcione, con los pasos exactos. No modifica nada. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatReport, runDoctor } from './config/doctor';
import { homeDir } from './paths';

const baseDir = homeDir();
const dotenv = resolve(baseDir, '.env');
if (existsSync(dotenv)) process.loadEnvFile(dotenv);

try {
  const report = await runDoctor(baseDir);
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
} catch (error) {
  console.error(`No se pudo diagnosticar: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
