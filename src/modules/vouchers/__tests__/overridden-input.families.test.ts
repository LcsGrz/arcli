import { describe, expect, it } from 'vitest';

import { discardOverridden } from '../../billing/billing.input-overrides';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { discardExportOverridden } from '../../export/export.input-overrides';

/** Lo que un flag descarta del archivo: el mismo mecanismo en las dos familias; qué descarta cada flag es de cada una. */

interface Values {
  readonly codigoMoneda?: string;
  readonly cotizacionMoneda?: number;
  readonly fechaComprobante?: string;
  readonly montoTotal?: number;
}

const FILE: Values = { codigoMoneda: 'USD', cotizacionMoneda: 1400, fechaComprobante: 'hoy', montoTotal: 10 };

const billing = (file: Values, flags: Values) => discardOverridden({ defaults: {}, extra: 'queda', file, flags });
const exportE = (file: Values, flags: Values) =>
  discardExportOverridden({ extra: 'queda', file, flags, voucherKind: EXPORT_VOUCHER_KIND });

describe.each([
  ['A, B y C', billing],
  ['E', exportE],
])('lo que un flag descarta del archivo en %s', (_family, discard) => {
  it('otra moneda: se va la cotización, y nada más', () => {
    const { file } = discard(FILE, { codigoMoneda: 'EUR' });

    expect(file).toStrictEqual({ codigoMoneda: 'USD', fechaComprobante: 'hoy', montoTotal: 10 });
  });

  it.each<[string, Values]>([
    ['sin flags', {}],
    ['con un flag que no contradice', { montoTotal: 20 }],
    ['con la misma moneda por su otro código', { codigoMoneda: 'DOL' }],
  ])('%s el archivo queda entero', (_case, flags) => {
    expect(discard(FILE, flags).file).toStrictEqual(FILE);
  });

  it('los demás niveles quedan como vinieron, y el archivo de entrada no cambia', () => {
    const file = { ...FILE };
    const flags = { codigoMoneda: 'EUR' };
    const result = discard(file, flags);

    expect(result.extra).toBe('queda');
    expect(result.flags).toBe(flags);
    expect(file).toStrictEqual(FILE);
  });
});

describe('la cotización de la config, solo en A, B y C', () => {
  const defaults = { defaultCurrencyCode: 'EUR', defaultExchangeRate: 999 };

  it('descartada la del archivo, tampoco va la de la config', () => {
    const levels = discardOverridden({ defaults, file: FILE, flags: { codigoMoneda: 'EUR' } });

    expect(levels.defaults).toStrictEqual({ defaultCurrencyCode: 'EUR', defaultExchangeRate: undefined });
  });

  it('si no se descarta, la de la config queda', () => {
    expect(discardOverridden({ defaults, file: FILE, flags: {} }).defaults).toBe(defaults);
  });
});
