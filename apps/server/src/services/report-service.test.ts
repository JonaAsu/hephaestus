import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../http/app';
import { createHarness, type Harness } from '../test/harness';
import { ValidationError } from './errors';
import { csvCell, toCsv, type ExportedRun } from './report-service';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

async function project(domain: string, nombre: string) {
  const d = (await h.uow.repos.domains.findByNombre(domain)) ?? (await h.uow.repos.domains.create({ nombre: domain, color: '#123456' }));
  const p = await h.uow.repos.projects.create({ domainId: d.id, nombre });
  return p.id;
}

async function run(projectId: string, agentId: string, data: { costoUsd?: number; tokensIn?: number; titulo?: string; resumen?: string; ms?: number }) {
  const task = await h.uow.repos.tasks.create({ projectId, titulo: data.titulo ?? 'tarea', descripcion: '' });
  const r = await h.uow.repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
  h.db.clock.advance(data.ms ?? 1_000);
  return h.uow.repos.runs.finish(r.id, 'ok', { ...(data.costoUsd === undefined ? {} : { costoUsd: data.costoUsd }), ...(data.tokensIn === undefined ? {} : { tokensIn: data.tokensIn }), ...(data.resumen === undefined ? {} : { resumen: data.resumen }) });
}

describe('ReportService.costs', () => {
  it('agrupa por dominio → proyecto → agente, con totales en cada nivel y lo más caro primero', async () => {
    const barato = await project('Trabajo', 'barato');
    const caro = await project('Trabajo', 'caro');
    const otro = await project('Personal', 'solo');
    await run(barato, 'claude', { costoUsd: 0.1 });
    await run(caro, 'claude', { costoUsd: 2 });
    await run(caro, 'codex', { tokensIn: 500 });
    await run(otro, 'claude', { costoUsd: 0.5 });

    const report = await h.runtime.reportService.costs({});
    expect(report.total).toMatchObject({ runs: 4, costoUsd: 2.6, runsConCosto: 3, tokensIn: 500 });
    expect(report.dominios.map((d) => [d.nombre, d.total.costoUsd])).toEqual([['Trabajo', 2.1], ['Personal', 0.5]]);
    const trabajo = report.dominios[0]!;
    expect(trabajo.proyectos.map((p) => p.nombre)).toEqual(['caro', 'barato']);
    expect(trabajo.proyectos[0]!.agentes.map((a) => [a.agentId, a.costoUsd, a.runsConCosto])).toEqual([['claude', 2, 1], ['codex', 0, 0]]);
    expect(report.agentes.map((a) => [a.agentId, a.runs])).toEqual([['claude', 3], ['codex', 1]]);
  });

  it('los totales de cada nivel cuadran con la suma de sus hijos', async () => {
    const a = await project('D', 'a');
    const b = await project('D', 'b');
    for (const [p, agent, cost] of [[a, 'x', 1], [a, 'y', 2], [b, 'x', 4]] as const) await run(p, agent, { costoUsd: cost, tokensIn: 10 });
    const report = await h.runtime.reportService.costs({});
    const dom = report.dominios[0]!;
    expect(dom.total.costoUsd).toBe(dom.proyectos.reduce((s, p) => s + p.total.costoUsd, 0));
    expect(report.total.tokensIn).toBe(report.agentes.reduce((s, x) => s + x.tokensIn, 0));
    expect(report.total).toEqual(dom.total);
  });

  it('el rango acota los runs y se devuelve tal cual', async () => {
    const p = await project('D', 'p');
    await run(p, 'claude', { costoUsd: 1 });
    h.db.clock.advance(60_000);
    const late = await run(p, 'claude', { costoUsd: 5 });
    const report = await h.runtime.reportService.costs({ desde: late.startedAt });
    expect(report.total.costoUsd).toBe(5);
    expect(report.rango).toEqual({ desde: late.startedAt, hasta: null });
  });

  it('sin runs el informe está vacío (no falla)', async () => {
    const report = await h.runtime.reportService.costs({});
    expect(report.dominios).toEqual([]);
    expect(report.total.runs).toBe(0);
  });

  it('un rango invertido es un error de validación', async () => {
    await expect(h.runtime.reportService.costs({ desde: 10, hasta: 5 })).rejects.toThrow(ValidationError);
    await expect(h.runtime.reportService.costs({ desde: 5, hasta: 5 })).rejects.toThrow(ValidationError);
  });
});

describe('exportación de runs', () => {
  it('trae los nombres de dominio, proyecto y tarea, y la duración', async () => {
    const p = await project('Trabajo', 'api');
    await run(p, 'claude', { costoUsd: 0.5, titulo: 'Arreglar login', ms: 12_345, resumen: 'hecho' });
    const [row] = await h.runtime.reportService.exportRuns({});
    expect(row).toMatchObject({ dominio: 'Trabajo', proyecto: 'api', tarea: 'Arreglar login', agente: 'claude', estado: 'ok', costoUsd: 0.5, duracionSeg: 12.3, resumen: 'hecho' });
    expect(row!.inicio).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
  it('una tarea archivada conserva sus nombres en la exportación (antes salían vacíos)', async () => {
    const p = await project('Trabajo', 'api');
    const r = await run(p, 'claude', { titulo: 'Tarea vieja' });
    await h.uow.repos.tasks.setArchived(r.taskId, true);
    const [row] = await h.runtime.reportService.exportRuns({});
    expect(row).toMatchObject({ dominio: 'Trabajo', proyecto: 'api', tarea: 'Tarea vieja' });
  });
});

describe('CSV', () => {
  const row = (over: Partial<ExportedRun> = {}): ExportedRun => ({ id: 'r1', inicio: 'i', fin: null, dominio: 'D', proyecto: 'P', tarea: 'T', rol: null, agente: 'claude', modelo: 'm', esfuerzo: null, estado: 'ok', duracionSeg: 1, costoUsd: 0.5, facturacion: null, tokensIn: null, tokensCache: null, tokensOut: null, denegaciones: 0, sesion: null, cwd: '/x', resumen: null, error: null, ...over });

  it('escapa comas, comillas y saltos de línea', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('di "hola"')).toBe('"di ""hola"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(0)).toBe('0');
  });

  it.each(['=HYPERLINK("http://x","y")', '+cmd|calc', '-2+3', '@SUM(A1)', '\t=1', '\r=1'])('neutraliza la fórmula %j (inyección de fórmulas)', (value) => {
    const cell = csvCell(value);
    expect(cell.replace(/^"/, '')).toMatch(/^'/);
  });

  it('un número negativo (no es texto) no se altera', () => {
    expect(csvCell(-5)).toBe('-5');
  });

  it('acota los textos largos', () => {
    expect(csvCell('x'.repeat(5_000)).length).toBeLessThan(2_100);
  });

  it('arma el archivo con BOM, encabezado y CRLF', () => {
    const csv = toCsv([row({ tarea: '=1+1' }), row({ id: 'r2' })]);
    expect(csv.startsWith('﻿id,inicio,fin,')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(4); // encabezado + 2 filas + línea final vacía
    expect(csv).toContain("'=1+1");
  });
});

describe('rutas de informes', () => {
  const HOST = { host: '127.0.0.1:8040' };

  it('GET /reports/costs y /export/runs (csv y json) con sus cabeceras de descarga', async () => {
    const p = await project('Trabajo', 'api');
    await run(p, 'claude', { costoUsd: 0.5, titulo: '=cmd()' });
    const app = await buildApp(h.appDeps(8040));
    const get = (url: string) => app.inject({ method: 'GET', url, headers: HOST });

    expect((await get('/api/v1/reports/costs')).json().total.costoUsd).toBe(0.5);

    const csv = await get('/api/v1/export/runs');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/^attachment; filename="runs-\d{4}-\d\d-\d\d\.csv"$/);
    expect(csv.headers['x-content-type-options']).toBe('nosniff');
    expect(csv.body).toContain("'=cmd()");

    const json = await get('/api/v1/export/runs?formato=json');
    expect(json.headers['content-disposition']).toContain('.json');
    expect(json.json()).toMatchObject({ cantidad: 1, runs: [{ proyecto: 'api', tarea: '=cmd()' }] }); // el JSON conserva el texto tal cual

    expect((await get('/api/v1/reports/costs?desde=10&hasta=5')).statusCode).toBe(400);
    expect((await get('/api/v1/export/runs?formato=xml')).statusCode).toBe(400);
    expect((await get('/api/v1/reports/costs?desde=abc')).statusCode).toBe(400);
    await app.close();
  });
});
