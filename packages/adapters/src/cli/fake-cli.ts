import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunEvent, RunHandle } from '@aisd/core';

/**
 * Crea un "binario" de prueba: un script de Node ejecutable que se comporta como el CLI real según un guion.
 * Es un proceso hijo de verdad (spawn, stdio, señales y códigos de salida reales); solo el contenido es simulado.
 * Registra argv y stdin en un archivo para poder verificarlos.
 */
export async function makeFakeCli(body: string): Promise<{ path: string; dir: string; recorded: () => Promise<{ argv: string[]; stdin: string }> }> {
  const dir = await mkdtemp(join(tmpdir(), 'aisd-fakecli-'));
  const path = join(dir, 'fake-cli.mjs');
  const record = join(dir, 'record.json');
  const script = `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
if (process.argv.includes('--version')) { console.log('fake-cli 9.9.9'); process.exit(0); }
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
const emit = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const main = async () => {
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), stdin }));
  ${body}
};
// Los subcomandos de consulta (models, session) no leen stdin, como los CLIs reales.
if (['models', 'session'].includes(process.argv[2])) main().then(() => process.stdin.destroy()); else process.stdin.on('end', main);
`;
  await writeFile(path, script);
  await chmod(path, 0o755);
  return {
    path,
    dir,
    recorded: async () => JSON.parse(await (await import('node:fs/promises')).readFile(record, 'utf8')) as { argv: string[]; stdin: string },
  };
}

export async function collect(handle: RunHandle): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  return events;
}

/** Secuencia de tipos de evento: la propiedad que el contrato exige a TODOS los agentes. */
export function assertEventContract(events: RunEvent[]): void {
  const tipos = events.map((event) => event.tipo);
  if (tipos.filter((t) => t === 'fin').length !== 1) throw new Error(`Debe haber exactamente un "fin": ${tipos.join(',')}`);
  if (tipos[tipos.length - 1] !== 'fin') throw new Error(`"fin" debe ser el último: ${tipos.join(',')}`);
  const inicio = tipos.indexOf('inicio');
  if (inicio > 0) throw new Error(`"inicio" debe ser el primero: ${tipos.join(',')}`);
  if (tipos.filter((t) => t === 'inicio').length > 1) throw new Error('A lo sumo un "inicio"');
  let open = 0;
  for (const event of events) {
    if (event.tipo === 'herramienta') open++;
    if (event.tipo === 'herramienta_fin') {
      open--;
      if (open < 0) throw new Error('herramienta_fin sin herramienta previa');
    }
  }
}

export { makeFakeCli as makeFakeCliForTests };
