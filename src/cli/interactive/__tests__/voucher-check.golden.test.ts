import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { VoucherCheckAnswer, VoucherCheckRequest } from '../../../modules/voucher-check/voucher-check';
import { runVoucherCheckQuery } from '../voucher-check.flow';

import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession, NOW } from './screens.fixtures';
import { rejecting, type ScriptedAnswer } from './script';

/**
 * Golden de pantallas de "Constatar un comprobante recibido" (SDK-10, PR 2), con el mecanismo de
 * `screens.golden.test.ts`: cada pregunta, lo rechazado, el pedido a WSCDC y la ficha. Para regenerarlos a proposito,
 * `yarn test <archivo> -u` y revisar el diff.
 */

// Las fechas se calculan en hora local: la de Argentina, para que el golden sea el mismo en cualquier equipo o CI.
const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  isPromptCancellation: () => false,
}));

/** WSCDC simulado: graba el pedido como la solicitud a ARCA y constata todo. */
const voucherCheckGateway = {
  check: async (request: VoucherCheckRequest): Promise<VoucherCheckAnswer> => {
    screens.section('solicitud a ARCA (ComprobanteConstatar)', JSON.stringify(request, null, 2));

    return { errors: [], events: [], observations: [], processedAt: '20261118120000', result: 'A' };
  },
};

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createVoucherCheckGateway() {
      return voucherCheckGateway;
    }
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

async function golden(name: string, steps: Steps) {
  screens = createScreens(steps);
  await recordFlow(screens, () => runVoucherCheckQuery(createBillingSession()));
  await expectScreens(screens, name);
}

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();

  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

/** El QR de una Factura A, como lo arma `@arcasdk/pdf`. */
const qr = (base = 'https://www.arca.gob.ar/fe/qr/?p=') =>
  `${base}${Buffer.from(
    JSON.stringify({
      codAut: 76463926585341,
      ctz: 1,
      cuit: 30709965812,
      fecha: '2026-11-10',
      importe: 12100,
      moneda: 'PES',
      nroCmp: 1234,
      nroDocRec: 20111111112,
      ptoVta: 3,
      tipoCmp: 1,
      tipoCodAut: 'E',
      tipoDocRec: 80,
      ver: 1,
    }),
  ).toString('base64')}`;

/** "Cargar los datos" hasta el importe: el emisor, el tipo (una o dos preguntas), el comprobante y la fecha. */
const data = (kind: Steps, amount: string): Steps => [
  [/URL del QR/, 'Cargar los datos'],
  [/CUIT del emisor/, '30-70996581-2'],
  ...kind,
  [/Punto de venta/, '3-1234'],
  [/Fecha/, '10/11/2026'],
  [/Importe/, amount],
];

describe('golden de pantallas: constatar un comprobante recibido (SDK-10)', () => {
  it('camino tipico: factura B a un DNI', () =>
    golden('constatar/tipico', [
      ...data([[/tipo de comprobante/, 'Factura B']], '12.100'),
      [/CAE/, '76463926585341'],
      [/receptor/, 'DNI'],
      [/DNI/, '11111111'],
    ]));

  it('con Volver en el medio: del CAE al importe, que arranca escrito; la A pide el CUIT del receptor', () =>
    golden('constatar/volver', [
      ...data([[/tipo de comprobante/, 'Factura A']], '12100'),
      [/CAE/, BACK],
      [/Importe/, '12100'],
      [/CAE/, rejecting('76463926585341', ['7646392658534', /14 dígitos/])],
      [/CUIT del receptor/, rejecting('20111111112', ['', /CUIT/])],
    ]));

  it('otro tipo por código y una B de más de $ 10.000.000: el receptor es obligatorio', () =>
    golden('constatar/codigo-y-tope', [
      ...data(
        [
          [/tipo de comprobante/, 'Otro, por código'],
          [/Código/, rejecting('6', ['1000', /no es válido/])],
        ],
        '20.000.000',
      ),
      [/CAE/, '76463926585341'],
      [/receptor/, 'CUIT'],
      [/CUIT del receptor/, '20111111112'],
    ]));

  it('con la URL del QR, después de una que no es de ARCA', () =>
    golden('constatar/qr', [
      [/URL del QR\?/, 'Pegar la URL del QR'],
      [/URL del QR:/, rejecting(qr(), [qr('https://example.com/fe/qr/?p='), /no es la dirección/])],
    ]));
});
