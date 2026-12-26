import { expect, it, vi } from 'vitest';

import { arca, rows, run } from './pendientes.fixture';
import { arcaLedger, FAMILIES, useRepeatedSales } from './repeated-sale.fixture';

/** Cada comprobante que se emite se puede programar, y ese día ARCA recibe lo mismo que mostró la vista previa. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useRepeatedSales();

const DAY = 24 * 60 * 60 * 1000;
/** Lo que recién se sabe al emitir. */
const WHEN_ISSUED = ['CbteDesde', 'CbteHasta', 'Cbte_nro', 'Id'];
const withoutNumber = (request: object) =>
  Object.fromEntries(Object.entries(request).filter(([key]) => !WHEN_ISSUED.includes(key)));

it.each(FAMILIES)('$name', async ({ args, keepAssociated, name }) => {
  keepAssociated();

  // Sin moneda, una nota E toma la del asociado, que al programarla todavía no se leyó.
  const currency = name.endsWith('e') && !args.includes('--moneda') ? ['--moneda', 'PES'] : [];
  const saved = await run(...args, ...currency, '--programar', '+2', '--emitir', '--testing', '--json');

  expect(saved.code, saved.stderr).toBe(0);
  expect(arcaLedger().authorizations).toEqual([]);

  const { vistaPrevia } = JSON.parse(saved.stdout) as { readonly vistaPrevia: { readonly solicitud: object } };

  vi.setSystemTime(Date.now() + 2 * DAY);

  const ran = await run('programadas', 'correr', '--json');

  expect(ran.code, ran.stdout + ran.stderr).toBe(0);
  expect(arcaLedger().authorizations).toHaveLength(1);
  expect(arca().count('FECAESolicitar') + arca().count('FEXAuthorize')).toBe(1);
  expect(withoutNumber(rows()[0]!.solicitud!)).toEqual(withoutNumber(vistaPrevia.solicitud));
});
