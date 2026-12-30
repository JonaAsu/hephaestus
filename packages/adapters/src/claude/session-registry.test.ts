import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSessionsDir, describeLiveSession, isProcessAlive, readLiveSessions } from './session-registry';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aisd-reg-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const entry = (overrides: Record<string, unknown> = {}) => ({
  pid: 4242,
  sessionId: '52fc2946-a0c3-4f5b-9e79-d4ac982cb0a9',
  cwd: '/Users/x/projects/interno',
  startedAt: 1792596606616,
  procStart: 'Wed Oct 21 15:30:05 2026',
  kind: 'interactive',
  entrypoint: 'claude-vscode',
  status: 'idle',
  ...overrides,
});
const write = (name: string, content: unknown) => writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
const alwaysAlive = async () => true;

describe('readLiveSessions', () => {
  it('lee el registro y devuelve las sesiones vivas con todos sus datos', async () => {
    write('4242.json', entry());
    expect(await readLiveSessions({ dir, isAlive: alwaysAlive })).toEqual([
      {
        pid: 4242,
        sessionId: '52fc2946-a0c3-4f5b-9e79-d4ac982cb0a9',
        cwd: '/Users/x/projects/interno',
        kind: 'interactive',
        entrypoint: 'claude-vscode',
        status: 'idle',
        procStart: 'Wed Oct 21 15:30:05 2026',
      },
    ]);
  });

  it('descarta los registros cuyo proceso ya no está vivo (sesión cerrada con el archivo sin borrar)', async () => {
    write('1.json', entry({ pid: 1, sessionId: 'muerta' }));
    write('2.json', entry({ pid: 2, sessionId: 'viva' }));
    const live = await readLiveSessions({ dir, isAlive: async (pid) => pid === 2 });
    expect(live.map((s) => s.sessionId)).toEqual(['viva']);
  });

  it('le pasa al verificador el pid Y la hora de inicio registrada (anti reutilización de pid)', async () => {
    write('4242.json', entry());
    const seen: Array<[number, string]> = [];
    await readLiveSessions({ dir, isAlive: async (pid, start) => (seen.push([pid, start]), true) });
    expect(seen).toEqual([[4242, 'Wed Oct 21 15:30:05 2026']]);
  });

  it('ignora archivos .key, ilegibles, con JSON roto o con forma inesperada, sin fallar', async () => {
    write('4242.json', entry());
    write('4242.abc123.key', '{"peerToken":"x"}');
    write('rota.json', '{ no es json');
    write('vacia.json', '');
    write('lista.json', '[]');
    write('sinsesion.json', entry({ sessionId: '' }));
    write('sinpid.json', entry({ pid: 'abc' }));
    write('pidcero.json', entry({ pid: 0 }));
    write('sininicio.json', entry({ procStart: '' }));
    const live = await readLiveSessions({ dir, isAlive: alwaysAlive });
    expect(live).toHaveLength(1);
  });

  it('un directorio inexistente significa "ninguna sesión abierta"', async () => {
    expect(await readLiveSessions({ dir: join(dir, 'no-existe'), isAlive: alwaysAlive })).toEqual([]);
  });

  it('si el verificador falla con una excepción, esa sesión se trata como no viva (no rompe a las demás)', async () => {
    write('1.json', entry({ pid: 1, sessionId: 'a' }));
    write('2.json', entry({ pid: 2, sessionId: 'b' }));
    const live = await readLiveSessions({
      dir,
      isAlive: async (pid) => {
        if (pid === 1) throw new Error('ps falló');
        return true;
      },
    });
    expect(live.map((s) => s.sessionId)).toEqual(['b']);
  });

  it('acepta campos opcionales ausentes', async () => {
    write('1.json', { pid: 1, sessionId: 's', procStart: 'x' });
    expect(await readLiveSessions({ dir, isAlive: alwaysAlive })).toEqual([{ pid: 1, sessionId: 's', cwd: '', kind: 'desconocido', procStart: 'x' }]);
  });
});

describe('isProcessAlive (contra procesos reales)', () => {
  const realStart = (pid: number, env: NodeJS.ProcessEnv = process.env) =>
    execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { env }).toString().trim();

  it('el proceso actual, con su hora de inicio en hora LOCAL, está vivo', async () => {
    expect(await isProcessAlive(process.pid, realStart(process.pid))).toBe(true);
  });

  it('REGRESIÓN: Claude Code registra la hora de inicio en UTC, no en hora local — debe reconocerse', async () => {
    // Se descubrió contra una máquina real (UTC-3): comparar solo en hora local rechazaba todas las
    // sesiones abiertas. Con TZ=UTC el resultado es el que escribe el CLI en su registro.
    const utc = realStart(process.pid, { ...process.env, TZ: 'UTC' });
    expect(await isProcessAlive(process.pid, utc)).toBe(true);
  });

  it('el mismo pid con OTRA hora de inicio NO cuenta: es un pid reutilizado por un proceso ajeno', async () => {
    expect(await isProcessAlive(process.pid, 'Mon Jan  1 00:00:00 2001')).toBe(false);
  });

  it('un pid que no existe no está vivo', async () => {
    expect(await isProcessAlive(2_999_999, 'Wed Oct 21 15:30:05 2026')).toBe(false);
  });

  it('tolera espacios distintos en la hora de inicio (ps rellena los días con un espacio)', async () => {
    const compact = realStart(process.pid).replace(/\s+/g, ' ');
    expect(await isProcessAlive(process.pid, compact)).toBe(true);
  });
});

describe('utilidades', () => {
  it('defaultSessionsDir respeta CLAUDE_CONFIG_DIR', () => {
    expect(defaultSessionsDir({ CLAUDE_CONFIG_DIR: '/otra/config' })).toBe('/otra/config/sessions');
    expect(defaultSessionsDir({})).toMatch(/\.claude\/sessions$/);
  });

  it('describeLiveSession es legible, con y sin estado', () => {
    const base = { pid: 7, sessionId: 's', cwd: '', kind: 'interactive', procStart: 'x' };
    expect(describeLiveSession({ ...base, entrypoint: 'claude-vscode', status: 'idle' })).toBe('abierta en claude-vscode (pid 7, idle)');
    expect(describeLiveSession(base)).toBe('abierta en interactive (pid 7)');
  });
});
