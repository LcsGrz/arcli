import { describe, expect, it, vi } from 'vitest';

import { WRITE_RETRY_BUDGET_MS, WRITE_RETRY_PAUSE_MS } from '../../../lib/time/times';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { MOVED_ATTEMPTS, withWriteRetry } from '../write-retry';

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

  // Que solo la base local lo usa (una emisión a ARCA nunca se reintenta así) lo controla ESLint, con su test en
  // scripts/lint/__tests__/data-package-boundary.test.mjs (ARQ-33).

  it('si la hora del sistema retrocede, igual corta: el reloj por defecto no es Date.now', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });

    try {
      const unit = vi.fn<() => string>(() => {
        if (unit.mock.calls.length > 50) {
          return 'sin tope';
        }

        vi.advanceTimersByTime(5_000);
        // Una hora atrás: con Date.now, lo transcurrido sería negativo y nunca se pasaría del presupuesto.
        vi.setSystemTime(Date.now() - 3_600_000);

        throw locked();
      });
      const pause = (ms: number) => {
        vi.advanceTimersByTime(ms);

        return Promise.resolve();
      };

      await expect(withWriteRetry(unit, { pause, random: () => 0.5 })).rejects.toMatchObject({ reason: 'locked' });
      expect(unit).toHaveBeenCalledTimes(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'un presupuesto de %s es un error, sin correr nada',
    async (budgetMs) => {
      const unit = vi.fn(() => 'guardado');

      await expect(withWriteRetry(unit, { budgetMs })).rejects.toThrow(RangeError);
      expect(unit).not.toHaveBeenCalled();
    },
  );

  it('un presupuesto de 0 es sin reintentos', async () => {
    const { clock, options, pause } = pauses();
    const unit = alwaysLocked(clock, 0);

    await expect(withWriteRetry(unit, { ...options, budgetMs: 0 })).rejects.toMatchObject({ reason: 'locked' });
    expect(unit).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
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

    expect(WRITE_RETRY_PAUSE_MS).toEqual({ max: 300, min: 50 });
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

    expect(performance.now() - started).toBeGreaterThanOrEqual(WRITE_RETRY_PAUSE_MS.min - 5);
    expect(ticks).toBeGreaterThan(0);
  });
});

/** SQLITE_READONLY_DBMOVED como sale de la unidad: un `read-only` con el error de SQLite en `cause`. */
const moved = () =>
  new LocalDataError('read-only', 'attempt to write a readonly database', {
    cause: Object.assign(new Error('attempt to write a readonly database'), {
      code: 'ERR_SQLITE_ERROR',
      errcode: 1032,
    }),
  });

describe('withWriteRetry (ARQ-37): una base que otro movió después de abrirla se vuelve a mirar', () => {
  it('movida una vez: la corre de nuevo enseguida, sin pausa ni presupuesto', async () => {
    const { options, pause } = pauses();
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw moved();
      })
      .mockReturnValue('guardado');

    await expect(withWriteRetry(unit, { ...options, budgetMs: 0 })).resolves.toBe('guardado');
    expect(unit).toHaveBeenCalledTimes(2);
    expect(pause).not.toHaveBeenCalled();
  });

  it(`movida cada vez: a los ${MOVED_ATTEMPTS} intentos sale como vino (read-only)`, async () => {
    const { options } = pauses();
    const unit = vi.fn<() => string>(() => {
      throw moved();
    });

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'read-only' });
    expect(unit).toHaveBeenCalledTimes(MOVED_ATTEMPTS);
  });

  it('otro read-only (carpeta de solo lectura, 1544) no se reintenta', async () => {
    const unit = vi.fn<() => string>(() => {
      throw new LocalDataError('read-only', 'sin permiso', {
        cause: Object.assign(new Error('readonly directory'), { code: 'ERR_SQLITE_ERROR', errcode: 1544 }),
      });
    });

    await expect(withWriteRetry(unit, pauses().options)).rejects.toMatchObject({ reason: 'read-only' });
    expect(unit).toHaveBeenCalledTimes(1);
  });
});

/** SQLITE_READONLY (8) como sale de la unidad: la conexión se abrió en solo lectura. */
const openedReadOnly = () =>
  new LocalDataError('read-only', 'attempt to write a readonly database', {
    cause: Object.assign(new Error('attempt to write a readonly database'), { code: 'ERR_SQLITE_ERROR', errcode: 8 }),
  });

// En Windows, SQLite abre en solo lectura una base que otro proceso tiene agarrada en ese instante (CI del 22/12: 4
// procesos con la base dañada a la vez, y uno no guardó).
describe('withWriteRetry: una base que se abrió en solo lectura se vuelve a abrir', () => {
  it('una vez: espera la pausa, la corre de nuevo y no avisa que está tomada', async () => {
    const { options, pause } = pauses();
    const onRetry = vi.fn();
    const unit = vi
      .fn<() => string>()
      .mockImplementationOnce(() => {
        throw openedReadOnly();
      })
      .mockReturnValue('guardado');

    await expect(withWriteRetry(unit, { ...options, budgetMs: 0, onRetry })).resolves.toBe('guardado');
    expect(unit).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it(`cada vez (es un permiso): a los ${MOVED_ATTEMPTS} intentos sale read-only`, async () => {
    const { options } = pauses();
    const unit = vi.fn<() => string>(() => {
      throw openedReadOnly();
    });

    await expect(withWriteRetry(unit, options)).rejects.toMatchObject({ reason: 'read-only' });
    expect(unit).toHaveBeenCalledTimes(MOVED_ATTEMPTS);
  });
});
