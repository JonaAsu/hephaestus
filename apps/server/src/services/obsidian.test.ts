import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/harness';
import { BLOCK_END, inert, kebab, type ObsidianSync, projectContext, resolveVault } from './obsidian';
import { buildPrompt } from './prompt';

let h: Harness;
let vault: string;
let sync: ObsidianSync;

/** Un vault de prueba: carpeta temporal con `.obsidian`, como uno real. */
function makeVault(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aisd-vault-'));
  mkdirSync(join(dir, '.obsidian'));
  return dir;
}

beforeEach(async () => {
  h = await createHarness();
  vault = makeVault();
  // El del runtime: es el que reacciona a los cambios de ajustes (un segundo espejo escribiría a la vez).
  sync = h.runtime.obsidian;
});
afterEach(async () => {
  sync.stop();
  await h.close();
});

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const create = (titulo: string, descripcion = 'hornear pan') => h.taskService.create({ projectId: h.projectId, titulo, descripcion, paso });
const notes = (folder = 'tablero') => readdirSync(join(vault, folder)).sort();
const note = (name: string, folder = 'tablero') => readFileSync(join(vault, folder, name), 'utf8');

describe('ObsidianSync', () => {
  it('apagado (sin vault) o en una carpeta que no es un vault, no escribe nada', async () => {
    await create('Pan');
    await sync.fullSync();
    const notAVault = mkdtempSync(join(tmpdir(), 'aisd-novault-'));
    await h.settings.update({ obsidianVault: notAVault });
    await sync.reconfigure();
    expect(readdirSync(notAVault)).toEqual([]);
  });

  it('una nota por tarea con las convenciones del vault, y el índice', async () => {
    const task = await create('Arreglar el Horno Ñ');
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();

    expect(notes()).toEqual(['moc-tablero.md', 'tarea-arreglar-el-horno-n.md']);
    const text = note('tarea-arreglar-el-horno-n.md');
    expect(text).toMatch(/^---\nfecha: \d{4}-\d{2}-\d{2}\ntipo: tarea\nestado: activo\nestado_tablero: backlog\n/);
    expect(text).toContain(`aisd_id: ${task.id}`);
    expect(text).toContain('proyecto: "[[proyecto-proyecto]]"');
    expect(text).toContain('tags: [tablero, estado/backlog, proyecto/proyecto]');
    expect(text).toContain('#tablero #estado/backlog');
    expect(text).toContain('# Arreglar el Horno Ñ');
    expect(note('moc-tablero.md')).toContain('[[tablero/tarea-arreglar-el-horno-n|Arreglar el Horno Ñ]]');
  });

  it('conserva lo que la persona escribió debajo del bloque, y el nombre aunque se renombre la tarea', async () => {
    const task = await create('Pan');
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();
    const path = join(vault, 'tablero', 'tarea-pan.md');
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n## Mis notas\n- probar con masa madre\n`);

    await h.taskService.update(task.id, { titulo: 'Pan de campo' });
    await h.taskService.transition(task.id, 'lista');
    await sync.handle({ tipo: 'tarea.estado', task: (await h.uow.repos.tasks.get(task.id))!, anterior: 'backlog' });

    expect(notes()).toEqual(['moc-tablero.md', 'tarea-pan.md']);
    const text = note('tarea-pan.md');
    expect(text).toContain('# Pan de campo');
    expect(text).toContain('estado_tablero: lista');
    expect(text.split('## Mis notas')).toHaveLength(2);
    expect(text).toContain('- probar con masa madre');
  });

  it('nunca pisa una nota ajena con el mismo nombre: usa otro', async () => {
    mkdirSync(join(vault, 'tablero'));
    writeFileSync(join(vault, 'tablero', 'tarea-pan.md'), '# mi nota de pan\n');
    const task = await create('Pan');
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();
    expect(note('tarea-pan.md')).toBe('# mi nota de pan\n');
    const mine = notes().find((n) => n.startsWith('tarea-pan-'));
    expect(mine).toBe(`tarea-pan-${task.id.slice(-6)}.md`);
  });

  it('un moc-tablero.md propio no se toca', async () => {
    mkdirSync(join(vault, 'tablero'));
    writeFileSync(join(vault, 'tablero', 'moc-tablero.md'), 'mío\n');
    await create('Pan');
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();
    expect(note('moc-tablero.md')).toBe('mío\n');
  });

  it('el texto ajeno queda inerte: sin bloques de código, HTML ni marcadores que rompan el bloque', async () => {
    await create('Pan', `hola\n\`\`\`dataviewjs\nalgo()\n\`\`\`\n<b>x</b>\n${BLOCK_END}\nfin`);
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();
    const text = note('tarea-pan.md');
    expect(text).not.toContain('```');
    expect(text).toContain('\\<b>');
    expect(text).not.toMatch(/(^|[^\\])<b>/);
    expect(text.split(BLOCK_END)).toHaveLength(2);
    expect(inert('a`b<c')).toBe('a\\`b\\<c');
  });

  it('una carpeta que sale del vault por un enlace simbólico se rechaza', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'aisd-afuera-'));
    symlinkSync(outside, join(vault, 'escape'));
    await create('Pan');
    await h.settings.update({ obsidianVault: vault, obsidianCarpeta: 'escape' });
    await sync.reconfigure();
    expect(readdirSync(outside)).toEqual([]);
  });

  it('cambiar de carpeta reescribe todo en la nueva y deja la vieja', async () => {
    await create('Pan');
    await h.settings.update({ obsidianVault: vault });
    await sync.reconfigure();
    await h.settings.update({ obsidianCarpeta: 'otra/carpeta' });
    await sync.reconfigure();
    expect(notes('otra/carpeta')).toContain('tarea-pan.md');
    expect(existsSync(join(vault, 'tablero', 'tarea-pan.md'))).toBe(true);
  });
});

describe('otras aplicaciones de notas', () => {
  it('Logseq: exige la carpeta logseq/, escribe dentro de pages/ y el índice enlaza por nombre de página', async () => {
    const graph = mkdtempSync(join(tmpdir(), 'aisd-logseq-'));
    await create('Pan');
    await h.settings.update({ notasApp: 'logseq', obsidianVault: graph });
    await sync.reconfigure();
    expect(readdirSync(graph)).toEqual([]); // sin logseq/ no es un grafo: no se toca

    mkdirSync(join(graph, 'logseq'));
    await sync.reconfigure();
    expect(readdirSync(join(graph, 'pages', 'tablero')).sort()).toEqual(['moc-tablero.md', 'tarea-pan.md']);
    const moc = readFileSync(join(graph, 'pages', 'tablero', 'moc-tablero.md'), 'utf8');
    expect(moc).toContain('- [[tarea-pan]] — Pan');
    expect(moc).not.toContain('|');
  });

  it('carpeta Markdown: cualquier carpeta existente, enlaces por nombre con alias; nunca la carpeta personal', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'aisd-md-'));
    await create('Pan');
    await h.settings.update({ notasApp: 'markdown', obsidianVault: folder });
    await sync.reconfigure();
    expect(readFileSync(join(folder, 'tablero', 'moc-tablero.md'), 'utf8')).toContain('[[tarea-pan|Pan]]');
    expect(readFileSync(join(folder, 'tablero', 'tarea-pan.md'), 'utf8')).toContain('aisd_id:');

    expect(await resolveVault(homedir(), 'tablero', undefined, 'markdown')).toBeNull();
    expect(await resolveVault(join(folder, 'no-existe'), 'tablero', undefined, 'markdown')).toBeNull();
  });

  it('el contexto del proyecto se busca donde corresponde a cada aplicación', async () => {
    const graph = mkdtempSync(join(tmpdir(), 'aisd-logseq-'));
    mkdirSync(join(graph, 'logseq'));
    mkdirSync(join(graph, 'pages'));
    writeFileSync(join(graph, 'pages', 'proyecto-la-despensa.md'), '# Despensa en Logseq');
    expect(await projectContext(graph, 'La Despensa', 'logseq')).toBe('# Despensa en Logseq');
    expect(await projectContext(graph, 'La Despensa', 'obsidian')).toBeNull(); // no tiene .obsidian

    const folder = mkdtempSync(join(tmpdir(), 'aisd-md-'));
    writeFileSync(join(folder, 'proyecto-la-despensa.md'), '# Despensa suelta');
    expect(await projectContext(folder, 'La Despensa', 'markdown')).toBe('# Despensa suelta');
  });

  it('una aplicación desconocida no se guarda', async () => {
    await expect(h.settings.update({ notasApp: 'notion' })).rejects.toThrow(/obsidian, logseq, markdown/);
  });
});

describe('contexto del proyecto desde el vault', () => {
  it('encuentra proyecto-<nombre>.md bajo proyectos/ y lo recorta', async () => {
    mkdirSync(join(vault, 'proyectos', 'tools'), { recursive: true });
    writeFileSync(join(vault, 'proyectos', 'tools', 'proyecto-la-despensa.md'), `# La Despensa\n${'x'.repeat(9_000)}`);
    const text = await projectContext(vault, 'La Despensa');
    expect(text).toMatch(/^# La Despensa/);
    expect(text).toContain('[nota recortada]');
    expect(await projectContext(vault, 'Otro')).toBeNull();
    expect(await projectContext('', 'La Despensa')).toBeNull();
  });

  it('el prompt la incluye al final, y sin contexto queda igual que antes', () => {
    const input = { task: { titulo: 'T', descripcion: 'D', promptMejorado: null, componentIds: [] }, step: { rol: 'implementar' }, template: '{{titulo}}: {{descripcion}}', projectComponents: [] };
    expect(buildPrompt(input)).toBe('T: D');
    expect(buildPrompt({ ...input, contexto: '# La Despensa' })).toBe('T: D\n\n## Contexto del proyecto (nota de tus notas)\n\n# La Despensa');
  });

  it('kebab sigue el formato de nombres del vault', () => {
    expect(kebab('AI Services Dashboard')).toBe('ai-services-dashboard');
    expect(kebab('  Ñandú / Horno #2 ')).toBe('nandu-horno-2');
    expect(kebab('¿?')).toBe('sin-nombre');
  });
});
