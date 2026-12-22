import { describe, expect, it } from 'vitest';

import { BatchEmissionError } from '../billing.batch';
import { EmissionUncertainError } from '../billing.errors';
import { VOUCHER_KIND_MAP } from '../voucher-kind-map';

const CAUSE = new Error('socket hang up');

/** Facturas, notas, recibos y FCE: todas van por wsfe y su número no queda reservado. */
const WSFE = Object.values(VOUCHER_KIND_MAP).map(({ arcaType, shortcut }) => [shortcut, arcaType] as const);

function wsfe(
  shortcut: string,
  arcaType: number,
  environment: 'produccion' | 'testing' = 'testing',
): EmissionUncertainError {
  return new EmissionUncertainError({
    arcaType,
    cause: CAUSE,
    environment,
    pointOfSale: 3,
    shortcut,
    voucherNumber: 42,
  });
}

function wsfex(): EmissionUncertainError {
  return new EmissionUncertainError({
    arcaType: 19,
    cause: CAUSE,
    environment: 'testing',
    pointOfSale: 3,
    requestId: 9,
    shortcut: 'fe',
    voucherNumber: 42,
  });
}

function batch(cause: unknown): BatchEmissionError {
  return new BatchEmissionError({ cause, emitted: 1, failedIndex: 2, total: 3 });
}

/** Otro programa pudo quedarse con el 42: que figure no alcanza para darlo por emitido. */
const COMPARE =
  'si figura el número 42, compará su receptor y su total con los que mandaste. Si coinciden, ya está emitido y no hay que repetirlo; si son de otro, el tuyo no salió con ese número.';

describe('la sugerencia de una emisión sin confirmar', () => {
  it.each(WSFE)('%s: pide comparar receptor y total del que figura', (shortcut, arcaType) => {
    expect(wsfe(shortcut, arcaType).suggestion).toBe(
      `Puede haberse emitido igual. Antes de reintentar, verificá con \`arcli ultimos ${shortcut} --pv 3 --testing\`: ${COMPARE}`,
    );
  });

  it('verifica en el entorno donde se emitió', () => {
    expect(wsfe('fc', 11, 'produccion').suggestion).toContain('`arcli ultimos fc --pv 3 --produccion`');
  });

  it('la E no cambia: su número y su solicitud ya la protegen', () => {
    expect(wsfex().suggestion).toBe(
      'Puede haberse emitido igual. Verificalo con `arcli consultar fe 42 --pv 3 --testing`: si figura, ya está emitido. Si reintentás, usá el mismo número y la misma solicitud (`--numero 42 --id-solicitud 9 --pv 3 --testing`): si ya se había emitido, ARCA no lo autoriza dos veces.',
    );
  });
});

describe('el aviso del lote con uno sin confirmar', () => {
  it('pide la misma comparación que un comprobante solo', () => {
    const error = batch(wsfe('fc', 11));

    expect(error.message).toContain(
      'El #2 puede haberse emitido: verificalo con `arcli ultimos fc --pv 3 --testing` antes de reintentarlo.',
    );
    expect(error.suggestion).toBe(
      `Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Verificá el #2 antes de reintentarlo: ${COMPARE} Después reintentá únicamente los que quedaron sin procesar.`,
    );
  });

  it('en la E no cambia', () => {
    expect(batch(wsfex()).suggestion).toBe(
      'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Verificá el #2 antes de reintentarlo. Después reintentá únicamente los que quedaron sin procesar.',
    );
  });
});
