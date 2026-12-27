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

/** Las fechas que cambian con el mes, y el número. */
const DATES = ['CbteFch', 'FchServDesde', 'FchServHasta', 'FchVtoPago', 'Fecha_cbte', 'Fecha_pago'];
const withoutDates = (request: object) =>
  Object.fromEntries(Object.entries(withoutNumber(request)).filter(([key]) => !DATES.includes(key)));

it.each(FAMILIES.filter(({ name }) => !/^n[cd]/.test(name)))(
  '$name todos los meses: los tres que siguen son iguales, salvo las fechas',
  async ({ args }) => {
    // Hoy es el 18/11/2026.
    const saved = await run(
      ...[...args, '--programar', '30/11/2026', '--repetir', 'mensual', '--emitir', '--testing', '--json'],
    );

    expect(saved.code, saved.stderr).toBe(0);

    const { vistaPrevia } = JSON.parse(saved.stdout) as { readonly vistaPrevia: { readonly solicitud: object } };

    const sent: object[] = [];

    for (const [year, month, day] of [
      [2026, 11, 30],
      [2026, 12, 30],
      [2027, 1, 30],
      [2027, 2, 28],
    ] as const) {
      vi.setSystemTime(Date.UTC(year, month - 1, day, 15));

      const ran = await run('programadas', 'correr', '--json');

      expect(ran.code, ran.stdout + ran.stderr).toBe(0);
      // Las de hace más de 30 días ya se vaciaron.
      sent.push(rows().findLast(({ estado }) => estado === 'emitido')!.solicitud!);
    }

    expect(arcaLedger().authorizations).toHaveLength(4);
    expect(sent.map(withoutDates)).toEqual(Array(4).fill(withoutDates(vistaPrevia.solicitud)));
    expect(
      sent.map((request) => ('CbteFch' in request ? request.CbteFch : 'Fecha_cbte' in request && request.Fecha_cbte)),
    ).toEqual(['20261130', '20261230', '20270130', '20270228']);
  },
);

/**
 * La huella de lo aprobado queda guardada meses, y la compara otra versión de ARCLI: si una de estas cambia, lo que ya
 * está programado deja de salir. No se actualiza sin decidir qué pasa con eso.
 */
it('la huella guardada de cada comprobante no cambia entre versiones', async () => {
  const saved: Record<string, readonly unknown[]> = {};

  for (const { args, name } of FAMILIES.filter((family) => !/^n[cd]/.test(family.name))) {
    for (const repeats of [[], ['--repetir', 'mensual']]) {
      const { code, stderr } = await run(
        ...[...args, '--programar', '30/11/2026', ...repeats, '--emitir', '--testing', '--json'],
      );

      expect(code, stderr).toBe(0);
    }

    saved[name] = rows()
      .slice(-2)
      .map(({ contexto }) => [contexto?.programada?.huella, contexto?.programada?.venta]);
  }

  expect(saved).toMatchInlineSnapshot(`
    {
      "fa": [
        [
          "3334f23d3bf6a2ccacb66e988529359ce5b4016d445b0290e4a3887b1ec24d1f",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
        [
          "b2520e2fff515c6f2fd5af406ce6d8f32e116f6a8441b92aa01b383cdc5da924",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
      ],
      "fb": [
        [
          "0656a6ee7ada0271572a4b156057a765c2eacaaa16c8dea4f4290ce3899447f2",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
        [
          "9f969e7312f8bfe291acc3f6f37cdb397e9c70487dc4b4da9fba4f63619e4a4b",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
      ],
      "fc": [
        [
          "14f4b5b6e4ba6eeba48ebd3527d063b45d19988e42419cedcd04532ce372aca8",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
        [
          "1b4e50387d695d5f8805c19f556ed78be1a868584eba40071db94cd6341353a4",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
      ],
      "fcea": [
        [
          "1e564b31fd07bdee43ec6d9b18421e8fe3f4ad7ff6b7d6be5167d62e2c9b1d37",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
        [
          "310d5bfb3132f2ea910261e44fb2e606a660465bc5558902f19a60fb7a4c93e9",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
      ],
      "fceb": [
        [
          "841b4146c71c332e786b22551c00e2603cf182cab428eadbc268b5fbd4f8c0a3",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
        [
          "2abc47719967c01293249472ce9d91bee2d6d324847506e1f7c1f360ce0b7149",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
      ],
      "fcec": [
        [
          "661ba540368f259e027e68599907a657ac21b61850fc9b3bc04faa5ec669230e",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
        [
          "e841268f84dfd11bb28930787d4c37288c340891a2718fe3a15e6364a7c427e5",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
      ],
      "fe": [
        [
          "76717ad5a50bef66cdb5e0157c15472dfc34e854ee6e6ce1a4d2f8ef82f70732",
          "6cfef16de875d5ac755daa6563e88214c5154bf0277b550af0d59b6265c6c434",
        ],
        [
          "76717ad5a50bef66cdb5e0157c15472dfc34e854ee6e6ce1a4d2f8ef82f70732",
          "6cfef16de875d5ac755daa6563e88214c5154bf0277b550af0d59b6265c6c434",
        ],
      ],
      "ra": [
        [
          "0e3e3f5dcc4bedc582cb8bb32f76510899af2f62579a61809cd4fa720dee7866",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
        [
          "68f9c11e07bd93b5cc4c9829321431021096f6d432901c4dd2f76e0c153889e3",
          "549fa728f338a5f28b90956aae9a7a757935f44c7c83072499c386c9cd6acfb0",
        ],
      ],
      "rb": [
        [
          "6fb8fec58999a1b30e29957bb54ace259a1af588e0d06a40f6c6b8b2f5da2fc1",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
        [
          "9c66df1805b49a41737145aa097a9ffcebb913fe4636d6a814e893d22c61c956",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
      ],
      "rc": [
        [
          "d473f966d2508167265987da82c9c8fba404e09132cbc198255eb295bc5a9ac3",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
        [
          "c61d931b9f763f8ad8f441a5e63f9af895affb2d27e5a41a9d27ae4f424b40b5",
          "64878026806bb10f457bf1f9b812649eef5038a1274addf29bc5d2f306b7a863",
        ],
      ],
    }
  `);
});
