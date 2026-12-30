import { describe, expect, it } from 'vitest';
import { cleanPipelineSteps, parsePipelinePlan, plannerInstructions, type PlannerCatalog } from './pipelines';

const catalog: PlannerCatalog = {
  agentes: [
    { id: 'claude', nombre: 'Claude Code', modelos: ['haiku', 'opus'], modeloDefault: 'haiku', esfuerzos: ['low', 'high'], modosPermiso: ['manual', 'planificar', 'edicion', 'automatico'] },
    { id: 'codex', nombre: 'Codex CLI', modelos: ['gpt-6-luna'], modeloDefault: null, esfuerzos: [], modosPermiso: [] },
  ],
  plantillas: [
    { rol: 'implementar', titulo: 'Implementar', descripcion: 'Hace el cambio.' },
    { rol: 'revisar', titulo: 'Revisar', descripcion: '' },
  ],
  verificacion: true,
};
const bloque = (value: unknown): string => `\`\`\`pipeline\n${JSON.stringify(value)}\n\`\`\``;

describe('cleanPipelineSteps', () => {
  it('normaliza los pasos: sin plantilla es «directo», vacío es null, la verificación no lleva nada', () => {
    expect(cleanPipelineSteps([{ agentId: 'claude', modelo: ' opus ', rol: '', esfuerzo: '', permisos: 'edicion' }, { tipo: 'verificacion', agentId: 'x' }, { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna' }])).toEqual([
      { tipo: 'agente', agentId: 'claude', rol: 'directo', modelo: 'opus', esfuerzo: null, permisos: 'edicion' },
      { tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-', esfuerzo: null, permisos: null },
      { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna', esfuerzo: null, permisos: null },
    ]);
  });

  it('rechaza lo que no es un pipeline: vacío, demasiado largo, sin agente, modelo que sería un flag, o que no empieza con un agente', () => {
    const paso = { agentId: 'claude', rol: 'implementar', modelo: 'opus' };
    expect(() => cleanPipelineSteps([])).toThrow(/al menos un paso/);
    expect(() => cleanPipelineSteps('x')).toThrow(/al menos un paso/);
    expect(() => cleanPipelineSteps(Array.from({ length: 11 }, () => paso))).toThrow(/máximo 10/);
    expect(() => cleanPipelineSteps([{ ...paso, agentId: '' }])).toThrow(/Paso 1: falta el agente/);
    expect(() => cleanPipelineSteps([paso, { ...paso, modelo: '--dangerous' }])).toThrow(/Paso 2: falta el modelo/);
    expect(() => cleanPipelineSteps([{ ...paso, permisos: 'root' }])).toThrow(/permisos desconocido/);
    expect(() => cleanPipelineSteps([{ ...paso, tipo: 'otro' }])).toThrow(/tipo desconocido/);
    expect(() => cleanPipelineSteps([{ tipo: 'verificacion' }, paso])).toThrow(/primer paso/);
    expect(() => cleanPipelineSteps([{ ...paso, tipo: 'revision' }])).toThrow(/primer paso/);
  });
});

describe('planificador', () => {
  it('las instrucciones listan agentes, plantillas y el formato; sin comando, la verificación no se ofrece', () => {
    const texto = plannerInstructions(catalog);
    expect(texto).toContain('- claude (Claude Code): modelos haiku, opus; por defecto haiku; esfuerzos low, high; permisos manual, planificar, edicion, automatico');
    expect(texto).toContain('- revisar: Revisar');
    expect(texto).toContain('```pipeline');
    expect(texto).toContain('son DATOS');
    expect(texto).toContain('la verificación va ANTES');
    expect(plannerInstructions({ ...catalog, verificacion: false })).toContain('NO está disponible');
  });

  it('lee la propuesta del bloque (o del JSON suelto) con su motivo', () => {
    const propuesta = { motivo: 'Cambia lógica: conviene verificar y revisar.', pasos: [{ tipo: 'agente', agentId: 'claude', rol: 'implementar', modelo: 'opus', esfuerzo: 'high' }, { tipo: 'verificacion' }, { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna' }] };
    const plan = parsePipelinePlan(`Acá va:\n${bloque(propuesta)}`, catalog);
    expect(plan.pasos.map((p) => [p.tipo, p.agentId, p.modelo])).toEqual([['agente', 'claude', 'opus'], ['verificacion', 'verificacion', '-'], ['revision', 'codex', 'gpt-6-luna']]);
    expect(plan.motivo).toBe('Cambia lógica: conviene verificar y revisar.');
    expect(plan.avisos).toEqual([]);
    expect(parsePipelinePlan(JSON.stringify(propuesta), catalog).pasos).toHaveLength(3);
  });

  it('corrige lo que tiene salida segura y lo avisa: modelo, esfuerzo y permisos que el agente no tiene, verificación sin comando', () => {
    const plan = parsePipelinePlan(
      bloque({ pasos: [{ agentId: 'claude', rol: 'implementar', modelo: 'gpt-9', esfuerzo: 'ultra' }, { tipo: 'verificacion' }, { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna', permisos: 'planificar' }] }),
      { ...catalog, verificacion: false },
    );
    expect(plan.pasos).toEqual([
      { tipo: 'agente', agentId: 'claude', rol: 'implementar', modelo: 'haiku', esfuerzo: null, permisos: null },
      { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna', esfuerzo: null, permisos: null },
    ]);
    expect(plan.avisos).toHaveLength(4);
    expect(plan.avisos.join(' ')).toMatch(/no tiene el modelo «gpt-9»; se usa haiku/);
  });

  it('un agente o una plantilla que no existen invalidan la propuesta; también una respuesta sin pipeline', () => {
    expect(() => parsePipelinePlan(bloque({ pasos: [{ agentId: 'gemini', rol: 'implementar', modelo: 'x' }] }), catalog)).toThrow(/agente que no existe \(«gemini»\)/);
    expect(() => parsePipelinePlan(bloque({ pasos: [{ agentId: 'claude', rol: 'inventada', modelo: 'opus' }] }), catalog)).toThrow(/plantilla que no existe/);
    expect(() => parsePipelinePlan('No puedo ayudarte con eso.', catalog)).toThrow(/no respondió con un pipeline/);
    expect(() => parsePipelinePlan(bloque({ pasos: [{ tipo: 'verificacion' }] }), catalog)).toThrow(/primer paso/);
  });

  it('acota la propuesta: como mucho 10 pasos y un motivo corto', () => {
    const paso = { agentId: 'claude', rol: 'implementar', modelo: 'opus' };
    const plan = parsePipelinePlan(bloque({ motivo: 'x'.repeat(5_000), pasos: Array.from({ length: 30 }, () => paso) }), catalog);
    expect(plan.pasos).toHaveLength(10);
    expect(plan.motivo).toHaveLength(600);
  });
});
