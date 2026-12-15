import { afterEach, describe, expect, it, vi } from 'vitest';

import { getVoucherKindByShortcut } from '../../../modules/billing/voucher-kind-map';
import type { LookedUpVoucherPage, SavedFromArca } from '../../../modules/vouchers/voucher-lookup';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { finishPageSaves, pageSaves, showUndeliveredPageSaves } from '../page-saves';

/*
 * Los guardados de "Cargar más" después de mostrar la página (page-saves.ts): de a uno y en orden, uno que falla no
 * traba a los siguientes, y lo que termina con el selector cerrado (una tanda descartada, o se volvió antes) se avisa
 * en la próxima pantalla.
 */

const notices = vi.hoisted(() => [] as unknown[][]);

vi.mock('../../local-records', async (original) => ({
  ...(await original<typeof import('../../local-records')>()),
  writeLocalDataNotices: (lines: readonly unknown[]) => {
    if (lines.length > 0) {
      notices.push([...lines]);
    }
  },
}));

const noticeText = () => JSON.stringify(notices);

const FC = getVoucherKindByShortcut('fc')!;
const SCOPE = { environment: 'produccion', fetched: FC, pointOfSale: 3, shortcut: 'fc' } as const;

/** Una base por clave (CUIT y entorno): anota en `opened` cómo se abrió cada una y cuál recibió cada `saveAll`. */
function base(key = '20111111112-produccion') {
  const used: string[] = [];
  const open = (singleAttempt: boolean) => {
    const kind = singleAttempt ? 'un intento' : 'con reintentos';

    return {
      ...memoryVoucherRecordStore(),
      saveAll: async () => {
        used.push(kind);

        return [];
      },
    };
  };

  return { key, open, used };
}
const SAVED_ONE: SavedFromArca = { local: {}, savedFromArca: 1 };
const FAILED: SavedFromArca = { local: { saveFailed: 'locked' }, savedFromArca: 0 };

/** Una página cuyo `save` anota cuándo arrancó y termina cuando se lo pide el test. */
function deferredPage(log: string[], name: string) {
  let finish: (report: SavedFromArca) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const page = {
    save: () => {
      log.push(`empieza ${name}`);

      return new Promise<SavedFromArca>((resolve, reject) => {
        finish = (report) => {
          log.push(`termina ${name}`);
          resolve(report);
        };
        fail = reject;
      });
    },
  } as unknown as LookedUpVoucherPage;

  return { fail: (error: Error) => fail(error), finish: (report: SavedFromArca) => finish(report), page };
}

/** Deja correr lo pendiente (microtasks y el `setImmediate` de cada guardado). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(async () => {
  await finishPageSaves();
  notices.splice(0);
});

describe('pageSaves', () => {
  it('dos guardados pendientes van de a uno y en orden', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const first = deferredPage(log, '1');
    const second = deferredPage(log, '2');

    saves.later(first.page);
    saves.later(second.page);
    await settle();

    expect(log).toEqual(['empieza 1']);

    first.finish(SAVED_ONE);
    await settle();

    expect(log).toEqual(['empieza 1', 'termina 1', 'empieza 2']);

    second.finish(SAVED_ONE);
    await settle();

    expect(saves.showFinished()).toBe(2);
  });

  it('uno que falla (no debería: save nunca falla) no traba al siguiente y avisa', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const first = deferredPage(log, '1');
    const second = deferredPage(log, '2');

    saves.later(first.page);
    saves.later(second.page);
    await settle();
    first.fail(new Error('mapeo roto'));
    await settle();
    second.finish(SAVED_ONE);
    await settle();

    expect(log).toEqual(['empieza 1', 'empieza 2', 'termina 2']);
    expect(saves.showFinished()).toBe(1);
    expect(noticeText()).toContain('no se pudieron guardar');
  });

  it('lo terminado con el selector cerrado (tanda descartada o se volvió) se avisa en la próxima pantalla', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const discarded = deferredPage(log, 'descartada');

    saves.later(discarded.page);
    saves.close();
    await settle();
    discarded.finish(FAILED);
    await settle();

    expect(notices).toEqual([]);

    showUndeliveredPageSaves();

    expect(noticeText()).toContain('no se pudieron guardar');
  });

  it('una página que llega después de cerrar (la carrera al salir) también se guarda y se avisa', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const late = deferredPage(log, 'tarde');

    saves.close();
    saves.later(late.page);
    await settle();
    late.finish(FAILED);
    await finishPageSaves();

    expect(log).toEqual(['empieza tarde', 'termina tarde']);
    expect(noticeText()).toContain('no se pudieron guardar');
  });

  it('al cerrar ARCLI espera lo pendiente y lo avisa', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const pending = deferredPage(log, '1');

    saves.later(pending.page);
    saves.close();
    setTimeout(() => pending.finish(FAILED), 20);
    await finishPageSaves();

    expect(log).toEqual(['empieza 1', 'termina 1']);
    expect(noticeText()).toContain('no se pudieron guardar');
  });

  it('dos bases (otro entorno u otro CUIT) no se esperan entre sí', async () => {
    const log: string[] = [];
    const production = pageSaves(SCOPE, base('20111111112-produccion'));
    const testing = pageSaves({ ...SCOPE, environment: 'testing' }, base('20111111112-testing'));
    const slow = deferredPage(log, 'producción');
    const fast = deferredPage(log, 'testing');

    production.later(slow.page);
    testing.later(fast.page);
    await settle();

    expect(log).toEqual(['empieza producción', 'empieza testing']);

    fast.finish(SAVED_ONE);
    slow.finish(SAVED_ONE);
    await settle();
  });

  it('si el último guardado de la base dio locked, el siguiente intenta una vez; si guardó, vuelve a reintentar', async () => {
    const log: string[] = [];
    const where = base();
    const saves = pageSaves(SCOPE, where);
    const locked = deferredPage(log, '1');

    await saves.records.saveAll([]);
    saves.later(locked.page);
    await settle();
    locked.finish(FAILED);
    await settle();
    await saves.records.saveAll([]);

    const saved = deferredPage(log, '2');

    saves.later(saved.page);
    await settle();
    saved.finish(SAVED_ONE);
    await settle();
    await saves.records.saveAll([]);

    expect(where.used).toEqual(['con reintentos', 'un intento', 'con reintentos']);
  });

  it('el aviso nombra lo que no se guardó: tipo, punto de venta y entorno', async () => {
    const log: string[] = [];
    const saves = pageSaves(SCOPE, base());
    const failed = deferredPage(log, '1');

    saves.later(failed.page);
    saves.close();
    await settle();
    failed.finish(FAILED);
    await settle();
    showUndeliveredPageSaves();

    expect(noticeText()).toContain(
      'Las facturas C del punto de venta 3 (producción) que trajo ARCA no se pudieron guardar en esta computadora',
    );
  });
});
