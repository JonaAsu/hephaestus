import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { ConnectionsService, entornoFromAppEnv, mcpPromptNote, parseDbEnv, writeMcpFile } from './connections';

let h: Harness | undefined;
afterEach(() => h?.close());

const horno = (): string => mkdtempSync(join(tmpdir(), 'aisd-conexiones-'));
const env = (host: string, base: string, appEnv = 'local') => `APP_NAME=Horno\nAPP_ENV=${appEnv}\nDB_CONNECTION=sqlsrv\nDB_HOST=${host}\nDB_DATABASE=${base}\nDB_USERNAME=panadero\nDB_PASSWORD=clave-secreta\n`;
const TESTING = { host: 'db-testing', entorno: 'testing' as const, mcp: 'mcp-sqlserver-testing', descripcion: null };

async function setup(contenido: string | null = env('db-testing', 'Horno')) {
  const cwd = horno();
  if (contenido !== null) writeFileSync(join(cwd, '.env'), contenido);
  const harness = await createHarness({ cwd });
  h = harness;
  const service = new ConnectionsService({ uow: harness.uow, logger: silentLogger });
  const [component] = await harness.uow.repos.components.listByProject(harness.projectId);
  const conexion = async () => (await service.view()).conexiones.find((c) => c.componentId === component!.id)!;
  return { cwd, service, component: component!, conexion, write: (texto: string) => writeFileSync(join(cwd, '.env'), texto) };
}

describe('parseDbEnv', () => {
  it('toma solo host, base, APP_ENV y motor: usuario y clave no salen del archivo', () => {
    const reading = parseDbEnv(env('db-testing', 'Horno'));
    expect(reading).toEqual({ host: 'db-testing', base: 'Horno', appEnv: 'local', driver: 'sqlsrv' });
    expect(JSON.stringify(reading)).not.toContain('clave-secreta');
    expect(JSON.stringify(reading)).not.toContain('panadero');
  });

  it('entiende comillas, comentarios y `export`; ignora líneas comentadas', () => {
    expect(parseDbEnv('#DB_HOST=viejo\nexport DB_HOST="db uno"\nDB_DATABASE=Horno # la base\n')).toMatchObject({ host: 'db uno', base: 'Horno' });
  });

  it('sin base declarada no hay conexión', () => {
    expect(parseDbEnv('APP_ENV=local\nAPP_NAME=x\n')).toBeNull();
    expect(parseDbEnv('DB_HOST=\nDB_DATABASE=\n')).toBeNull();
  });
});

describe('entornoFromAppEnv', () => {
  it.each([['production', 'produccion'], ['PROD', 'produccion'], ['testing', 'testing'], ['staging', 'testing'], ['local', 'desarrollo'], ['development', 'desarrollo'], ['raro', null], [null, null]])('%s → %s', (value, esperado) => {
    expect(entornoFromAppEnv(value)).toBe(esperado);
  });
});

describe('ConnectionsService', () => {
  it('un host sin clasificar se muestra, sugiere por APP_ENV y no da MCP', async () => {
    const { service, conexion, cwd } = await setup(env('db-nuevo', 'Horno', 'production'));
    await service.syncProject(h!.projectId);
    const c = await conexion();
    expect(c).toMatchObject({ entorno: 'produccion', entornoOrigen: 'app_env', mcp: null });
    expect(c.avisos.join()).toContain('no está en la tabla');
    expect((await service.view()).sinClasificar).toEqual([{ host: 'db-nuevo', sugerido: 'produccion', componentes: ['api'] }]);
    expect(await service.projectServers(h!.projectId)).toEqual({});
    expect(existsSync(join(cwd, '.mcp.json'))).toBe(false);
  });

  it('con el host en la tabla, solo su base por su contenedor, en .mcp.json y para los runs', async () => {
    const { service, cwd, conexion } = await setup();
    await service.addHost(TESTING);
    expect((await service.syncProject(h!.projectId)).escritos).toEqual([join(cwd, '.mcp.json')]);
    expect(await conexion()).toMatchObject({ entorno: 'testing', entornoOrigen: 'tabla', mcp: 'mcp-sqlserver-testing', avisos: [] });
    const servers = await service.projectServers(h!.projectId);
    expect(Object.keys(servers)).toEqual(['mssql-testing']);
    expect(servers['mssql-testing']!.args).toEqual(['exec', '-i', '-e', 'MSSQL_SCOPE=db-testing=Horno', '-e', 'MSSQL_SCOPE_RULES=db-testing=funciones', '-e', expect.stringMatching(/^MCP_PROJECT=/), 'mcp-sqlserver-testing', 'node', '/app/server.js']);
    expect(JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers).toEqual(servers);
    expect(readFileSync(join(cwd, '.mcp.json'), 'utf8')).not.toContain('clave-secreta');
    expect((await service.syncProject(h!.projectId)).escritos).toEqual([]); // sin cambios no reescribe
  });

  it('un .env tocado a mano no cambia nada hasta sincronizar: se marca como diferencia', async () => {
    const { service, conexion, write } = await setup();
    await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    write(env('db-produccion', 'Otra'));
    const c = await conexion();
    expect(c.difiere).toBe(true);
    expect(c.guardada).toMatchObject({ host: 'db-testing', base: 'Horno' });
    expect(c.detectada).toMatchObject({ host: 'db-produccion', base: 'Otra' });
    expect(Object.keys(await service.projectServers(h!.projectId))).toEqual(['mssql-testing']);

    await service.syncProject(h!.projectId);
    expect((await conexion()).guardada).toMatchObject({ host: 'db-produccion', base: 'Otra' });
    expect(await service.projectServers(h!.projectId)).toEqual({}); // ese host no está en la tabla: el acceso no se abre solo
  });

  it('fijada a mano, sincronizar no la pisa; «usar el .env» la devuelve', async () => {
    const { service, conexion, component } = await setup();
    await service.addHost(TESTING);
    await service.setManual(component.id, { host: 'db-testing', base: 'Manual' });
    await service.syncProject(h!.projectId);
    expect((await conexion()).guardada).toMatchObject({ base: 'Manual', manual: true });
    expect((await service.projectServers(h!.projectId))['mssql-testing']!.args).toContain('MSSQL_SCOPE=db-testing=Manual');
    await service.resetToEnv(component.id);
    expect((await conexion()).guardada).toMatchObject({ base: 'Horno', manual: false });
  });

  it('un componente sin .env también se puede cargar a mano', async () => {
    const { service, conexion, component } = await setup(null);
    expect(await conexion()).toMatchObject({ guardada: null, detectada: null, entorno: null, avisos: [] });
    await service.addHost(TESTING);
    await service.setManual(component.id, { host: 'db-testing', base: 'Horno' });
    expect(Object.keys(await service.projectServers(h!.projectId))).toEqual(['mssql-testing']);
    await service.resetToEnv(component.id);
    expect((await conexion()).guardada).toBeNull();
  });

  it('avisa si APP_ENV contradice a la tabla en algo que toca producción; `local` contra testing es lo normal', async () => {
    const { service, conexion, write } = await setup();
    await service.addHost(TESTING);
    expect((await conexion()).avisos).toEqual([]);
    write(env('db-testing', 'Horno', 'production'));
    expect((await conexion()).avisos.join()).toContain('APP_ENV dice production');
  });

  it('valida lo que iría a un argumento de docker', async () => {
    const { service, component } = await setup();
    await expect(service.addHost({ ...TESTING, mcp: '--privileged' })).rejects.toThrow(/contenedor inválido/);
    await expect(service.setManual(component.id, { host: 'db-testing', base: 'a,b' })).rejects.toThrow(/base inválido/);
    await expect(service.setManual(component.id, { host: 'db-testing', base: '-x' })).rejects.toThrow(/base inválido/);
    await service.addHost(TESTING);
    await expect(service.addHost(TESTING)).rejects.toThrow(/ya está/);
  });

  it('una base con caracteres raros en el .env no llega al MCP', async () => {
    const { service } = await setup(env('db-testing', 'a,otra'));
    await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    expect(await service.projectServers(h!.projectId)).toEqual({});
  });

  it('el alcance distingue la misma base en dos hosts del mismo contenedor', async () => {
    const { service, component } = await setup();
    await service.addHost(TESTING);
    await service.addHost({ ...TESTING, host: 'db-copia' });
    await service.setManual(component.id, { host: 'db-copia', base: 'Horno' });
    await service.setAdditional(h!.projectId, [{ host: 'db-testing', base: 'Horno' }]);
    const { args } = (await service.projectServers(h!.projectId))['mssql-testing']!;
    expect(args).toContain('MSSQL_SCOPE=db-copia=Horno;db-testing=Horno');
    expect(args).toContain('MSSQL_SCOPE_READONLY=db-testing=Horno');
  });

  it('una base de consulta se suma sin releer el .env, y no le quita permisos a una base del proyecto', async () => {
    const { service, cwd, conexion, write } = await setup();
    await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    write(env('db-otro', 'Otra'));
    const resultado = await service.setAdditional(h!.projectId, [{ host: 'db-testing', base: 'Harina' }, { host: 'db-testing', base: 'horno' }, { host: 'db-testing', base: 'Harina' }]);
    expect(resultado.escritos).toEqual([join(cwd, '.mcp.json')]);
    expect((await conexion()).guardada).toMatchObject({ host: 'db-testing', base: 'Horno' });
    const { args } = (await service.projectServers(h!.projectId))['mssql-testing']!;
    expect(args).toContain('MSSQL_SCOPE=db-testing=Horno|Harina');
    expect(args).toContain('MSSQL_SCOPE_READONLY=db-testing=Harina');
    expect((await service.view()).adicionales).toEqual([
      { projectId: h!.projectId, host: 'db-testing', base: 'Harina', mcp: 'mcp-sqlserver-testing' },
      { projectId: h!.projectId, host: 'db-testing', base: 'horno', mcp: 'mcp-sqlserver-testing' },
    ]);
    await service.setAdditional(h!.projectId, []);
    expect((await service.projectServers(h!.projectId))['mssql-testing']!.args.some((a) => a.startsWith('MSSQL_SCOPE_READONLY='))).toBe(false);
  });

  it('una base de consulta exige un host con contenedor; si el host lo pierde, deja de llegar', async () => {
    const { service } = await setup(null);
    await expect(service.setAdditional(h!.projectId, [{ host: 'db-testing', base: 'Harina' }])).rejects.toThrow(/no tiene un contenedor/);
    const host = await service.addHost(TESTING);
    await expect(service.setAdditional(h!.projectId, [{ host: 'db-testing', base: 'a|b' }])).rejects.toThrow(/base inválido/);
    await service.setAdditional(h!.projectId, [{ host: 'db-testing', base: 'Harina' }]);
    expect(Object.keys(await service.projectServers(h!.projectId))).toEqual(['mssql-testing']);
    await service.updateHost(host.id, { mcp: null });
    expect(await service.projectServers(h!.projectId)).toEqual({});
    expect((await service.view()).adicionales[0]).toMatchObject({ base: 'Harina', mcp: null });
  });

  it('un servidor completo ve todo el host en solo lectura, y la base propia sigue siendo la primera y escribible', async () => {
    const { service, cwd } = await setup();
    await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    const resultado = await service.setWholeServers(h!.projectId, [{ host: 'db-testing' }]);
    expect(resultado.escritos).toEqual([join(cwd, '.mcp.json')]);
    const { args } = (await service.projectServers(h!.projectId))['mssql-testing']!;
    expect(args).toContain('MSSQL_SCOPE=db-testing=Horno|*');
    expect(args).toContain('MSSQL_SCOPE_READONLY=db-testing=*');
    expect(await service.projectMcp(h!.projectId)).toEqual([{ nombre: 'mssql-testing', contenedor: 'mcp-sqlserver-testing', entorno: 'testing', hosts: [{ host: 'db-testing', bases: ['Horno'], consulta: [], completo: true, permisos: ['funciones'] }] }]);
  });

  it('un proyecto sin .env puede tener solo un servidor completo', async () => {
    const { service } = await setup(null);
    await expect(service.setWholeServers(h!.projectId, [{ host: 'db-testing' }])).rejects.toThrow(/no tiene un contenedor/);
    await service.addHost(TESTING);
    await service.addHost({ ...TESTING, host: 'db-copia' });
    await service.setWholeServers(h!.projectId, [{ host: 'db-testing' }, { host: 'db-copia' }, { host: 'db-testing' }]);
    const { args } = (await service.projectServers(h!.projectId))['mssql-testing']!;
    expect(args).toContain('MSSQL_SCOPE=db-testing=*;db-copia=*');
    expect(args).toContain('MSSQL_SCOPE_READONLY=db-testing=*;db-copia=*');
    expect((await service.view()).servidoresCompletos).toEqual([
      { projectId: h!.projectId, host: 'db-testing', mcp: 'mcp-sqlserver-testing' },
      { projectId: h!.projectId, host: 'db-copia', mcp: 'mcp-sqlserver-testing' },
    ]);
    await service.setWholeServers(h!.projectId, []);
    expect(await service.projectServers(h!.projectId)).toEqual({});
    await expect(service.projectMcp('no-existe')).rejects.toThrow();
  });

  it('los permisos son por proyecto y por host; arrancan con lectura y funciones', async () => {
    const { service, cwd } = await setup();
    await service.addHost(TESTING);
    await service.addHost({ ...TESTING, host: 'db-copia' });
    await service.syncProject(h!.projectId);
    await service.setWholeServers(h!.projectId, [{ host: 'db-copia' }]);
    const resultado = await service.setPermissions(h!.projectId, 'db-testing', ['escritura', 'sp', 'linked', 'sp']);
    expect(resultado.escritos).toEqual([join(cwd, '.mcp.json')]);
    const { args } = (await service.projectServers(h!.projectId))['mssql-testing']!;
    expect(args).toContain('MSSQL_SCOPE_RULES=db-testing=escritura,sp,linked;db-copia=funciones');
    await service.setPermissions(h!.projectId, 'db-testing', []);
    expect((await service.projectServers(h!.projectId))['mssql-testing']!.args).toContain('MSSQL_SCOPE_RULES=db-testing=;db-copia=funciones');
  });

  it('producción admite SP pero no escritura directa ni linked servers, ni siquiera si se marcaron antes de reclasificar el host', async () => {
    const { service } = await setup();
    const host = await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    await service.setPermissions(h!.projectId, 'db-testing', ['escritura', 'sp', 'linked', 'funciones']);
    await service.updateHost(host.id, { entorno: 'produccion' });
    expect((await service.projectMcp(h!.projectId))[0]!.hosts[0]!.permisos).toEqual(['sp', 'funciones']);
    expect((await service.projectServers(h!.projectId))['mssql-produccion']!.args).toContain('MSSQL_SCOPE_RULES=db-testing=sp,funciones');
    await expect(service.setPermissions(h!.projectId, 'db-testing', ['escritura'])).rejects.toThrow(/escritura directa/);
    await expect(service.setPermissions(h!.projectId, 'db-testing', ['linked'])).rejects.toThrow(/linked servers/);
    await service.setPermissions(h!.projectId, 'db-testing', ['funciones', 'sp']);
  });

  it('los permisos exigen un host con contenedor', async () => {
    const { service } = await setup();
    await expect(service.setPermissions(h!.projectId, 'db-testing', ['sp'])).rejects.toThrow(/no tiene un contenedor/);
    await expect(service.setPermissions('no-existe', 'db-testing', [])).rejects.toThrow();
  });

  it('un host con los separadores del alcance no se acepta', async () => {
    const { service, component } = await setup();
    await expect(service.addHost({ ...TESTING, host: 'a=b;c' })).rejects.toThrow(/Host inválido/);
    await expect(service.setManual(component.id, { host: 'a|b', base: 'Horno' })).rejects.toThrow(/Host inválido/);
  });

  it('un host raro en el .env no llega al alcance', async () => {
    const { service } = await setup(env('db;otra=Secreta', 'Horno'));
    await service.syncProject(h!.projectId);
    expect(await service.projectServers(h!.projectId)).toEqual({});
  });

  it('borrar un host le quita el MCP a sus proyectos y lo vuelve a dejar sin clasificar', async () => {
    const { service } = await setup();
    const host = await service.addHost(TESTING);
    await service.syncProject(h!.projectId);
    await service.removeHost(host.id);
    expect(await service.projectServers(h!.projectId)).toEqual({});
    expect((await service.view()).sinClasificar.map((s) => s.host)).toEqual(['db-testing']);
  });
});

describe('writeMcpFile', () => {
  const spec = { command: 'docker', args: ['exec', 'x', 'node', '/app/server.js'] };

  it('no toca los otros servidores ni otras claves; reemplaza y quita los suyos', () => {
    const cwd = horno();
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ otra: 1, mcpServers: { ajeno: { command: 'npx' }, 'mssql-viejo': spec } }));
    expect(writeMcpFile(cwd, { 'mssql-testing': spec })).toBe(true);
    expect(JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8'))).toEqual({ otra: 1, mcpServers: { ajeno: { command: 'npx' }, 'mssql-testing': spec } });
    expect(writeMcpFile(cwd, {})).toBe(true);
    expect(JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers).toEqual({ ajeno: { command: 'npx' } });
  });

  it('no crea un archivo para no poner nada; uno inválido no se toca', () => {
    const cwd = horno();
    expect(writeMcpFile(cwd, {})).toBe(false);
    expect(existsSync(join(cwd, '.mcp.json'))).toBe(false);
    writeFileSync(join(cwd, '.mcp.json'), '{ roto');
    expect(() => writeMcpFile(cwd, { 'mssql-testing': spec })).toThrow(/no es JSON/);
    expect(readFileSync(join(cwd, '.mcp.json'), 'utf8')).toBe('{ roto');
  });
});

describe('mcpPromptNote', () => {
  it('dice qué bases tiene, y nada si no hay', () => {
    expect(mcpPromptNote({})).toBe('');
    const nota = mcpPromptNote({ 'mssql-testing': { command: 'docker', args: ['-e', 'MSSQL_SCOPE=db-uno=Horno|Pan;db-dos=Horno', '-e', 'MSSQL_SCOPE_READONLY=db-uno=Pan'] } });
    expect(nota).toContain('- mssql-testing, host db-uno: Horno, Pan (solo consulta)');
    expect(nota).toContain('- mssql-testing, host db-dos: Horno');
    expect(nota).toContain('indicá siempre `server`');
    const completo = mcpPromptNote({ 'mssql-testing': { command: 'docker', args: ['-e', 'MSSQL_SCOPE=db-uno=Horno|*', '-e', 'MSSQL_SCOPE_READONLY=db-uno=*', '-e', 'MSSQL_SCOPE_RULES=db-uno=funciones,sp,linked'] } });
    expect(completo).toContain('- mssql-testing, host db-uno: Horno, todas las demás bases (solo consulta). Permitido: lectura, funciones, procedimientos con execute_procedure, lectura por linked servers con read_data.');
  });
});
