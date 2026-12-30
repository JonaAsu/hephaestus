import { describe, expect, it, vi } from 'vitest';
import { BATCH_SIZE, cleanDescription, describeFiles, INSTRUCTIONS, MAX_DESCRIPTION_CHARS, MAX_PER_PASS, parseDescriptions } from './project-map-describe';

const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `src/m${i}.ts`, hash: `h${i}` }));
/** Un motor que responde una descripción por cada archivo que aparece en el material. */
const echoEngine = () => ({
  complete: vi.fn(async (_instructions: string, text: string) =>
    [...text.matchAll(/^=== (.+) ===$/gm)].map((m) => `${m[1]} :: Hace lo de ${m[1]}`).join('\n'),
  ),
});

describe('parseDescriptions', () => {
  const expected = new Set(['src/a.ts', 'src/b.ts']);

  it('acepta «ruta :: descripción» con viñetas o comillas de código, y descarta lo demás', () => {
    const out = parseDescriptions('Claro, acá va:\n- `src/a.ts` :: Calcula el total\nsrc/b.ts :: Valida el pedido\nsrc/otro.ts :: no pedido\nlinea sin formato', expected);
    expect([...out]).toEqual([
      ['src/a.ts', 'Calcula el total'],
      ['src/b.ts', 'Valida el pedido'],
    ]);
  });

  it('la primera descripción de una ruta gana, y una vacía no cuenta', () => {
    const out = parseDescriptions('src/a.ts :: Primera\nsrc/a.ts :: Segunda\nsrc/b.ts :: `` ', expected);
    expect(out.get('src/a.ts')).toBe('Primera');
    expect(out.has('src/b.ts')).toBe(false);
  });
});

describe('cleanDescription', () => {
  it('saca formato y encabezados, junta espacios y acota el largo', () => {
    expect(cleanDescription('  ## **Calcula**   `el`\ttotal | del > carrito  ')).toBe('Calcula el total del carrito');
    const long = cleanDescription('a'.repeat(500));
    expect(long.length).toBe(MAX_DESCRIPTION_CHARS);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('describeFiles', () => {
  const excerpt = async (path: string) => `export const x = '${path}';`;

  it('pide de a lotes, con la instrucción de tratar el contenido como datos, y junta todas las respuestas', async () => {
    const engine = echoEngine();
    const result = await describeFiles({ files: files(BATCH_SIZE + 1), excerpt, engine });

    expect(engine.complete).toHaveBeenCalledTimes(2);
    expect(engine.complete.mock.calls[0]![0]).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS).toContain('DATOS');
    expect(result.descripciones.size).toBe(BATCH_SIZE + 1);
    expect(result.descripciones.get('src/m0.ts')).toBe('Hace lo de src/m0.ts');
    expect(result.aviso).toBeUndefined();
  });

  it('tiene un techo por pasada', async () => {
    const engine = echoEngine();
    const result = await describeFiles({ files: files(MAX_PER_PASS + 30), excerpt, engine });
    expect(result.descripciones.size).toBe(MAX_PER_PASS);
  });

  it('tacha los secretos conocidos antes de mandar el fragmento', async () => {
    const engine = echoEngine();
    await describeFiles({ files: files(1), excerpt: async () => "const k = 'sk-secreta-123';", engine, secrets: () => ['sk-secreta-123'] });
    expect(engine.complete.mock.calls[0]![1]).not.toContain('sk-secreta-123');
  });

  it('si un lote falla corta ahí, conserva lo anterior y explica por qué', async () => {
    const engine = { complete: vi.fn() };
    engine.complete.mockImplementationOnce(async (_i: string, text: string) => [...text.matchAll(/^=== (.+) ===$/gm)].map((m) => `${m[1]} :: ok`).join('\n'));
    engine.complete.mockRejectedValueOnce(new Error('El motor no respondió.'));
    const result = await describeFiles({ files: files(BATCH_SIZE * 3), excerpt, engine });

    expect(engine.complete).toHaveBeenCalledTimes(2); // no insiste con el tercero
    expect(result.descripciones.size).toBe(BATCH_SIZE);
    expect(result.aviso).toBe('No se pudieron describir todos los archivos: El motor no respondió.');
  });

  it('los archivos sin contenido legible no se mandan, y sin nada que mandar no se llama al motor', async () => {
    const engine = echoEngine();
    const result = await describeFiles({ files: files(2), excerpt: async () => '   ', engine });
    expect(engine.complete).not.toHaveBeenCalled();
    expect(result.descripciones.size).toBe(0);
  });

  it('el fragmento de cada archivo tiene tope', async () => {
    const engine = echoEngine();
    await describeFiles({ files: files(1), excerpt: async () => 'x'.repeat(50_000), engine });
    expect((engine.complete.mock.calls[0]![1] as string).length).toBeLessThan(2_000);
  });
});
