import { describe, expect, it } from 'vitest';

import { BatchEmissionError } from '../../billing/billing.batch';
import { VOUCHER_KIND_MAP } from '../../billing/voucher-kind-map';
import { EmissionUncertainError } from '../emission.errors';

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

/** Los tres resultados de `consultar` (figura, no existe, falló) y, si figura, que el 42 puede ser de otro programa. */
const COMPARE =
  'Si figura, compará su receptor y su total con los que mandaste: si coinciden, ya está emitido y no hay que repetirlo; si son de otro, el tuyo no salió con ese número. Si dice que ese comprobante no existe en ARCA, podés reintentarlo. Con cualquier otro error todavía no se sabe: repetí la consulta, no la emisión.';

describe('la sugerencia de una emisión sin confirmar', () => {
  it.each(WSFE)('%s: dice cómo leer cada resultado de la verificación', (shortcut, arcaType) => {
    expect(wsfe(shortcut, arcaType).suggestion).toBe(
      `Puede haberse emitido igual. Antes de reintentar, verificá con \`arcli consultar ${shortcut} 42 --pv 3 --testing\`. ${COMPARE}`,
    );
  });

  // `ultimos` puede no mostrar el número y, sin el entorno, se consulta el de la config: los dos terminan en un duplicado.
  it.each(
    WSFE.flatMap(([shortcut, arcaType]) =>
      (['testing', 'produccion'] as const).map((env) => [shortcut, env, arcaType] as const),
    ),
  )('%s en %s: el comando lleva tipo, número, punto de venta y entorno', (shortcut, environment, arcaType) => {
    const error = wsfe(shortcut, arcaType, environment);

    expect(error.verifyCommand).toBe(`arcli consultar ${shortcut} 42 --pv 3 --${environment}`);
    expect(error.suggestion).toContain(`\`${error.verifyCommand}\``);
    expect(batch(error).message).toContain(`\`${error.verifyCommand}\``);
  });

  it('la E no cambia: su número y su solicitud ya la protegen', () => {
    expect(wsfex().suggestion).toBe(
      'Puede haberse emitido igual. Verificalo con `arcli consultar fe 42 --pv 3 --testing`: si figura, ya está emitido. Si reintentás, usá el mismo número y la misma solicitud (`--numero 42 --id-solicitud 9 --pv 3 --testing`): si ya se había emitido, ARCA no lo autoriza dos veces.',
    );
  });
});

describe('el aviso del lote con uno sin confirmar', () => {
  it('dice lo mismo que un comprobante solo', () => {
    const error = batch(wsfe('fc', 11));

    expect(error.message).toContain(
      'El #2 puede haberse emitido: verificalo con `arcli consultar fc 42 --pv 3 --testing` antes de reintentarlo.',
    );
    expect(error.suggestion).toBe(
      `Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Verificá el #2 antes de reintentarlo. ${COMPARE} Después reintentá únicamente los que quedaron sin procesar.`,
    );
  });

  it('en la E no cambia', () => {
    expect(batch(wsfex()).suggestion).toBe(
      'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Verificá el #2 antes de reintentarlo. Después reintentá únicamente los que quedaron sin procesar.',
    );
  });
});
