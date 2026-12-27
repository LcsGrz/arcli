import * as fc from 'fast-check';
import { expect, it } from 'vitest';

import { addDaysToArcaDate, arcaDateToIsoDate, isoDateToArcaDate } from '../../../lib/dates/arca-date';
import type { ScheduledDates } from '../pending-store';
import { datesInSeries, editedSeries } from '../scheduled-series';

/** Lo que no se tocó no se mueve en ningún mes, y lo que se tocó da justo lo pedido: cualquier serie, cualquier mes. */

const plus = (date: string, days: number) => arcaDateToIsoDate(addDaysToArcaDate(isoDateToArcaDate(date), days));
const day = fc.integer({ max: 1500, min: 0 }).map((days) => plus('2026-01-01', days));
/** El período, muchas veces de un mes entero, que tiene su propia cuenta. */
const period = fc.oneof(
  fc.record({ servicioDesde: day, length: fc.integer({ max: 70, min: 0 }) }).map(({ length, servicioDesde }) => ({
    servicioDesde,
    servicioHasta: plus(servicioDesde, length),
  })),
  fc.integer({ max: 47, min: 0 }).map((month) => {
    const at = (offset: number) => new Date(Date.UTC(2026, month + offset, 1)).toISOString().slice(0, 10);

    return { servicioDesde: at(0), servicioHasta: plus(at(1), -1) };
  }),
);
const series = fc
  .record({ fecha: day, mes: fc.integer({ max: 30, min: 0 }), period, vencimientoPago: day })
  .map(({ fecha, mes, period: written, vencimientoPago }) => ({
    id: 'serie',
    mes,
    primero: { fecha, ...written, vencimientoPago } satisfies ScheduledDates,
  }));

const edits = fc.oneof(
  fc.record({ vencimientoPago: day }),
  period,
  fc.record({ fecha: day }),
  fc.record({ servicioHasta: day }),
);

it('cambiar unas fechas deja iguales las demás en todos los meses que siguen', async () => {
  await fc.assert(
    fc.property(fc.array(edits, { maxLength: 3, minLength: 1 }), series, (changes, original) => {
      let before = original as Parameters<typeof editedSeries>[0];

      for (const change of changes) {
        const wanted = { ...datesInSeries(before, before.mes), ...change };
        const after = editedSeries(before, wanted);

        expect(after).toMatchObject({ id: before.id, mes: before.mes });
        expect(datesInSeries(after, after.mes)).toEqual(wanted);

        for (let mes = after.mes; mes < after.mes + 14; mes += 1) {
          const [old, next] = [datesInSeries(before, mes), datesInSeries(after, mes)];

          for (const key of ['fecha', 'vencimientoPago'] as const) {
            if (!(key in change)) {
              expect(next[key]).toBe(old[key]);
            }
          }

          if (!('servicioDesde' in change) && !('servicioHasta' in change)) {
            expect(next).toMatchObject({ servicioDesde: old.servicioDesde, servicioHasta: old.servicioHasta });
          }
        }

        before = { ...after, mes: after.mes + 1 };
      }
    }),
    { numRuns: 500 },
  );
});
