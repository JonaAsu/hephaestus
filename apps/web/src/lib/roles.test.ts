import { describe, expect, it } from 'vitest';
import { roleNote, roleOptions } from './roles';

const roles = [
  { rol: 'implementar', titulo: 'Implementar', plantilla: '{{titulo}}\n{{descripcion}}' },
  { rol: 'revisar', titulo: '', plantilla: '{{handoff}}' },
  { rol: 'horno', titulo: 'Revisar el horno', plantilla: 'Revisá el horno.' },
];

describe('roles', () => {
  it('«Sin plantilla» va primero; cada plantilla por su título, con su nombre y qué hace con el pedido', () => {
    expect(roleOptions(roles)).toEqual([
      { id: 'directo', label: 'Sin plantilla', hint: 'prompt tal cual' },
      { id: 'implementar', label: 'Implementar', hint: 'implementar' },
      { id: 'revisar', label: 'revisar', hint: 'para pasos siguientes' },
      { id: 'horno', label: 'Revisar el horno', hint: 'horno · texto fijo' },
    ]);
  });

  it('roleNote explica qué pasa con la descripción', () => {
    expect(roleNote('directo', roles)).toMatch(/tal cual/);
    expect(roleNote('revisar', roles)).toMatch(/Para pasos siguientes/);
    expect(roleNote('solo-titulo', [{ rol: 'solo-titulo', plantilla: 'Tarea: {{titulo}}' }])).toMatch(/se agrega al final de la plantilla/);
    expect(roleNote('horno', roles)).toMatch(/Prompt fijo/);
    expect(roleNote('implementar', roles)).toBeNull();
    expect(roleNote('desconocido', roles)).toBeNull();
  });
});
