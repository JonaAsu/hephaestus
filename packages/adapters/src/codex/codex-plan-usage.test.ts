import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCodexRateLimits, readCodexPlanUsage } from './codex-plan-usage';

/** Una línea `token_count` como las que Codex escribe en su rollout. */
const tokenCount = (timestamp: string, primary: object | null, secondary: object | null, plan = 'plus') =>
  JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 10 } }, rate_limits: { limit_id: 'codex', primary, secondary, plan_type: plan } },
  });

describe('parseCodexRateLimits', () => {
  it('toma la ÚLTIMA línea con límites: ventana de 5 h y semanal, con su reinicio en ms', () => {
    const text = [
      '{"cortada": tr', // la primera línea del tramo leído suele venir partida
      tokenCount('2027-01-15T10:00:00Z', { used_percent: 1, window_minutes: 300, resets_at: 1_800_000_000 }, null),
      '{"type":"event_msg","payload":{"type":"agent_message","message":"listo"}}',
      tokenCount('2027-01-15T11:00:00Z', { used_percent: 2, window_minutes: 300, resets_at: 1_800_000_100 }, { used_percent: 8, window_minutes: 10080, resets_at: 1_800_500_000 }),
      '',
    ].join('\n');
    expect(parseCodexRateLimits(text)).toEqual({
      plan: 'plus',
      origen: 'ultima-sesion',
      medidoAt: Date.parse('2027-01-15T11:00:00Z'),
      limites: [
        { clave: 'sesion', detalle: null, porcentaje: 2, reiniciaAt: 1_800_000_100_000 },
        { clave: 'semana', detalle: null, porcentaje: 8, reiniciaAt: 1_800_500_000_000 },
      ],
    });
  });

  it('formato anterior (`resets_in_seconds`, relativo a la medición) y ventanas desconocidas', () => {
    const text = tokenCount('2027-01-15T11:00:00Z', { used_percent: 50, window_minutes: 1440, resets_in_seconds: 60 }, null);
    expect(parseCodexRateLimits(text)?.limites).toEqual([{ clave: 'otro', detalle: '1440 min', porcentaje: 50, reiniciaAt: Date.parse('2027-01-15T11:01:00Z') }]);
  });

  it('sin límites informados (o en null, como en una sesión con clave de API): null', () => {
    expect(parseCodexRateLimits(tokenCount('2027-01-15T11:00:00Z', null, null))).toBeNull();
    expect(parseCodexRateLimits('{"type":"session_meta"}\n')).toBeNull();
  });
});

describe('readCodexPlanUsage', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'aisd-codex-uso-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const rollout = (day: string, name: string, lines: string[], mtimeSec: number) => {
    const dir = join(home, 'sessions', '2027', '01', day);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `rollout-${name}.jsonl`);
    writeFileSync(path, `${lines.join('\n')}\n`);
    utimesSync(path, mtimeSec, mtimeSec);
  };

  it('lee la sesión más reciente que tenga límites; si la última no los tiene, sigue con la anterior', async () => {
    rollout('14', 'vieja', [tokenCount('2027-01-14T10:00:00Z', { used_percent: 90, window_minutes: 300, resets_at: 1 }, null)], 1_000);
    rollout('15', 'media', [tokenCount('2027-01-15T10:00:00Z', { used_percent: 30, window_minutes: 300, resets_at: 2 }, null, 'pro')], 2_000);
    rollout('15', 'nueva-sin-turnos', ['{"type":"session_meta","payload":{"id":"x","cwd":"/tmp"}}'], 3_000);
    expect(await readCodexPlanUsage(home)).toMatchObject({ plan: 'pro', limites: [{ porcentaje: 30 }] });
  });

  it('sin sesiones (o sin la carpeta): null', async () => {
    expect(await readCodexPlanUsage(home)).toBeNull();
    expect(await readCodexPlanUsage(join(home, 'no-existe'))).toBeNull();
  });
});
