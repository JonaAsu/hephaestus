import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentView } from '../../test/fake-api';
import { capabilityLines, effectivePercent, formatModels, limitLabel, loadOpened, parseModels, planLabel, saveOpened, resetLabel, statusOf, withDetected } from './agents-model';

const state = (over: object) => ({ agentId: 'x', saludable: true, version: null, modelosDetectados: null, ultimoProbeAt: 1, detalle: null, ...over });

describe('statusOf', () => {
  it('sin chequeo, disponible y no disponible', () => {
    expect(statusOf(agentView())).toEqual({ label: 'Sin chequear', tone: 'mute' });
    expect(statusOf(agentView({ estado: state({}) }))).toEqual({ label: 'Disponible', tone: 'ok' });
    expect(statusOf(agentView({ estado: state({ saludable: false }) }))).toEqual({ label: 'No disponible', tone: 'bad' });
    expect(statusOf(agentView({ estado: state({ ultimoProbeAt: null }) }))).toEqual({ label: 'Sin chequear', tone: 'mute' });
  });
});

describe('parseModels', () => {
  it('acepta líneas y comas, recorta, deduplica y descarta vacíos', () => {
    expect(parseModels('a\n b ,c,, \nA\na')).toEqual(['a', 'b', 'c', 'A']);
    expect(parseModels('  \n ')).toEqual([]);
  });
  it('conserva los dos puntos y barras de ids reales de modelos', () => {
    expect(parseModels('qwen3-coder:30b\nunsloth/qwen3')).toEqual(['qwen3-coder:30b', 'unsloth/qwen3']);
  });
  it('es inverso de formatModels', () => {
    expect(parseModels(formatModels(['x', 'y:1']))).toEqual(['x', 'y:1']);
  });
});

describe('withDetected', () => {
  it('suma los detectados sin repetir y respeta el orden declarado', () => {
    expect(withDetected(['b', 'a'], ['a', 'c'])).toEqual(['b', 'a', 'c']);
  });
});

describe('capabilityLines', () => {
  it('distingue lo que sí y lo que no puede', () => {
    const lines = capabilityLines(agentView({ capacidades: { resume: 'no-verificado', fork: false, modeloPorRun: true, esfuerzos: [], aprobacionInteractiva: false, reporteCosto: false, presupuestoNativo: false } }));
    expect(lines).toEqual([
      { texto: 'Continuar sesiones (sin verificar)', si: true },
      { texto: 'Ejecutar en una copia (fork)', si: false },
      { texto: 'Esfuerzo por run', si: false },
      { texto: 'Costo en USD y presupuesto', si: false },
      { texto: 'Aprobación interactiva', si: false },
    ]);
  });
  it('lista los niveles de esfuerzo', () => {
    expect(capabilityLines(agentView()).find((l) => l.texto.startsWith('Esfuerzo'))).toMatchObject({ texto: 'Esfuerzo: low · medium · high', si: true });
  });
});

describe('límites del plan', () => {
  const NOW = 1_800_000_000_000;
  it('nombra cada ventana; una nueva del proveedor, con su propio nombre', () => {
    expect(limitLabel({ clave: 'sesion', detalle: null })).toBe('Sesión (5 h)');
    expect(limitLabel({ clave: 'semana', detalle: null })).toBe('Semana');
    expect(limitLabel({ clave: 'semana-modelo', detalle: 'Fable' })).toBe('Semana · Fable');
    expect(limitLabel({ clave: 'otro', detalle: 'Horno compartido' })).toBe('Horno compartido');
    expect(limitLabel({ clave: 'otro', detalle: null })).toBe('Otro límite');
  });
  it('una ventana cuyo reinicio ya pasó (dato viejo de Codex) arrancó de cero', () => {
    expect(effectivePercent({ porcentaje: 80, reiniciaAt: NOW - 1 }, NOW)).toBe(0);
    expect(effectivePercent({ porcentaje: 80, reiniciaAt: NOW + 1 }, NOW)).toBe(80);
    expect(effectivePercent({ porcentaje: 80, reiniciaAt: null }, NOW)).toBe(80);
  });
  it('cuándo se reinicia: minutos, horas o el día', () => {
    expect(resetLabel(null, NOW)).toBe('');
    expect(resetLabel(NOW - 1, NOW)).toBe('ya se reinició');
    expect(resetLabel(NOW + 25 * 60_000, NOW)).toBe('se reinicia en 25 min');
    expect(resetLabel(NOW + (2 * 60 + 10) * 60_000, NOW)).toBe('se reinicia en 2 h 10 min');
    expect(resetLabel(NOW + 3 * 86_400_000, NOW)).toMatch(/^se reinicia el /);
  });
  it('el plan con mayúscula inicial', () => {
    expect(planLabel('max')).toBe('Max');
    expect(planLabel('plus')).toBe('Plus');
    expect(planLabel(null)).toBeNull();
  });
});

describe('tarjetas abiertas', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });
  it('sin nada guardado es null (rige el valor por defecto); guarda y lee la lista, incluso vacía', () => {
    expect(loadOpened()).toBeNull();
    saveOpened(new Set(['claude', 'codex']));
    expect([...loadOpened()!]).toEqual(['claude', 'codex']);
    saveOpened(new Set());
    expect(loadOpened()!.size).toBe(0); // «todas cerradas» es una decisión, no la falta de una
  });
  it('lo que no es una lista, o trae cosas que no son texto, se ignora', () => {
    window.localStorage.setItem('aisd.agentes.abiertas', '[1,"x",null]');
    expect([...loadOpened()!]).toEqual(['x']);
    for (const raro of ['{no es json', '{"a":1}', '"claude"']) {
      window.localStorage.setItem('aisd.agentes.abiertas', raro);
      expect(loadOpened()).toBeNull();
    }
  });
  it('sin almacenamiento (ventana privada): null y sin error al guardar', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    expect(loadOpened()).toBeNull();
    expect(() => saveOpened(new Set(['claude']))).not.toThrow();
  });
});
