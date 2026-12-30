import { describe, expect, it } from 'vitest';
import { ConfigError, facturacionOf, parseAgentsConfig, parseSeedsConfig, resolveConnection } from './config';
import { DEFAULT_ROLE_TEMPLATES, renderTemplate } from './roles';

const validAgents = {
  agentes: [
    { id: 'claude', tipo: 'claude', nombre: 'Claude Code', modelos: ['sonnet'], esfuerzos: ['high'] },
    {
      id: 'ollama',
      tipo: 'opencode',
      nombre: 'Ollama',
      runner: { provider: 'ollama', baseURL: 'http://localhost:11434/v1' },
      auth: { modo: 'ninguna' },
    },
  ],
};

describe('parseAgentsConfig', () => {
  it('acepta una configuración válida y completa los defaults', () => {
    const parsed = parseAgentsConfig(validAgents);
    expect(parsed.agentes).toHaveLength(2);
    const claude = parsed.agentes[0]!;
    expect(claude.auth).toEqual({});
    expect(claude.esfuerzos).toEqual(['high']);
    const ollama = parsed.agentes[1]!;
    expect(ollama.modelos).toEqual([]);
  });

  it('usarConfigUsuario es solo de Codex y booleano', () => {
    const codex = (extra: object) => ({ agentes: [{ id: 'codex', tipo: 'codex', nombre: 'Codex', ...extra }] });
    expect(parseAgentsConfig(codex({ usarConfigUsuario: true })).agentes[0]).toMatchObject({ usarConfigUsuario: true });
    expect((parseAgentsConfig(codex({})).agentes[0] as { usarConfigUsuario?: boolean }).usarConfigUsuario).toBeUndefined();
    expect(() => parseAgentsConfig(codex({ usarConfigUsuario: 'si' }))).toThrow();
    expect(() => parseAgentsConfig({ agentes: [{ id: 'q', tipo: 'qwen', nombre: 'Q', usarConfigUsuario: true }] })).toThrow();
  });

  it('rechaza un tipo desconocido listando los soportados', () => {
    const bad = { agentes: [{ id: 'x', tipo: 'gemini', nombre: 'X' }] };
    expect(() => parseAgentsConfig(bad)).toThrow(ConfigError);
    expect(() => parseAgentsConfig(bad)).toThrow(/soportados: claude, codex, qwen, opencode/);
  });

  it('rechaza ids duplicados', () => {
    const bad = {
      agentes: [
        { id: 'a', tipo: 'claude', nombre: 'A' },
        { id: 'a', tipo: 'codex', nombre: 'B' },
      ],
    };
    expect(() => parseAgentsConfig(bad)).toThrow(/id duplicado: "a"/);
  });

  it('exige runner en agentes opencode', () => {
    const bad = { agentes: [{ id: 'ds', tipo: 'opencode', nombre: 'DeepSeek' }] };
    expect(() => parseAgentsConfig(bad)).toThrow(/runner/);
  });

  it('rechaza claves desconocidas (typos) en vez de ignorarlas', () => {
    const bad = { agentes: [{ id: 'a', tipo: 'claude', nombre: 'A', modleos: ['x'] }] };
    expect(() => parseAgentsConfig(bad)).toThrow(ConfigError);
  });

  it('exige que envKey sea un NOMBRE de variable, no un valor (anti-secreto en el JSON)', () => {
    const bad = {
      agentes: [{ id: 'a', tipo: 'qwen', nombre: 'A', auth: { envKey: 'sk-live-abc123' } }], // gitleaks:allow (valor ficticio)
    };
    expect(() => parseAgentsConfig(bad)).toThrow(/nombre de variable de entorno/);
  });

  it('rechaza suscripción combinada con envKey (cambiaría la facturación en silencio)', () => {
    const bad = { agentes: [{ id: 'claude', tipo: 'claude', nombre: 'C', auth: { modo: 'suscripcion', envKey: 'ANTHROPIC_API_KEY' } }] };
    expect(() => parseAgentsConfig(bad)).toThrow(/no admite envKey/);
  });

  it('rechaza un slug inválido', () => {
    expect(() => parseAgentsConfig({ agentes: [{ id: 'Mi Agente', tipo: 'claude', nombre: 'X' }] })).toThrow(/slug/);
  });

  it('rechaza una lista vacía', () => {
    expect(() => parseAgentsConfig({ agentes: [] })).toThrow(/al menos un agente/);
  });

  it('el mensaje incluye el origen del archivo', () => {
    expect(() => parseAgentsConfig({}, '/tmp/x/agents.json')).toThrow(/\/tmp\/x\/agents\.json/);
  });

});

describe('parseSeedsConfig', () => {
  const valid = {
    dominios: [
      {
        nombre: 'Personal',
        color: '#7fb5ff',
        proyectos: [{ nombre: 'mi-api', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/tmp/mi-api' }] }],
      },
    ],
  };

  it('acepta seeds válidos', () => {
    expect(parseSeedsConfig(valid).dominios[0]!.proyectos[0]!.componentes).toHaveLength(1);
  });

  it('acepta la URL opcional de un componente y rechaza una inválida', () => {
    const conUrl = { dominios: [{ nombre: 'D', color: '#112233', proyectos: [{ nombre: 'p', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/x', url: 'http://localhost:8313' }] }] }] };
    expect(parseSeedsConfig(conUrl).dominios[0]!.proyectos[0]!.componentes[0]!.url).toBe('http://localhost:8313');
    const mala = { dominios: [{ nombre: 'D', color: '#112233', proyectos: [{ nombre: 'p', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/x', url: 'no-es-url' }] }] }] };
    expect(() => parseSeedsConfig(mala)).toThrow(ConfigError);
  });

  it('rechaza colores que no son #RRGGBB', () => {
    const bad = { dominios: [{ nombre: 'X', color: 'azul' }] };
    expect(() => parseSeedsConfig(bad)).toThrow(/#RRGGBB/);
  });

  it('rechaza dominios y proyectos duplicados', () => {
    const dupDomain = { dominios: [valid.dominios[0], valid.dominios[0]] };
    expect(() => parseSeedsConfig(dupDomain)).toThrow(/dominio duplicado/);

    const dupProject = {
      dominios: [
        {
          nombre: 'D',
          color: '#000000',
          proyectos: [{ nombre: 'p' }, { nombre: 'p' }],
        },
      ],
    };
    expect(() => parseSeedsConfig(dupProject)).toThrow(/proyecto duplicado/);
  });
});

describe('plantillas de rol', () => {
  it('trae los cuatro roles iniciales', () => {
    expect(Object.keys(DEFAULT_ROLE_TEMPLATES).sort()).toEqual(['documentar', 'implementar', 'revisar', 'tests']);
  });

  it('renderTemplate sustituye variables y vacía las ausentes', () => {
    const out = renderTemplate('Hola {{nombre}}{{falta}}!', { nombre: 'mundo' });
    expect(out).toBe('Hola mundo!');
  });
});

describe('facturacionOf', () => {
  const agente = (raw: object) => parseAgentsConfig({ agentes: [{ id: 'a', nombre: 'A', ...raw }] }).agentes[0]!;

  it('suscripción o login de ChatGPT: el costo es un equivalente; clave de API: pagado por uso', () => {
    expect(facturacionOf(agente({ tipo: 'claude', auth: { modo: 'suscripcion' } }))).toBe('suscripcion');
    expect(facturacionOf(agente({ tipo: 'codex', auth: { modo: 'login-chatgpt' } }))).toBe('suscripcion');
    expect(facturacionOf(agente({ tipo: 'opencode', runner: { provider: 'horno' }, auth: { modo: 'api-key', envKey: 'CLAVE_HORNO' } }))).toBe('api');
  });

  it('sigue a la conexión ACTIVA: la misma suscripción con la API elegida se paga por uso', () => {
    const raw = { tipo: 'codex', auth: { modo: 'login-chatgpt' }, api: { envKey: 'CLAVE_HORNO' } };
    expect(facturacionOf(agente(raw))).toBe('suscripcion');
    expect(facturacionOf(agente({ ...raw, conexion: 'api' }))).toBe('api');
  });

  it('sin modo: Claude y Codex usan el login de su CLI; el resto, y un modelo local, no se sabe', () => {
    expect(facturacionOf(agente({ tipo: 'claude' }))).toBe('suscripcion');
    expect(facturacionOf(agente({ tipo: 'codex' }))).toBe('suscripcion');
    expect(facturacionOf(agente({ tipo: 'qwen' }))).toBeNull();
    expect(facturacionOf(agente({ tipo: 'opencode', runner: { provider: 'ollama' }, auth: { modo: 'ninguna' } }))).toBeNull();
  });
});

describe('conexión CLI / API', () => {
  const dual = (extra: object = {}) => ({
    agentes: [{ id: 'claude', tipo: 'claude', nombre: 'Claude', modelos: ['sonnet'], auth: { modo: 'suscripcion' }, api: { envKey: 'MI_CLAVE_API', modelos: ['opus'] }, ...extra }],
  });

  it('sin bloque api solo hay CLI y se usan auth y modelos tal cual', () => {
    const conn = resolveConnection(parseAgentsConfig(validAgents).agentes[0]!);
    expect(conn).toMatchObject({ activa: 'cli', disponibles: ['cli'], modelos: ['sonnet'] });
  });

  it('con api y sin conexion queda en CLI; con conexion "api" usa la clave y los modelos de la API', () => {
    expect(resolveConnection(parseAgentsConfig(dual()).agentes[0]!)).toMatchObject({ activa: 'cli', disponibles: ['cli', 'api'], modelos: ['sonnet'], auth: { modo: 'suscripcion' } });
    expect(resolveConnection(parseAgentsConfig(dual({ conexion: 'api' })).agentes[0]!)).toMatchObject({ activa: 'api', auth: { modo: 'api-key', envKey: 'MI_CLAVE_API' }, modelos: ['opus'] });
  });

  it('la API sin modelos propios hereda los del agente', () => {
    const raw = dual({ conexion: 'api', api: { envKey: 'MI_CLAVE_API' } });
    expect(resolveConnection(parseAgentsConfig(raw).agentes[0]!).modelos).toEqual(['sonnet']);
  });

  it('conexion "api" sin bloque api es inválido', () => {
    expect(() => parseAgentsConfig({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'C', conexion: 'api' }] })).toThrow(/requiere el bloque "api"/);
  });

  it('con bloque api, auth no puede ser api-key (sería ambiguo)', () => {
    expect(() => parseAgentsConfig(dual({ auth: { modo: 'api-key', envKey: 'OTRA' } }))).toThrow(/describe la conexión CLI/);
  });

  it('solo Claude y Codex admiten el bloque api', () => {
    expect(() => parseAgentsConfig({ agentes: [{ id: 'q', tipo: 'qwen', nombre: 'Q', api: { envKey: 'K' } }] })).toThrow(ConfigError);
    expect(() => parseAgentsConfig({ agentes: [{ id: 'x', tipo: 'codex', nombre: 'X', auth: { modo: 'login-chatgpt' }, api: { envKey: 'OPENAI_API_KEY' } }] })).not.toThrow();
  });
});
