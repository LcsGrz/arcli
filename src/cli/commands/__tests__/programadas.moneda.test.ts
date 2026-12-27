import { beforeEach, describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { type SaleRequest, scheduledFingerprint } from '../../../modules/pending/pending-request';
import { soapAnswer } from '../../../testing/arca-server';
import { FEX_OK, readTag } from '../../../testing/arca-soap';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import { arca, arcaIsDown, queue, rows, run, seen } from './pendientes.fixture';
import { arcaLedger, emissions, FE, person, useRetryCommand } from './pendientes.reintentar.fixture';
import { CLIENT_CUIT, keepAssociated, NCE } from './pending-unsent.fixture';
import { correr, type Json, jsonOf, outcomes, programada, programar } from './programadas.fixture';

/**
 * Programado una sola vez en moneda extranjera. Donde ARCA exige su cotización (una E de servicios, o `--misma-moneda`) va
 * la de ese día; en lo demás, la escrita. El ARCA falso rechaza cualquier otra (`ArcaLedger.quote`). Hoy es el 18/11/2026.
 */
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useRetryCommand();

const DAY = '20/11/2026';
/** La del día hábil anterior a hoy, la de referencia, y la del anterior al día en que sale. */
const RATES = { 20261117: 1450, 20261118: 1455, 20261119: 1500, 20261120: 1510 } as const;
const REFERENCE = 1450;
const OF_THE_DAY = 1500;

/** Una E sin moneda ni cotización: va en dólares. */
const E = FE.slice(0, FE.indexOf('--moneda'));
const SERVICES = [...E, '--tipo-expo', '2'];
const GOODS = [...E, '--tipo-expo', '1', '--incoterm', 'FOB'];
const SAME_CURRENCY = ['--moneda', 'DOL', '--misma-moneda'];
const B = ['fb', '-m', '1000', '--cs', '--cfinal'];
const RATE = ['--cotizacion-moneda', String(REFERENCE)];

const goesOut = (day = 20) => vi.setSystemTime(new Date(Date.UTC(2026, 10, day, 15)));
const plain = (text: string) => stripAnsi(text).replace(/[│┃╏\s]+/g, ' ');
const sentRates = () => emissions().map(({ body }) => Number(readTag(body, 'MonCotiz') || readTag(body, 'Moneda_ctz')));
const editar = (id: string, ...args: readonly string[]) =>
  run('programadas', 'editar', id, ...args, '--emitir', '--json');
const edited = async (id: string, ...args: readonly string[]): Promise<Json> => {
  const result = await editar(id, ...args);

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
};
const written = () => rows()[0]!.entrada!.cotizacionMoneda;

beforeEach(() => arcaLedger().quote(RATES));

const ARCA_DECIDES: ReadonlyArray<readonly [name: string, args: readonly string[]]> = [
  ['E de servicios', SERVICES],
  ['E de servicios con --misma-moneda', [...SERVICES, '--misma-moneda']],
  ['E de bienes con --misma-moneda', [...GOODS, '--misma-moneda']],
  // Todos los de A, B y C: facturas, notas, FCE y recibos.
  ...Object.values(VOUCHER_KIND_MAP).map(
    (kind) =>
      [
        `${kind.displayName} (${kind.arcaType})`,
        // Con menos, un consumidor final no se identifica.
        [...argsForKind(kind, Number(CLIENT_CUIT)).map((arg) => (arg === '1000000' ? '1000' : arg)), ...SAME_CURRENCY],
      ] as const,
  ),
];

describe('donde ARCA exige su cotización', () => {
  it.each(ARCA_DECIDES)('%s: se programa sin escribirla y sale con la de ese día', async (name, args) => {
    keepAssociated(name.includes('electrónica'), name.includes(' A ') ? 'a' : 'b', 12, {
      MonCotiz: 1400,
      MonId: 'DOL',
    });
    const saved = await programada(args, DAY);

    expect(written()).toBeUndefined();
    expect((saved.avisos as readonly string[]).join(' ')).toContain(
      'La cotización de la vista previa (1.450) es la de hoy, de referencia: ese día va la oficial de ARCA.',
    );
    goesOut();

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['emitido']);
    expect(code).toBe(0);
    expect(sentRates()).toEqual([OF_THE_DAY]);
  });

  it('se dice antes del sí, y al verlo', async () => {
    const questions = person({ emit: true });
    const shown = plain(seen(await run(...SERVICES, '--programar', DAY, '--testing')));
    const text = /El total es en dólares .*: ese día va la cotización oficial de ARCA/;

    expect(plain(questions[0]!.shown)).toMatch(text);
    expect(shown).not.toMatch(/--cm\b|--cotizacion-moneda/);
    expect(plain(seen(await run('programadas')))).toMatch(text);
    expect(plain(seen(await run('programadas', 'ver', rows()[0]!.id)))).toMatch(text);
  });

  it.each([
    ['en servicios', [...SERVICES, ...RATE], [], /servicios.*ARCA exige su cotización.*2053/],
    ['en servicios, todos los meses', [...SERVICES, ...RATE], ['--repetir', 'mensual'], /servicios.*2053/],
  ])('escribirla %s es un error, aunque sea la de hoy', async (_name, args, more, message) => {
    const result = await programar(args, DAY, ...more);

    expect(result.code).toBe(1);
    expect(plain(seen(result))).toMatch(message);
    expect(plain(seen(result))).toMatch(/Sacá `--cotizacion-moneda`/);
    expect(rows()).toEqual([]);
  });

  it('si ARCA no contesta la cotización, no sale con la de referencia', async () => {
    await programada(SERVICES, DAY);
    goesOut();
    arcaIsDown(['FEXGetPARAM_MON_CON_COTIZACION']);

    expect(outcomes((await correr()).json)).toEqual(['sin-emitir: arca-no-contesta']);
    expect(emissions()).toEqual([]);
  });

  it('rechazada por la cotización, al reintentarla va la de ese momento', async () => {
    const { id } = await programada(SERVICES, DAY);

    goesOut();
    // La consulta contesta una vieja y ARCA la rechaza.
    arca().respond((operation) =>
      operation === 'FEXGetPARAM_MON_CON_COTIZACION'
        ? {
            cuerpo: soapAnswer(
              operation,
              `<${operation}Result><FEXResultGet><ClsFEXResponse_Mon_CON_Cotizacion><Mon_Id>DOL</Mon_Id><Mon_ctz>1450</Mon_ctz><Fecha_ctz>17/11/2026</Fecha_ctz></ClsFEXResponse_Mon_CON_Cotizacion></FEXResultGet>${FEX_OK}</${operation}Result>`,
            ),
            estado: 200,
          }
        : undefined,
    );
    expect(outcomes((await correr()).json)).toEqual(['sin-emitir: rechazado']);
    arca().respond(() => undefined);
    await run('pendientes', 'reintentar', id as string, '--emitir', '--testing', '--json');

    expect(sentRates()).toEqual([REFERENCE, OF_THE_DAY]);
  });

  it('una de servicios guardada con la cotización escrita sale con la de ese día', async () => {
    const { id, vistaPrevia } = await programada(SERVICES, DAY);
    const pending = (await queue().find(id as string))!;
    const { atajo, puntoVenta, receptor, servicio, tipo, fecha, moneda, totalCentavos } = pending;
    const nuevo = { atajo, fecha, moneda, puntoVenta, receptor, servicio, tipo, totalCentavos };
    const programadaBefore = pending.contexto!.programada!;

    // Como la guardaba ARCLI: con la escrita, también en la huella.
    await queue().record(pending, {
      hecho: 'editado',
      nuevo: {
        ...nuevo,
        contexto: {
          ...pending.contexto,
          programada: {
            ...programadaBefore,
            huella: scheduledFingerprint((vistaPrevia as Json).solicitud as SaleRequest, {
              hasPricesOfTheDay: false,
              officialRate: false,
              repeats: false,
            }),
          },
        },
        entrada: { ...pending.entrada, cotizacionMoneda: REFERENCE },
        origen: 'cola',
      },
    });
    expect(written()).toBe(REFERENCE);
    expect(plain(seen(await run('programadas', 'ver', id as string)))).toMatch(/ese día va la cotización oficial/);
    goesOut();

    expect(outcomes((await correr()).json)).toEqual(['emitido']);
    expect(sentRates()).toEqual([OF_THE_DAY]);
  });
});

describe('una nota E', () => {
  /** Ajusta la factura E 1 en dólares, a 1.400. */
  const keepInvoice = (exportType: number) =>
    arca().keep('FEXAuthorize', 1, {
      ...{ Cae: '75123456789001', Cbte_nro: 1, Cbte_tipo: 19, Fecha_cbte: '20261030', Punto_vta: 3, Resultado: 'A' },
      ...{ Cliente: 'ACME LLC', Cuit_pais_cliente: 55_000_002_126, Domicilio_cliente: '123 Main St', Dst_cmp: 212 },
      ...{ Forma_pago: 'Transferencia', Idioma_cbte: 1, Imp_total: 1500, Moneda_ctz: 1400, Moneda_Id: 'DOL' },
      ...{ Actividades: { Actividad: { Id: 620_100 } }, Incoterms: 'FOB', Tipo_expo: exportType },
    });

  it.each([
    ['sin escribir el tipo', []],
    ['con el tipo escrito', ['--tipo-expo', '2']],
  ])('de servicios, %s: se programa sin la cotización y va la de su asociado', async (_name, more) => {
    keepInvoice(2);

    const saved = await programada([...NCE, ...more], DAY);

    expect(written()).toBeUndefined();
    expect(JSON.stringify(saved.avisos)).not.toMatch(/oficial|de referencia/);
    expect(plain(seen(await run('programadas')))).not.toMatch(/oficial/);
    goesOut();
    arcaLedger().quote({ 20261117: 1400 });

    expect(outcomes((await correr()).json)).toEqual(['emitido']);
    expect(sentRates()).toEqual([1400]);
  });

  it('de otros, sin escribir el tipo: hay que escribirla', async () => {
    keepInvoice(4);

    const result = await programar(NCE, DAY);

    expect(result.code).toBe(1);
    expect(plain(seen(result))).toMatch(/hay que escribir la cotización/);
    expect(rows()).toEqual([]);
  });
});

describe('donde se puede elegir', () => {
  it.each([
    ['B cobrada en pesos', [...B, '--moneda', 'DOL']],
    ['E de bienes', GOODS],
    ['E de otros', [...E, '--tipo-expo', '4']],
  ])('%s: hay que escribirla, y va la escrita', async (_name, args) => {
    const result = await programar(args, DAY);

    expect(result.code).toBe(1);
    expect(plain(seen(result))).toMatch(/hay que escribir la cotización/);

    const saved = await programada([...args, ...RATE], DAY);

    expect(written()).toBe(REFERENCE);
    expect(JSON.stringify(saved.avisos)).not.toMatch(/de referencia/);
    goesOut();
    arcaLedger().quote({ 20261117: REFERENCE });
    await correr();
    expect(sentRates()).toEqual([REFERENCE]);
  });
});

describe('al editar', () => {
  it.each([
    ['E de servicios', SERVICES],
    ['B con --misma-moneda', [...B, ...SAME_CURRENCY]],
  ])('%s: deja de repetirse sin pedir la cotización', async (_name, args) => {
    const { id } = await programada(args, DAY, '--repetir', 'mensual');

    await edited(id as string, '--sin-repetir');
    goesOut();
    await correr();

    expect(sentRates()).toEqual([OF_THE_DAY]);
    expect(rows()).toHaveLength(1);
  });

  it('a servicios, la escrita se saca y se dice', async () => {
    const { id } = await programada([...E, '--tipo-expo', '4', ...RATE], DAY);
    const { cambios } = await edited(id as string, '--tipo-expo', '2');

    expect(cambios).toContainEqual({ ahora: null, antes: REFERENCE, dato: 'cotizacionMoneda' });
    expect(written()).toBeUndefined();
  });

  it('de servicios a otros hay que escribirla', async () => {
    const { id } = await programada(SERVICES, DAY);

    expect((await editar(id as string, '--tipo-expo', '4')).stderr).toMatch(/hay que escribir la cotización/);
    await edited(id as string, '--tipo-expo', '4', ...RATE);
    expect(written()).toBe(REFERENCE);
  });

  it('escribirla en servicios es un error, y no cambia nada', async () => {
    const { id } = await programada(SERVICES, DAY);
    const before = rows();

    expect((await editar(id as string, ...RATE)).stderr).toMatch(/servicios.*2053/);
    expect(rows()).toEqual(before);
  });
});
