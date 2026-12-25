import { describe, expect, it } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { BatchEmissionError } from '../batch.errors';
import { EmissionUncertainError } from '../emission.errors';
import { ReusedRequestIdError } from '../emission-failure';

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

  it('la E: su número y su solicitud ya la protegen', () => {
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

  it('en la E, sin comparar', () => {
    expect(batch(wsfex()).suggestion).toBe(
      'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Verificá el #2 antes de reintentarlo. Después reintentá únicamente los que quedaron sin procesar.',
    );
  });
});

describe('si quedó en la cola de pendientes', () => {
  const PENDING_ID = '3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10';
  const sentAs = (shortcut: string, arcaType: number) => ({
    arcaType,
    cause: CAUSE,
    environment: 'testing' as const,
    pointOfSale: 3,
    shortcut,
    voucherNumber: 42,
  });
  const FE = { ...sentAs('fe', 19), requestId: 9 };
  const QUEUED =
    'entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 3f0c1f5e --testing` lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con `--json` o sin terminal, solo se emite si sumás `--emitir`).';

  it.each([
    ...WSFE.map(([shortcut, arcaType]) => [shortcut, sentAs(shortcut, arcaType)] as const),
    ...(['fe', 'nde', 'nce'] as const).map((shortcut) => [shortcut, { ...FE, shortcut }] as const),
    // Reintentarlo por su id lo manda con otro ID de solicitud (pending-retry.request-id.test.ts).
    ['fe con un ID de solicitud usado', { ...FE, cause: new ReusedRequestIdError('ya autorizado') }] as const,
  ])('%s: manda a reintentarlo por su id, y nada más', (_name, sent) => {
    const error = new EmissionUncertainError({ ...sent, pendingId: PENDING_ID });

    expect(error.suggestion).toBe(`Puede haberse emitido igual. Quedó ${QUEUED}`);
    expect(error.screenNote).toBeUndefined();
  });

  it('en producción, el comando lleva ese entorno', () => {
    const sent = { ...sentAs('fc', 11), environment: 'produccion' as const };

    expect(new EmissionUncertainError({ ...sent, pendingId: PENDING_ID }).suggestion).toContain(
      '`arcli pendientes reintentar 3f0c1f5e --produccion`',
    );
  });

  // Uno dudoso no se vuelve a consultar ni se ofrece emitir: el comando muestra los dos y dice cómo seguir.
  it('si en su número hay uno que puede ser el mismo, no promete buscarlo ni emitirlo', () => {
    const error = new EmissionUncertainError({ ...sentAs('fc', 11), finding: 'dudoso', pendingId: PENDING_ID });

    expect(error.suggestion).toBe(
      'Puede haberse emitido igual. Quedó entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 3f0c1f5e --testing` ves el que tiene ARCA, para compararlo con el tuyo, y cómo seguir.',
    );
  });

  it.each([
    ['fc', sentAs('fc', 11), wsfe('fc', 11)],
    ['fe', FE, wsfex()],
  ])('%s: si no se pudo guardar, sigue la de consultar y la pantalla lo dice', (_name, sent, today) => {
    const error = new EmissionUncertainError({ ...sent, pendingId: false });

    expect(error.suggestion).toBe(today.suggestion);
    expect(batch(error).suggestion).toBe(batch(today).suggestion);
    expect(error.screenNote).toBe(
      'Además, no se pudo guardar entre los comprobantes pendientes de esta computadora: anotá su número.',
    );
    expect(batch(error).screenNote).toBe(error.screenNote);
  });

  it.each([
    ['fc', sentAs('fc', 11)],
    ['fe', FE],
  ])('el lote cortado (%s): lo mismo, con su lugar, y el mensaje no lo repite', (_name, sent) => {
    const error = batch(new EmissionUncertainError({ ...sent, pendingId: PENDING_ID }));

    expect(error.message).toMatch(/\nEl #2 puede haberse emitido\.$/);
    expect(error.suggestion).toBe(
      `Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. El #2 quedó ${QUEUED} Después reintentá únicamente los que quedaron sin procesar.`,
    );
    expect(error.screenNote).toBeUndefined();
  });
});
