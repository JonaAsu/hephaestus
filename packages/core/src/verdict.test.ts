import { describe, expect, it } from 'vitest';
import { readVerdict, reviewFeedback, VERDICT_INSTRUCTION } from './verdict';

describe('veredicto de un paso de revisión', () => {
  it('lee «aprobado» y «cambios» con su detalle', () => {
    expect(readVerdict('Todo bien.\n\n```veredicto\naprobado\n```')).toEqual({ veredicto: 'aprobado', cambios: '' });
    expect(readVerdict('Encontré un problema.\n\n```veredicto\ncambios\n- horno.ts: no valida la temperatura.\n- falta el test.\n```\n')).toEqual({
      veredicto: 'cambios',
      cambios: '- horno.ts: no valida la temperatura.\n- falta el test.',
    });
  });

  it('tolera mayúsculas y adornos en la palabra, y toma el último bloque', () => {
    expect(readVerdict('```veredicto\n**Cambios**:\n- algo\n```').veredicto).toBe('cambios');
    expect(readVerdict('El formato es:\n```veredicto\ncambios\n- ejemplo\n```\nPero en este caso:\n```veredicto\nAprobado.\n```').veredicto).toBe('aprobado');
  });

  it('sin bloque, o con otra cosa en la primera línea, no hay veredicto', () => {
    expect(readVerdict('Me parece que está bien, aprobado.')).toEqual({ veredicto: null, cambios: '' });
    expect(readVerdict('```veredicto\nquizás\n```').veredicto).toBeNull();
    expect(readVerdict('').veredicto).toBeNull();
  });

  it('«cambios» sin detalle usa el resto de la respuesta; el detalle se acota', () => {
    expect(readVerdict('Falta validar la temperatura en horno.ts.\n\n```veredicto\ncambios\n```')).toEqual({ veredicto: 'cambios', cambios: 'Falta validar la temperatura en horno.ts.' });
    expect(readVerdict(`\`\`\`veredicto\ncambios\n${'x'.repeat(20_000)}\n\`\`\``).cambios).toHaveLength(8_000);
  });

  it('la corrección nombra al revisor; la instrucción muestra el formato', () => {
    expect(reviewFeedback({ orden: 2, agentId: 'codex', cambios: '- horno.ts: falta validar.' })).toBe('El revisor (paso 2, codex) revisó lo que hiciste y pidió estos cambios antes de seguir:\n\n- horno.ts: falta validar.');
    expect(reviewFeedback({ orden: 2, agentId: 'codex', cambios: ' ' })).toContain('no detalló');
    expect(readVerdict(VERDICT_INSTRUCTION).veredicto).toBe('cambios'); // el ejemplo de la instrucción es un bloque válido
  });
});
