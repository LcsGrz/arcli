import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { RETRY_PAUSE_MS, withWriteRetry, WRITE_RETRY_BUDGET_MS } from '../write-retry';

const locked = () => new LocalDataError('locked', 'tomada por otro proceso');

/**
 * Las pausas que pidió, sin esperar de verdad, con un reloj falso: cada pausa lo adelanta lo que pidió y cada intento
 * de la unidad, `attemptMs` (lo que esperó en el driver).
 */
function pauses(random = () => 0.5) {
  const clock = { ms: 0 };
  const pause = vi.fn<(ms: number) => Promise<void>>((ms) => {
    clock.ms += ms;

    return Promise.resolve();
  });

  return { clock, options: { now: () => clock.ms, pause, random }, pause };
}

/** Una unidad que cada vez espera `attemptMs` en el reloj falso y sale `locked`. */
function alwaysLocked(clock: { ms: number }, attemptMs: number) {
  return vi.fn<() => string>(() => {
    clock.ms += attemptMs;

    throw locked();
  });
}

describe('withWriteRetry (ARQ-12): reintenta la unidad entera, solo si la base está tomada', () => {
  it('tomada dos veces y libre a la tercera: guarda', async () => {
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw locked();
      })
      .mockImplementationOnce(() => {
        throw locked();
      })
      .mockReturnValue('guardado');

    await expect(withWriteRetry(unit, pauses().options)).resolves.toBe('guardado');
    expect(unit).toHaveBeenCalledTimes(3);
  });

  it('con varios intentos tomados de 5 s (Windows, CI de #333) sigue hasta que entra, más allá de 3', async () => {
    const { clock, options } = pauses();
    let attempts = 0;
    const unit = vi.fn<() => string>(() => {
      attempts += 1;
      clock.ms += 5_000;

      if (attempts < 5) {
        throw locked();
      }

      return 'guardado';
    });

    await expect(withWriteRetry(unit, options)).resolves.toBe('guardado');
    expect(unit).toHaveBeenCalledTimes(5);
  });

  it.each(['read-only', 'damaged', 'disk-full', 'newer-version', 'mismatch', 'unavailable'] as const)(
    'con %s no reintenta',
    async (reason) => {
      const { options, pause } = pauses();
      const unit = vi.fn<() => string>(() => {
        throw new LocalDataError(reason, 'no es un bloqueo');
      });

      await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason });
      expect(unit).toHaveBeenCalledTimes(1);
      expect(pause).not.toHaveBeenCalled();
    },
  );

  it('un error que no es de la base sale enseguida, el mismo', async () => {
    const bug = new TypeError('un parámetro undefined');
    const unit = vi.fn<() => string>(() => {
      throw bug;
    });

    await expect(withWriteRetry(unit, pauses().options)).rejects.toBe(bug);
    expect(unit).toHaveBeenCalledTimes(1);
  });
});

describe('withWriteRetry (ARQ-31): el presupuesto es de tiempo, no de intentos', () => {
  it('30 s en total, desde el primer intento', () => {
    expect(WRITE_RETRY_BUDGET_MS).toBe(30_000);
  });

  it('tomada siempre, de a 5 s por intento: vuelve a intentar mientras no pasaron los 30 s y después sale locked', async () => {
    const { clock, options, pause } = pauses();
    const unit = alwaysLocked(clock, 5_000);

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'locked' });
    // 5 s + 175 ms de pausa por vuelta: el sexto intento termina a los 30,875 s, pasado el presupuesto.
    expect(unit).toHaveBeenCalledTimes(6);
    expect(pause).toHaveBeenCalledTimes(5);
    expect(clock.ms).toBe(6 * 5_000 + 5 * 175);
  });

  it('con intentos cortos reintenta muchas más veces, siempre con la pausa, y corta a los 30 s', async () => {
    const { clock, options, pause } = pauses(() => 0);
    const unit = alwaysLocked(clock, 10);

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'locked' });
    // Cada vuelta, 10 ms de intento + 50 de pausa: a los 500 intentos van 29,95 s; el 501 termina a los 30,01 s.
    expect(unit).toHaveBeenCalledTimes(501);
    expect(pause).toHaveBeenCalledTimes(500);
    expect(clock.ms).toBe(30_010);
  });

  it('un intento que ya se pasó del presupuesto (el turno de otro, 40 s) no se repite', async () => {
    const { clock, options, pause } = pauses();
    const unit = alwaysLocked(clock, 40_000);

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'locked' });
    expect(unit).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it('con otro presupuesto (los tests), corta ahí', async () => {
    const { clock, options } = pauses();
    const unit = alwaysLocked(clock, 100);

    await expect(withWriteRetry(unit, { ...options, budgetMs: 300 })).rejects.toMatchObject({ reason: 'locked' });
    // 100 + 175 + 100 = 375 ms: el segundo ya se pasó de los 300.
    expect(unit).toHaveBeenCalledTimes(2);
  });

  it('sale con el error del último intento, el mismo', async () => {
    const { clock, options } = pauses();
    const errors: LocalDataError[] = [];
    const unit = vi.fn<() => string>(() => {
      clock.ms += 5_000;

      const error = locked();

      errors.push(error);
      throw error;
    });

    const failure = await withWriteRetry(unit, options).catch((error: unknown) => error);

    expect(failure).toBe(errors.at(-1));
  });

  it('un error que no es locked a mitad del presupuesto sale enseguida, sin otra pausa', async () => {
    const { clock, options, pause } = pauses();
    const full = new LocalDataError('disk-full', 'sin lugar');
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        clock.ms += 5_000;
        throw locked();
      })
      .mockImplementationOnce(() => {
        throw full;
      });

    await expect(withWriteRetry(unit, options)).rejects.toBe(full);
    expect(unit).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('solo la base local lo usa: ningún archivo fuera de src/services/data (una emisión a ARCA nunca se reintenta así)', () => {
    const src = resolve('src');
    const own = join(src, 'services', 'data') + sep;
    const users = readdirSync(src, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:ts|mts|mjs)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !file.startsWith(own) && /withWriteRetry|write-retry/.test(readFileSync(file, 'utf8')));

    expect(users.map((file) => relative(src, file))).toEqual([]);
  });
});

describe('withWriteRetry: la pausa entre intentos, para que los procesos que esperan no vuelvan a la vez', () => {
  it('una entre cada intento bloqueado y el siguiente, ninguna después del último', async () => {
    const { clock, options, pause } = pauses();
    const unit = alwaysLocked(clock, 1_000);

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'locked' });
    expect(pause).toHaveBeenCalledTimes(unit.mock.calls.length - 1);
  });

  it('libre al primer intento: no espera', async () => {
    const { options, pause } = pauses();

    await expect(withWriteRetry(() => 'guardado', options)).resolves.toBe('guardado');
    expect(pause).not.toHaveBeenCalled();
  });

  it.each([
    [0, 50],
    [0.5, 175],
    [0.999_999, 300],
  ])('al azar de 50 a 300 ms: con %s, %s ms', async (random, ms) => {
    const { options, pause } = pauses(() => random);
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw locked();
      })
      .mockReturnValue('guardado');

    expect(RETRY_PAUSE_MS).toEqual({ max: 300, min: 50 });
    await withWriteRetry(unit, options);
    expect(pause).toHaveBeenCalledWith(ms);
  });

  it('reintenta recién cuando terminó la pausa', async () => {
    let wake: () => void = () => undefined;
    const pause = vi.fn(() => new Promise<void>((resolve) => (wake = resolve)));
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw locked();
      })
      .mockReturnValue('guardado');

    const saving = withWriteRetry(unit, { pause, random: () => 0 });

    await vi.waitFor(() => expect(pause).toHaveBeenCalled());
    expect(unit).toHaveBeenCalledTimes(1);
    wake();
    await expect(saving).resolves.toBe('guardado');
    expect(unit).toHaveBeenCalledTimes(2);
  });

  it('sin opciones espera de verdad, sin bloquear el proceso', async () => {
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw locked();
      })
      .mockReturnValue('guardado');
    let ticks = 0;
    const ticking = setInterval(() => (ticks += 1), 5);
    const started = performance.now();

    try {
      await expect(withWriteRetry(unit)).resolves.toBe('guardado');
    } finally {
      clearInterval(ticking);
    }

    expect(performance.now() - started).toBeGreaterThanOrEqual(RETRY_PAUSE_MS.min - 5);
    expect(ticks).toBeGreaterThan(0);
  });
});
