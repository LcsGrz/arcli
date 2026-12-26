import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import type { NewPending, StoredPending } from '../pending-store';
import { leavePending, pendingErrorOf } from '../unsent';
import { notSavedPendingsText, savedPendingsText } from '../unsent.presenter';

const unsent = [2, 3, 5].map((index) => ({ index, pending: { lote: { id: 'lote', orden: index } } as NewPending }));
const SCOPE = { environment: 'testing', isBatch: true } as const;

/** Una base que falla en esos intentos, desde 1. */
function storeFailing(failures: Readonly<Record<number, Error>>) {
  let attempt = 0;

  return {
    create: vi.fn(async (pending: NewPending) => {
      const failed = failures[(attempt += 1)];

      if (failed) {
        throw failed;
      }

      return { id: `id-del-${pending.lote?.orden}` } as StoredPending;
    }),
  };
}

const failure = (reason: 'damaged' | 'disk-full') => new LocalDataError(reason, 'No se pudo');

describe('leavePending', () => {
  it('si uno no se pudo guardar, los demás quedan y se dice cuál no', async () => {
    const left = await leavePending(storeFailing({ 2: failure('damaged') }), unsent);

    expect(left.saved).toEqual([
      { id: 'id-del-2', index: 2 },
      { id: 'id-del-5', index: 5 },
    ]);
    expect(left.notSaved.map(({ index }) => index)).toEqual([3]);
    expect(savedPendingsText(left, SCOPE)).toContain('Quedaron pendientes en esta computadora #2 y #5:');
    expect(notSavedPendingsText(left, SCOPE)).toMatch(/^No quedó pendiente el #3: /);

    // De una planilla con la fila 3 en blanco.
    const inSheet = { ...SCOPE, rows: [2, 4, 5, 6, 7] };

    expect(savedPendingsText(left, inSheet)).toContain('en esta computadora las filas 4 y 7:');
    expect(notSavedPendingsText(left, inSheet)).toMatch(/^No quedó pendiente el de la fila 5: /);
  });

  it('si alguno llevaba email, dice que al reintentarlo no se manda; si no, no lo nombra', async () => {
    const withEmail = unsent.map((one) => ({ ...one, withEmail: one.index === 3 }));

    expect(savedPendingsText(await leavePending(storeFailing({}), withEmail), SCOPE)).toContain(
      'Al reintentarlo no se manda ningún email.',
    );
    expect(savedPendingsText(await leavePending(storeFailing({}), unsent), SCOPE)).not.toContain('email');
  });

  it('con una falla que no se arregla sola no vuelve a esperar la base', async () => {
    const store = storeFailing({ 1: failure('disk-full') });
    const left = await leavePending(store, unsent);

    expect(store.create).toHaveBeenCalledTimes(1);
    expect(left.saved).toEqual([]);
    expect(left.notSaved.map(({ index }) => index)).toEqual([2, 3, 5]);
  });
});

it('pendingErrorOf deja el código y el texto, nunca el objeto', () => {
  expect(pendingErrorOf(Object.assign(new Error('socket hang up'), { config: { data: '<token>' } }))).toEqual({
    codigo: 'UNEXPECTED_ERROR',
    texto: 'socket hang up',
  });
});
