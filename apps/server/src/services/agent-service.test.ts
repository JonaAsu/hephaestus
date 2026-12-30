import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, NotFoundError, parseAgentsConfig, templatesFrom } from '@aisd/core';
import { AgentKeyStore } from '../config/agent-keys';
import { patchAgentsFile } from '../config/files';
import { agentConfig, createHarness, type Harness } from '../test/harness';
import { diffModels } from './agent-service';
import { ValidationError } from './errors';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ config: { modelos: ['a', 'b'], auth: { envKey: 'MI_CLAVE' }, rolDefault: 'implementar' } as never, processEnv: { PATH: '/usr/bin', MI_CLAVE: 'valor-secreto' } });
  await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: 'x', revisar: 'y' }));
});
afterEach(() => h.close());

describe('diffModels', () => {
  it('sin modelos detectados no hay comparación posible', () => {
    expect(diffModels(['a'], null)).toBeNull();
  });
  it('separa los declarados que no existen de los disponibles sin declarar', () => {
    expect(diffModels(['a', 'b'], ['b', 'c'])).toEqual({ declaradosNoDetectados: ['a'], detectadosNoDeclarados: ['c'] });
    expect(diffModels([], [])).toEqual({ declaradosNoDetectados: [], detectadosNoDeclarados: [] });
  });
});

describe('AgentService', () => {
  it('lista sin estado antes del primer chequeo y nunca expone el valor de la clave', async () => {
    const [agent] = await h.agentService.list();
    expect(agent).toMatchObject({ id: 'fake', estado: null, discrepancias: null, auth: { envKey: 'MI_CLAVE', envKeyPresente: true } });
    expect(JSON.stringify(agent)).not.toContain('valor-secreto');
  });

  it('envKeyPresente refleja si la variable falta', async () => {
    const other = await createHarness({ config: { auth: { envKey: 'NO_EXISTE' } } as never });
    expect((await other.agentService.list())[0]!.auth.envKeyPresente).toBe(false);
    await other.close();
  });

  it('probe guarda el resultado (persistido) y calcula las discrepancias de modelos', async () => {
    h.adapter.probe = async () => ({ saludable: true, version: '1.2', modelosDetectados: ['b', 'z'], detalle: 'ok' });
    const view = await h.agentService.probe('fake');
    expect(view.estado).toMatchObject({ saludable: true, version: '1.2', modelosDetectados: ['b', 'z'], detalle: 'ok' });
    expect(view.discrepancias).toEqual({ declaradosNoDetectados: ['a'], detectadosNoDeclarados: ['z'] });
    expect((await h.uow.repos.agentStates.get('fake'))!.version).toBe('1.2'); // sobrevive a un reinicio
    expect((await h.agentService.list())[0]!.estado!.saludable).toBe(true);
  });

  it('probe recibe el entorno de un run del agente: su clave sí, las demás variables del servidor no', async () => {
    let recibido: Readonly<Record<string, string>> | undefined;
    h.adapter.probe = async (env) => ((recibido = env), { saludable: true });
    await h.agentService.probe('fake');
    expect(recibido).toMatchObject({ MI_CLAVE: 'valor-secreto' });
    expect(Object.keys(recibido!).every((k) => ['MI_CLAVE', 'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TERM', 'TZ'].includes(k))).toBe(true);
  });

  it('un probe que lanza o se cuelga queda como no saludable, sin propagar la excepción', async () => {
    h.adapter.probe = () => Promise.reject(new Error('boom /ruta/interna'));
    const view = await h.agentService.probe('fake');
    expect(view.estado).toMatchObject({ saludable: false, detalle: expect.not.stringContaining('/ruta/interna') });
  });

  it('probeAll chequea todos los agentes aunque uno falle', async () => {
    h.adapter.probe = () => Promise.reject(new Error('x'));
    const all = await h.agentService.probeAll();
    expect(all).toHaveLength(1);
    expect(all[0]!.estado!.saludable).toBe(false);
  });

  it('agente desconocido = NotFound', async () => {
    await expect(h.agentService.probe('nada')).rejects.toThrow(NotFoundError);
    await expect(h.agentService.update('nada', { nombre: 'x' })).rejects.toThrow(NotFoundError);
  });

  describe('update', () => {
    it('cambia nombre, modelos y rol por defecto, y lo ve el resto del sistema', async () => {
      const view = await h.agentService.update('fake', { nombre: ' Nuevo ', modelos: ['m1', 'm2'], rolDefault: 'revisar' });
      expect(view).toMatchObject({ nombre: 'Nuevo', modelos: ['m1', 'm2'], rolDefault: 'revisar' });
      expect(h.adapters.get('fake')!.config.modelos).toEqual(['m1', 'm2']); // misma fuente que lee el despacho
    });

    it('rolDefault null lo quita', async () => {
      expect((await h.agentService.update('fake', { rolDefault: null })).rolDefault).toBeNull();
    });

    it.each([
      [{}, /nada que cambiar/],
      [{ nombre: '   ' }, /nombre/],
      [{ nombre: 'x'.repeat(81) }, /nombre/],
      [{ modelos: ['a', ''] }, /vacío/],
      [{ modelos: ['a', 'a'] }, /repetidos/],
      [{ modelos: Array.from({ length: 101 }, (_, i) => `m${i}`) }, /Máximo/],
      [{ rolDefault: 'inexistente' }, /no existe/],
    ])('rechaza %j', async (patch, message) => {
      await expect(h.agentService.update('fake', patch)).rejects.toThrow(message);
      await expect(h.agentService.update('fake', patch)).rejects.toThrow(ValidationError);
    });

    it('si no se puede guardar el archivo, la memoria NO cambia', async () => {
      const persisting = await createHarness({ config: { modelos: ['a'] } as never });
      // Un servicio con un persistidor que falla.
      const { AgentService } = await import('./agent-service');
      const service = new AgentService({ uow: persisting.uow, adapters: persisting.adapters, logger: (await import('@aisd/core')).silentLogger, processEnv: {}, persist: async () => { throw new Error('disco lleno'); } });
      await expect(service.update('fake', { modelos: ['zzz'] })).rejects.toThrow('disco lleno');
      expect(persisting.adapters.get('fake')!.config.modelos).toEqual(['a']);
      await persisting.close();
    });
  });
});

describe('conexión CLI / API', () => {
  const dualConfig = { modelos: ['cli-1'], auth: { modo: 'suscripcion' }, api: { envKey: 'MI_CLAVE_API', modelos: ['api-1'] } } as never;
  const withDual = (processEnv: Record<string, string>) => createHarness({ config: dualConfig, processEnv: { PATH: '/usr/bin', ...processEnv } });

  it('arranca en CLI, ofrece las dos y expone solo si la variable existe', async () => {
    const d = await withDual({ MI_CLAVE_API: 'valor-secreto' });
    const view = (await d.agentService.list())[0]!;
    expect(view).toMatchObject({ modelos: ['cli-1'], auth: { modo: 'suscripcion', envKey: null }, conexion: { activa: 'cli', disponibles: ['cli', 'api'], apiEnvKey: 'MI_CLAVE_API', apiEnvKeyPresente: true } });
    expect(JSON.stringify(view)).not.toContain('valor-secreto');
    await d.close();
  });

  it('cambia a la API: modelos y autenticación pasan a ser los de la API y se persiste', async () => {
    const d = await withDual({ MI_CLAVE_API: 'x' });
    const view = await d.agentService.update('fake', { conexion: 'api' });
    expect(view).toMatchObject({ modelos: ['api-1'], auth: { modo: 'api-key', envKey: 'MI_CLAVE_API', envKeyPresente: true }, conexion: { activa: 'api' } });
    const back = await d.agentService.update('fake', { conexion: 'cli' });
    expect(back).toMatchObject({ modelos: ['cli-1'], auth: { modo: 'suscripcion' }, conexion: { activa: 'cli' } });
    await d.close();
  });

  it('editar modelos con la API activa toca los de la API y deja los del CLI', async () => {
    const d = await withDual({ MI_CLAVE_API: 'x' });
    await d.agentService.update('fake', { conexion: 'api', modelos: ['api-2'] });
    expect((await d.agentService.get('fake')).modelos).toEqual(['api-2']);
    expect((await d.agentService.update('fake', { conexion: 'cli' })).modelos).toEqual(['cli-1']);
    await d.close();
  });

  it('no deja apuntar a la API si falta la variable (caería en silencio a la suscripción)', async () => {
    const d = await withDual({});
    await expect(d.agentService.update('fake', { conexion: 'api' })).rejects.toThrow(/Falta la variable MI_CLAVE_API/);
    expect((await d.agentService.get('fake')).conexion.activa).toBe('cli');
    await d.close();
  });

  it('un agente sin bloque api rechaza el cambio de conexión', async () => {
    await expect(h.agentService.update('fake', { conexion: 'api' })).rejects.toThrow(ValidationError);
  });

  it('modelo, esfuerzo y permisos por defecto: se validan contra el agente y null los quita', async () => {
    const view = await h.agentService.update('fake', { modeloDefault: ' b ', esfuerzoDefault: 'high', permisosDefault: 'automatico' });
    expect(view).toMatchObject({ modeloDefault: 'b', esfuerzoDefault: 'high', permisosDefault: 'automatico' });
    await expect(h.agentService.update('fake', { esfuerzoDefault: 'altisimo' })).rejects.toThrow(/Esfuerzo inválido/);
    await expect(h.agentService.update('fake', { modeloDefault: '  ' })).rejects.toThrow(ValidationError);
    const cleared = await h.agentService.update('fake', { modeloDefault: null, esfuerzoDefault: null, permisosDefault: null });
    expect(cleared).toMatchObject({ modeloDefault: null, esfuerzoDefault: null, permisosDefault: null });
  });

  it('patchAgentsFile guarda y quita los valores por defecto de una tarea nueva', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'aisd-agents-')), 'agents.json');
    await writeFile(path, JSON.stringify({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'C', modelos: ['haiku'] }] }));
    await patchAgentsFile(path, 'claude', { modeloDefault: 'haiku', esfuerzoDefault: 'high', permisosDefault: 'edicion' });
    expect(JSON.parse(await readFile(path, 'utf8')).agentes[0]).toMatchObject({ modeloDefault: 'haiku', esfuerzoDefault: 'high', permisosDefault: 'edicion' });
    await patchAgentsFile(path, 'claude', { modeloDefault: null, esfuerzoDefault: null, permisosDefault: null });
    expect(JSON.parse(await readFile(path, 'utf8')).agentes[0]).toEqual({ id: 'claude', tipo: 'claude', nombre: 'C', modelos: ['haiku'] });
    // Un modo de permisos inexistente deja el archivo inválido: no se escribe.
    await expect(patchAgentsFile(path, 'claude', { permisosDefault: 'cualquiera' as never })).rejects.toThrow(ConfigError);
  });

  it('patchAgentsFile guarda la conexión y los modelos de la conexión activa; sin bloque api falla', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'aisd-agents-')), 'agents.json');
    const base = { agentes: [{ id: 'claude', tipo: 'claude', nombre: 'C', modelos: ['cli-1'], api: { envKey: 'MI_CLAVE_API' } }, { id: 'qwen', tipo: 'qwen', nombre: 'Q' }] };
    await writeFile(path, JSON.stringify(base));
    await patchAgentsFile(path, 'claude', { conexion: 'api', modelos: ['api-1'] });
    expect(JSON.parse(await readFile(path, 'utf8')).agentes[0]).toEqual({ id: 'claude', tipo: 'claude', nombre: 'C', modelos: ['cli-1'], conexion: 'api', api: { envKey: 'MI_CLAVE_API', modelos: ['api-1'] } });
    await expect(patchAgentsFile(path, 'qwen', { conexion: 'api' })).rejects.toThrow(ConfigError);
  });
});

describe('claves de API desde la pantalla', () => {
  async function withKeys(config: object, base: Record<string, string> = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'aisd-keys-'));
    const env: Record<string, string | undefined> = { PATH: '/usr/bin', ...base };
    const keys = new AgentKeyStore(join(dir, 'keys.json'), join(dir, '.key'), { ...env }, env);
    const d = await createHarness({ config: config as never, processEnv: env, keys });
    return { d, env };
  }
  const dual = { auth: { modo: 'suscripcion' }, api: { envKey: 'MI_CLAVE_API' } };

  it('guardar la clave la deja disponible al instante, habilita el cambio a la API y nunca la devuelve', async () => {
    const { d, env } = await withKeys(dual);
    await expect(d.agentService.update('fake', { conexion: 'api' })).rejects.toThrow(/Falta la variable/);
    const view = await d.agentService.setKey('fake', '  sk-secreto-super-largo  ');
    expect(view.clave).toEqual({ envKey: 'MI_CLAVE_API', presente: true, origen: 'guardada' });
    expect(JSON.stringify(view)).not.toContain('sk-secreto');
    expect(env['MI_CLAVE_API']).toBe('sk-secreto-super-largo'); // recortada
    expect((await d.agentService.update('fake', { conexion: 'api' })).conexion.activa).toBe('api');
    await d.close();
  });

  it('rechaza claves con espacios, saltos de línea o demasiado cortas', async () => {
    const { d } = await withKeys(dual);
    for (const mala of ['corta', 'con espacio dentro', 'linea\nnueva-123456']) {
      await expect(d.agentService.setKey('fake', mala)).rejects.toThrow(ValidationError);
    }
    await d.close();
  });

  it('un agente sin clave de API (suscripción pura) la rechaza', async () => {
    const { d } = await withKeys({ auth: { modo: 'suscripcion' } });
    await expect(d.agentService.setKey('fake', 'sk-secreto-super-largo')).rejects.toThrow(/no usa clave/);
    expect((await d.agentService.get('fake')).clave).toBeNull();
    await d.close();
  });

  it('no deja quitar la clave si el agente apunta a la API y no queda otra; con CLI sí', async () => {
    const { d } = await withKeys(dual);
    await d.agentService.setKey('fake', 'sk-secreto-super-largo');
    await d.agentService.update('fake', { conexion: 'api' });
    await expect(d.agentService.clearKey('fake')).rejects.toThrow(/cambialo a CLI/);
    await d.agentService.update('fake', { conexion: 'cli' });
    expect((await d.agentService.clearKey('fake')).clave).toEqual({ envKey: 'MI_CLAVE_API', presente: false, origen: null });
    await d.close();
  });

  it('un agente api-key (p. ej. OpenCode) también usa la pantalla; la del .env se informa como "entorno"', async () => {
    const { d } = await withKeys({ auth: { modo: 'api-key', envKey: 'OTRA_CLAVE' } }, { OTRA_CLAVE: 'de-entorno-1234' });
    expect((await d.agentService.get('fake')).clave).toEqual({ envKey: 'OTRA_CLAVE', presente: true, origen: 'entorno' });
    expect((await d.agentService.setKey('fake', 'sk-secreto-super-largo')).clave!.origen).toBe('guardada');
    expect((await d.agentService.clearKey('fake')).clave!.origen).toBe('entorno');
    await d.close();
  });
});

describe('patchAgentsFile (archivo real)', () => {
  const base = {
    agentes: [
      { id: 'claude', tipo: 'claude', nombre: 'Claude', modelos: ['sonnet'] },
      { id: 'ollama', tipo: 'opencode', nombre: 'Ollama', runner: { provider: 'ollama', baseURL: 'http://localhost:11434/v1' }, ejecutable: '/usr/local/bin/opencode' },
    ],
  };
  let path: string;
  beforeEach(async () => {
    path = join(await mkdtemp(join(tmpdir(), 'aisd-agents-')), 'agents.json');
    await writeFile(path, JSON.stringify(base, null, 2));
  });

  it('cambia solo lo pedido y conserva el resto del archivo (incluido el ejecutable)', async () => {
    await patchAgentsFile(path, 'ollama', { nombre: 'Ollama local', modelos: ['qwen3'], rolDefault: 'revisar' });
    const saved = JSON.parse(await readFile(path, 'utf8'));
    expect(saved.agentes[1]).toEqual({ ...base.agentes[1], nombre: 'Ollama local', modelos: ['qwen3'], rolDefault: 'revisar' });
    expect(saved.agentes[0]).toEqual(base.agentes[0]);
    expect(() => parseAgentsConfig(saved)).not.toThrow();
  });

  it('rolDefault null elimina la clave', async () => {
    await patchAgentsFile(path, 'claude', { rolDefault: 'revisar' });
    await patchAgentsFile(path, 'claude', { rolDefault: null });
    expect(JSON.parse(await readFile(path, 'utf8')).agentes[0]).not.toHaveProperty('rolDefault');
  });

  it('un cambio que dejaría el archivo inválido no escribe nada', async () => {
    const before = await readFile(path, 'utf8');
    await expect(patchAgentsFile(path, 'claude', { rolDefault: 'Rol Con Espacios' })).rejects.toThrow(ConfigError);
    expect(await readFile(path, 'utf8')).toBe(before);
  });

  it('agente inexistente o archivo ausente dan ConfigError y no dejan temporales', async () => {
    await expect(patchAgentsFile(path, 'nadie', { nombre: 'x' })).rejects.toThrow(ConfigError);
    await expect(patchAgentsFile(`${path}.no`, 'claude', { nombre: 'x' })).rejects.toThrow(ConfigError);
    expect((await readdir(join(path, '..'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe('PATCH /agents/:id (HTTP)', () => {
  it('valida el cuerpo con esquema estricto: no acepta ejecutable ni claves', async () => {
    const { buildApp } = await import('../http/app');
    const app = await buildApp(h.appDeps(3999));
    const call = (payload: object) => app.inject({ method: 'PATCH', url: '/api/v1/agents/fake', headers: { host: '127.0.0.1:3999' }, payload });
    expect((await call({ nombre: 'Otro' })).statusCode).toBe(200);
    expect((await call({ ejecutable: '/bin/sh' })).statusCode).toBe(400);
    expect((await call({ auth: { envKey: 'X' } })).statusCode).toBe(400);
    expect((await call({ rolDefault: 'inexistente' })).statusCode).toBe(400);
    expect(h.adapters.get('fake')!.config.nombre).toBe('Otro');
    expect(h.adapters.get('fake')!.config.ejecutable).toBeUndefined();
    await app.close();
  });
});

void agentConfig;
