import { describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/billing/voucher-kind-map';
import { EXPORT_VOUCHER_KINDS, isExportNote } from '../../../modules/export/export.kinds';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import { arca, arcaIsDown, rows, run, seen, writeConfig } from './pendientes.fixture';
import {
  errorOf,
  expectFailed,
  FC,
  FE,
  inputFile,
  LEAVE,
  NCE,
  unsent,
  useUnsentCommands,
} from './pending-unsent.fixture';

/**
 * La entrada que queda de uno que no se llegó a mandar es un JSON de `--cargar`: cargarla dos días después, con otra
 * config, manda a ARCA la misma solicitud que se habría mandado ese día, con su fecha. Es el mismo contrato que
 * pending-input.round-trip.test.ts fija para los que sí se mandaron; acá ARCA no contestó, así que lo que solo ella sabe
 * (la cotización, el número) no está y se pide al volver a usarla.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useUnsentCommands();

const CLIENT_CUIT = 30709965812;
const CBU = '0110599520000012345678';
const DAY = 24 * 60 * 60 * 1000;
const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
const CONFIG = {
  alicuotaPorDefecto: '21',
  cbu: CBU,
  conceptoPorDefecto: 'servicios',
  condicionVenta: 'contado',
  monedaPorDefecto: 'PES',
};
/** Otra config: si la entrada no lo dijera todo, la solicitud saldría distinta. */
const OTHER_CONFIG = {
  alicuotaPorDefecto: '10.5',
  cbu: undefined,
  conceptoPorDefecto: 'productos',
  condicionVenta: 'cheque',
  exportacion: {},
  monedaPorDefecto: 'DOL',
  puntoVentaPorDefecto: 9,
};

/** Lo último que ARCA recibió para emitir, sin el ticket ni el número, que en A, B y C avanza con cada emisión. */
function sentRequest(): string {
  const body = arca()
    .requests.filter(({ operation }) => EMISSIONS.includes(operation))
    .at(-1)?.body;

  return (body ?? '')
    .replace(/<(\/?)\w+:/g, '<$1')
    .replace(/<Auth>.*?<\/Auth>/s, '')
    .replace(/<(CbteDesde|CbteHasta)>\d+<\/\1>/g, '');
}

async function emit(args: readonly string[]): Promise<string> {
  const { code, stderr } = await run(...args, '--emitir', '--json');

  expect(code, stderr).toBe(0);

  return sentRequest();
}

/**
 * Deja `args` pendiente con ARCA caída y lo compara con lo que se manda ese día con ARCA andando. `between`, lo que
 * cambia antes de volver a cargarla. Devuelve la entrada guardada.
 */
async function expectRoundTrip(
  args: readonly string[],
  {
    between,
    down = ['loginCms'],
    onReload = (request) => request,
  }: {
    readonly between?: () => Promise<void>;
    readonly down?: readonly string[];
    /** Lo que tiene que cambiar por mandarla otro día. */
    readonly onReload?: (request: string) => string;
  } = {},
) {
  arcaIsDown(down);

  const left = await run(...args, '--emitir', '--json', LEAVE);

  expect(unsent(), left.stderr).toHaveLength(1);

  const [{ entrada } = {}] = unsent();

  arcaIsDown([]);

  const expected = await emit(args);
  const [sameDay] = rows().filter(({ origen }) => origen === 'emision');

  await between?.();
  writeConfig(OTHER_CONFIG);
  vi.setSystemTime(Date.now() + 2 * DAY);

  expect(await emit([args[0] ?? '', '--cargar', inputFile(entrada)])).toBe(onReload(expected));

  // Lo que ARCA no recibe y va en el PDF: la condición de venta, la descripción y el receptor. El cliente guardado no: van sus datos.
  expect(rows().at(-1)?.contexto ?? {}).toEqual({ ...sameDay?.contexto, clienteId: undefined });

  return entrada;
}

/** El comprobante 12 que ajustan las notas: sin él, ARCA no puede decir su fecha. */
function keepAssociated(isElectronicCredit: boolean, letter: string): void {
  arca().keep('FECAESolicitar', 12, {
    CbteDesde: 12,
    CbteFch: '20261105',
    CodAutorizacion: '75123456789000',
    Concepto: 2,
    DocNro: isElectronicCredit || letter === 'a' ? CLIENT_CUIT : 0,
    DocTipo: isElectronicCredit || letter === 'a' ? 80 : 99,
    FchVto: '20261115',
    ImpIVA: 0,
    ImpNeto: 5_000_000,
    ImpOpEx: 0,
    ImpTotConc: 0,
    ImpTotal: 5_000_000,
    ImpTrib: 0,
    MonCotiz: 1,
    MonId: 'PES',
    Resultado: 'A',
  });
}

/** La factura E 1 que ajustan sus notas. Salió con otra actividad que la de la config (620100). */
const ASSOCIATED_ACTIVITY = 620900;

function keepExportInvoice(): void {
  arca().keep('FEXAuthorize', 1, {
    Actividades: { Actividad: { Id: ASSOCIATED_ACTIVITY } },
    Cae: '75123456789001',
    Cbte_nro: 1,
    Cbte_tipo: 19,
    Cliente: 'ACME LLC',
    Cuit_pais_cliente: 55000002126,
    Domicilio_cliente: '123 Main St',
    Dst_cmp: 212,
    Fecha_cbte: '20261030',
    Forma_pago: 'Transferencia Internacional',
    Idioma_cbte: 1,
    Imp_total: 1500,
    Moneda_Id: 'PES',
    Moneda_ctz: 1,
    Punto_vta: 3,
    Resultado: 'A',
    Tipo_expo: 2,
  });
}

describe('cada familia', () => {
  it.each(Object.values(VOUCHER_KIND_MAP).map((kind) => [kind.shortcut, kind] as const))('%s', async (_name, kind) => {
    writeConfig(CONFIG);
    keepAssociated(kind.isElectronicCredit, kind.letter);

    // Las notas FCE no salen sin la fecha del asociado, que con ARCA caída no se puede consultar: va escrita.
    const associatedDate = kind.isElectronicCredit && kind.family.startsWith('nota') ? ['--afecha', '05/11/2026'] : [];

    await expectRoundTrip([...argsForKind(kind, CLIENT_CUIT), ...associatedDate], {
      // Una FCE no puede vencer antes del día en que se manda (10164): sin vencimiento escrito, se corre.
      onReload: (request) =>
        kind.isElectronicCredit && kind.family.startsWith('factura')
          ? request.replace('<FchVtoPago>20261118<', '<FchVtoPago>20261120<')
          : request,
    });
  });

  it.each(EXPORT_VOUCHER_KINDS.map((kind) => [kind.shortcut, kind] as const))('%s', async (shortcut, kind) => {
    writeConfig(CONFIG);
    keepExportInvoice();

    await expectRoundTrip([shortcut, ...(isExportNote(kind) ? NCE : FE).slice(1)]);
  });
});

describe('la actividad de una nota E es la de su asociado, no la de la config', () => {
  it.each<[string, readonly string[], readonly string[], number | undefined]>([
    ['sin leer el asociado, no va: se resuelve al emitirla', NCE, ['loginCms'], undefined],
    ['con el asociado leído, la suya', NCE, ['FEXGetLast_CMP'], ASSOCIATED_ACTIVITY],
    ['la escrita gana', [...NCE, '--actividad', '620100'], ['loginCms'], 620100],
  ])('%s', async (_name, args, down, actividad) => {
    writeConfig(CONFIG);
    keepExportInvoice();

    const entrada = await expectRoundTrip(args, { down });

    expect((entrada as { actividad?: number }).actividad).toBe(actividad);
    expect(sentRequest()).toContain(`<Id>${actividad ?? ASSOCIATED_ACTIVITY}</Id>`);
  });
});

describe('una E con --cliente lleva el ID impositivo y el CUIT del país', () => {
  const saveClient = async () => {
    const { code, stderr } = await run(
      ...['clientes', 'agregar', '--nombre', 'ACME LLC', '--alias', 'acme', '--domicilio', '123 Main St'],
      ...['--pais-destino', '212', '--cuit-pais', '55000002126', '--id-impositivo', 'US-12', '--json'],
    );

    expect(code, stderr).toBe(0);
  };
  const BY_CLIENT = ['fe', '--cliente', 'acme', '--item', 'Consultoría|1|1500', '--moneda', 'PES'];
  const BY_NAME = [...BY_CLIENT, '--pais-destino', 'Estados Unidos'];

  it.each<[string, readonly string[], readonly string[]]>([
    ['solo con --cliente', BY_CLIENT, ['loginCms']],
    ['con el país por código', [...BY_CLIENT, '--pais-destino', '212'], ['loginCms']],
    ['con el país por nombre, ya resuelto', BY_NAME, ['FEXGetLast_CMP']],
  ])('%s', async (_name, args, down) => {
    writeConfig(CONFIG);
    await saveClient();

    expect(await expectRoundTrip(args, { down })).toMatchObject({ cuitPais: 55000002126, idImpositivo: 'US-12' });
    expect(sentRequest()).toContain('<Id_impositivo>US-12</Id_impositivo>');
  });

  it.each(['loginCms', 'FEXGetPARAM_DST_pais'])(
    'con el país por nombre sin resolver (%s) no queda, y el error dice cómo dejarlo',
    async (operation) => {
      await saveClient();
      arcaIsDown([operation]);

      const without = await run(...BY_NAME, '--emitir', '--json');
      const after = await run(...BY_NAME, '--emitir', '--json', LEAVE);
      const [before, now] = [errorOf(without), errorOf(after)];

      expectFailed(after);
      expect(rows()).toEqual([]);
      expect(now).toEqual({ ...before, sugerencia: expect.stringMatching(/No quedó pendiente: .*país.*código.*212/) });

      const onScreen = await run(...BY_NAME, '--emitir', LEAVE);

      expect(seen(onScreen)).toMatch(/socket hang up.*No quedó pendiente: .*país.*código.*212/s);
      expect(rows()).toEqual([]);
    },
  );
});

describe('con más datos', () => {
  it('la fecha queda fija en la de ese día, también sin escribirla', async () => {
    writeConfig(CONFIG);

    expect(await expectRoundTrip(FC)).toMatchObject({
      fechaComprobante: expect.stringMatching(/18.?11.?2026|2026.?11.?18/),
    });
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ['fc en dólares con la cotización oficial', [...FC, '--moneda', 'DOL'], ['FEParamGetCotizacion']],
    ['fc en dólares, misma moneda', [...FC, '--moneda', 'DOL', '--misma-moneda'], ['FEParamGetCotizacion']],
  ])('%s: la que no se pudo consultar no se inventa', async (_name, args, down) => {
    writeConfig(CONFIG);

    expect(await expectRoundTrip(args, { down })).not.toHaveProperty('cotizacionMoneda');
  });

  it('una cotización escrita queda', async () => {
    writeConfig(CONFIG);

    expect(await expectRoundTrip([...FC, '--moneda', 'DOL', '--cm', '1400,5'])).toMatchObject({
      codigoMoneda: 'DOL',
    });
  });

  it('una E con varios datos y sin el número ni el Id, que no se pudieron pedir', async () => {
    writeConfig(CONFIG);

    const entrada = await expectRoundTrip([
      ...FE.slice(0, -2),
      ...['--moneda', 'DOL', '--cm', '1450', '--id-impositivo', 'US-1', '--idioma', '1', '--forma-pago', 'Contado'],
      ...['--observaciones', 'Frágil', '--obs-comerciales', 'Lote 3', '--fecha-pago', '30/11/2026'],
    ]);

    expect(entrada).not.toHaveProperty('numero');
    expect(entrada).not.toHaveProperty('idSolicitud');
  });

  it('lo que solo va en el PDF', async () => {
    writeConfig(CONFIG);

    expect(
      await expectRoundTrip([
        ...[...FC, '--descripcion', 'Clases', '--receptor-nombre', 'Ana Ficticia'],
        ...['--receptor-domicilio', 'Calle 1', '--condicion-venta', 'cuenta corriente'],
      ]),
    ).toMatchObject({ descripcion: 'Clases', receptorDomicilio: 'Calle 1', receptorNombre: 'Ana Ficticia' });
  });

  it('con --cliente quedan sus datos, aunque después cambie', async () => {
    const mustRun = async (...args: readonly string[]) => {
      const { code, stderr } = await run(...args);

      expect(code, stderr).toBe(0);
    };

    writeConfig(CONFIG);
    await mustRun(
      ...['clientes', 'agregar', '--cuit', String(CLIENT_CUIT), '--nombre', 'Distribuidora Ficticia SRL'],
      ...['--alias', 'ficticia', '--ir-ri', '--sin-padron', '--json'],
    );

    const entrada = await expectRoundTrip(['fa', '-m', '1210', '--cs', '--cliente', 'ficticia'], {
      between: () => mustRun('clientes', 'editar', 'ficticia', '--nombre', 'Otra Ficticia SA', '--ir-rm', '--json'),
    });

    expect(entrada).not.toHaveProperty('cliente');
    expect(entrada).toMatchObject({ receptorNombre: 'Distribuidora Ficticia SRL' });
  });
});
