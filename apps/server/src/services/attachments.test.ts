import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/harness';
import { ATTACHMENT_LIMITS, cleanAttachmentName } from './attachments';
import { ADJUNTOS_HEADING } from './prompt';

let h: Harness;
afterEach(() => h?.close());

const b64 = (text: string): string => Buffer.from(text).toString('base64');

async function setup(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aisd-adjuntos-'));
  h = await createHarness({ attachmentsDir: root });
  return root;
}

const newTask = () => h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: 'hacé el pan', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' } });

describe('cleanAttachmentName', () => {
  it('se queda con el nombre del archivo, sin carpetas ni puntos al inicio', () => {
    expect(cleanAttachmentName('../../etc/passwd')).toBe('passwd');
    expect(cleanAttachmentName('C:\\fotos\\captura de pantalla (1).png')).toBe('captura de pantalla (1).png');
    expect(cleanAttachmentName('.env')).toBe('env');
    expect(cleanAttachmentName('señal<>|.txt')).toBe('señal_.txt');
    expect(() => cleanAttachmentName('..')).toThrow(/no es válido/);
    expect(() => cleanAttachmentName('a'.repeat(200))).toThrow(/no es válido/);
  });
});

describe('adjuntos de una tarea', () => {
  it('se guardan, se listan, se descargan y se quitan; el mismo nombre reemplaza', async () => {
    const root = await setup();
    const task = await newTask();
    expect(await h.runtime.attachments.list(task.id)).toEqual([]);

    await h.runtime.attachments.add(task.id, { nombre: 'notas/receta.txt', contenido: b64('harina') });
    const list = await h.runtime.attachments.add(task.id, { nombre: 'receta.txt', contenido: b64('harina y agua') });
    expect(list).toMatchObject([{ nombre: 'receta.txt', bytes: 13, ruta: join(root, task.id, 'receta.txt') }]);
    expect((await h.runtime.attachments.read(task.id, 'receta.txt')).data.toString()).toBe('harina y agua');
    await expect(h.runtime.attachments.read(task.id, 'otro.txt')).rejects.toThrow(/adjunto/);

    expect(await h.runtime.attachments.remove(task.id, 'receta.txt')).toEqual([]);
    await expect(h.runtime.attachments.remove(task.id, 'receta.txt')).rejects.toThrow(/adjunto/);
  });

  it('rechaza vacíos, mal codificados, demasiado grandes, de más y de tareas que no existen', async () => {
    await setup();
    const task = await newTask();
    await expect(h.runtime.attachments.add(task.id, { nombre: 'a.txt', contenido: '' })).rejects.toThrow(/vacío/);
    await expect(h.runtime.attachments.add(task.id, { nombre: 'a.txt', contenido: 'no es base64 !!' })).rejects.toThrow(/codificado/);
    await expect(h.runtime.attachments.add(task.id, { nombre: 'a.bin', contenido: Buffer.alloc(ATTACHMENT_LIMITS.bytes + 1).toString('base64') })).rejects.toThrow(/supera/);
    await expect(h.runtime.attachments.add('no-existe', { nombre: 'a.txt', contenido: b64('x') })).rejects.toThrow(/tarea/);
    for (let i = 0; i < ATTACHMENT_LIMITS.porTarea; i++) await h.runtime.attachments.add(task.id, { nombre: `f${i}.txt`, contenido: b64('x') });
    await expect(h.runtime.attachments.add(task.id, { nombre: 'uno-mas.txt', contenido: b64('x') })).rejects.toThrow(/ya tiene 10 adjuntos/);
    // Reemplazar uno existente sí se puede.
    await h.runtime.attachments.add(task.id, { nombre: 'f0.txt', contenido: b64('nuevo') });
  });

  it('el agente recibe las rutas en el prompt de cada paso; sin adjuntos no hay bloque', async () => {
    const root = await setup();
    const con = await newTask();
    await h.runtime.attachments.add(con.id, { nombre: 'captura.png', contenido: b64('png') });
    const sin = await newTask();
    for (const task of [con, sin]) {
      await h.taskService.transition(task.id, 'lista');
      await h.taskService.transition(task.id, 'encolada');
      h.db.clock.advance(10);
      await h.worker.tick();
      await h.runtime.executor.drain();
    }
    expect(h.adapter.requests[0]!.prompt).toContain(`${ADJUNTOS_HEADING}\n\n`);
    expect(h.adapter.requests[0]!.prompt).toContain(`- ${join(root, con.id, 'captura.png')}`);
    expect(h.adapter.requests[0]!.prompt).toContain('hacé el pan');
    expect(h.adapter.requests[1]!.prompt).not.toContain(ADJUNTOS_HEADING);
  });

  it('prune borra los adjuntos de tareas que ya no existen', async () => {
    const root = await setup();
    const task = await newTask();
    await h.runtime.attachments.add(task.id, { nombre: 'a.txt', contenido: b64('x') });
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(join(root, 'tarea-borrada'));
    writeFileSync(join(root, 'tarea-borrada', 'viejo.txt'), 'x');
    expect(await h.runtime.attachments.prune()).toBe(1);
    expect(existsSync(join(root, 'tarea-borrada'))).toBe(false);
    expect(existsSync(join(root, task.id, 'a.txt'))).toBe(true);
  });
});
