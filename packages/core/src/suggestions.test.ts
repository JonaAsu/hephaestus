import { describe, expect, it } from 'vitest';
import { splitSuggestions, SUGGESTIONS_INSTRUCTION } from './suggestions';

const bloque = (json: string) => `\`\`\`sugerencias\n${json}\n\`\`\``;

describe('splitSuggestions', () => {
  it('separa el bloque del texto', () => {
    expect(splitSuggestions(`Listo: cambié la junta.\n\n${bloque('[{"titulo":"Medir el gas","descripcion":"Falta medirlo."}]')}`)).toEqual({
      texto: 'Listo: cambié la junta.',
      sugerencias: [{ titulo: 'Medir el gas', descripcion: 'Falta medirlo.' }],
    });
  });

  it('sin bloque, o con uno que no se entiende, el texto queda tal cual', () => {
    expect(splitSuggestions('Listo.')).toEqual({ texto: 'Listo.', sugerencias: [] });
    for (const raro of [bloque('no es json'), bloque('{"titulo":"x"}'), '```sugerencias\n[{"titulo":"sin cerrar"}]']) {
      const texto = `Listo.\n\n${raro}`;
      expect(splitSuggestions(texto)).toEqual({ texto, sugerencias: [] });
    }
  });

  it('otro bloque de código no se toca; si hay dos de sugerencias vale el último', () => {
    const codigo = '```ts\nconst a = 1;\n```';
    const { texto, sugerencias } = splitSuggestions(`${bloque('[{"titulo":"citado"}]')}\n\n${codigo}\n\n${bloque('[{"titulo":"real"}]')}`);
    expect(sugerencias.map((s) => s.titulo)).toEqual(['real']);
    expect(texto).toContain(codigo);
  });

  it('acota lo que escribió el modelo: descarta lo inválido, recorta y limita la cantidad', () => {
    const items = [{ titulo: '  ok  ' }, { titulo: '' }, { nada: 1 }, 'texto', { titulo: 'x'.repeat(500), descripcion: 'y'.repeat(5_000) }];
    const { sugerencias } = splitSuggestions(bloque(JSON.stringify(items)));
    expect(sugerencias[0]).toEqual({ titulo: 'ok', descripcion: '' });
    expect(sugerencias).toHaveLength(2);
    expect(sugerencias[1]!.titulo).toHaveLength(200);
    expect(sugerencias[1]!.descripcion).toHaveLength(2_000);
    const muchas = Array.from({ length: 30 }, (_, i) => ({ titulo: `t${i}` }));
    expect(splitSuggestions(bloque(JSON.stringify(muchas))).sugerencias).toHaveLength(10);
  });

  it('el formato que se le pide al agente es el que se entiende', () => {
    const ejemplo = SUGGESTIONS_INSTRUCTION.slice(SUGGESTIONS_INSTRUCTION.indexOf('```sugerencias'), SUGGESTIONS_INSTRUCTION.lastIndexOf('```') + 3);
    expect(splitSuggestions(ejemplo).sugerencias).toHaveLength(1);
  });
});
