import { describe, expect, it, vi } from 'vitest';

import type { ScheduledData } from '../../../modules/pending/pending-store';
import { readTag } from '../../../testing/arca-soap';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';

import { arca, arcaIsDown, EXPIRED, location, queue, rows, run, seen, writeConfig } from './pendientes.fixture';
import {
  arcaLedger,
  arcaRejects,
  authorized,
  emissions,
  FC,
  FE,
  NCC,
  NEXT,
  person,
  useRetryCommand,
} from './pendientes.reintentar.fixture';
import {
  addOtherIssuer,
  correr,
  type Json,
  jsonOf,
  lastSent,
  lista,
  OTHER_CUIT,
  outcomes,
  programar,
} from './programadas.fixture';

/**
 * `--repetir mensual`: el programa entero, con una base de verdad y el ARCA falso. Lo que no puede pasar: dos en el mismo
 * mes, una serie que se corta sin decirlo, o una distinta de la que se aprobó. Hoy es el miércoles 18/11/2026.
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

const NUMBER_QUERIES = ['FECompUltimoAutorizado', 'FEXGetLast_CMP'];
const CLIENT = ['--cuit', '30712345671', '--iva-receptor', 'responsable-inscripto'] as const;
/** Una Factura C a un CUIT: con el receptor identificado, una venta igual frena. */
const TO_CLIENT = ['fc', '-m', '1000', '--cs', ...CLIENT] as const;
/** `FE` sin su moneda ni su cotización: va en dólares. */
const FE_WITHOUT_CURRENCY = FE.filter(
  (_, index) => ![FE[index], FE[index - 1]].some((flag) => flag === '--moneda' || flag === '--cotizacion-moneda'),
);
const ENERO = ['--sd', '1/1/2027', '--sh', '31/1/2027', '--vto', '10/2/2027'] as const;

/** El mediodía de `dd/mm/aaaa`. */
const el = (date: string) => {
  const [day, month, year] = date.split('/').map(Number);

  vi.setSystemTime(new Date(Date.UTC(year!, month! - 1, day, 15)));
};
const mensual = async (args: readonly string[], date: string, ...more: readonly string[]): Promise<Json> => {
  const result = await programar(args, date, '--repetir', 'mensual', '--json', ...more);

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
};
/** Las cuatro fechas con que ARCA recibió cada una: comprobante, servicio desde y hasta, y vencimiento. */
const sentDates = () =>
  emissions().map(({ body }) =>
    ['CbteFch', 'FchServDesde', 'FchServHasta', 'FchVtoPago'].map((tag) => readTag(body, tag)),
  );
/** Cada fila, con el día en que tenía que salir. */
const months = (all: readonly PendingRow[] = rows()) =>
  all.map(({ contexto, estado, motivo }) => [
    (contexto!.programada as ScheduledData).para,
    motivo ? `${estado} (${motivo})` : estado,
  ]);
const waiting = async () => (await lista()).filter(({ estado }) => estado === 'programado');
/** Lo que se dice de una serie que sigue: cuándo es el próximo, y el comando exacto que la corta. */
const goesOn = async (date: string) => {
  const [next] = await waiting();

  return new RegExp(
    `Se sigue repitiendo todos los meses: el próximo es del ${date}.*arcli programadas cancelar ${String(next!.id).slice(0, 8)}`,
  );
};

describe('las fechas de cada mes', () => {
  it.each([
    ['escritas', ENERO],
    ['contadas desde ese día', ['--sd', 'mes-actual', '--sh', 'mes-actual', '--vto', '+10']],
  ])('del 31/1: febrero, marzo y abril, con el período y el vencimiento corridos, %s', async (_name, dates) => {
    await mensual([...FC, ...dates], '31/1/2027');

    for (const date of ['31/1/2027', '28/2/2027', '31/3/2027', '30/4/2027']) {
      el(date);

      const { code, json } = await correr();

      expect(json, date).toMatchObject({ emitidos: 1, fallas: [], sinEmitir: 0 });
      expect(code).toBe(0);
    }

    expect(sentDates()).toEqual([
      ['20270131', '20270101', '20270131', '20270210'],
      ['20270228', '20270201', '20270228', '20270310'],
      ['20270331', '20270301', '20270331', '20270410'],
      ['20270430', '20270401', '20270430', '20270510'],
    ]);
    expect((await waiting()).map(({ programadaPara }) => programadaPara)).toEqual(['2027-05-31']);
  });

  it('cambia el año, y el período del mes anterior sigue siendo el del mes anterior', async () => {
    const period = ['--sd', '1/11/2026', '--sh', '30/11/2026', '--vto', '25/12/2026'];

    await mensual([...FC, ...period], '15/12/2026');

    for (const date of ['15/12/2026', '15/1/2027', '15/2/2027', '15/3/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
    }

    expect(sentDates()).toEqual([
      ['20261215', '20261101', '20261130', '20261225'],
      ['20270115', '20261201', '20261231', '20270125'],
      ['20270215', '20270101', '20270131', '20270225'],
      ['20270315', '20270201', '20270228', '20270325'],
    ]);
  });

  it('un período a caballo de dos meses y sin vencimiento escrito', async () => {
    await mensual([...FC, '--sd', '16/12/2026', '--sh', '15/1/2027'], '15/1/2027');

    for (const date of ['15/1/2027', '15/2/2027']) {
      el(date);
      await correr();
    }

    expect(sentDates()).toEqual([
      ['20270115', '20261216', '20270115', '20270115'],
      ['20270215', '20270116', '20270215', '20270215'],
    ]);
  });

  it('dos días tarde sale con la fecha de ese día, y el mes que sigue vuelve al suyo', async () => {
    await mensual([...FC, '--sd', '1/1/2027', '--sh', '31/1/2027', '--vto', '20/1/2027'], '20/1/2027');

    for (const date of ['22/1/2027', '20/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
    }

    expect(sentDates()).toEqual([
      // El vencimiento no puede quedar antes que el comprobante.
      ['20270122', '20270101', '20270131', '20270122'],
      ['20270220', '20270201', '20270228', '20270220'],
    ]);
  });

  it('una E de servicios: la fecha de pago también', async () => {
    await mensual(
      [...FE_WITHOUT_CURRENCY, '--moneda', 'PES', '--tipo-expo', '2', '--fecha-pago', '10/2/2027'],
      '31/1/2027',
    );

    for (const date of ['31/1/2027', '28/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
    }

    expect(rows().flatMap(({ solicitud }) => (solicitud && 'Fecha_pago' in solicitud ? [solicitud] : []))).toEqual([
      expect.objectContaining({ Fecha_cbte: '20270131', Fecha_pago: '20270210' }),
      expect.objectContaining({ Fecha_cbte: '20270228', Fecha_pago: '20270310' }),
    ]);
  });
});

describe('una sola por mes', () => {
  it('corriendo muchas veces, y dos a la vez', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/1/2027');

    const { runScheduled } = await import('../scheduled-run.action');
    const { createProgram } = await import('../../program');
    const command = () =>
      createProgram()
        .commands.find((entry) => entry.name() === 'programadas')!
        .commands.find((entry) => entry.name() === 'correr')!;
    const spies = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write').mockReturnValue(true));

    await Promise.all([runScheduled(command()), runScheduled(command())]);
    spies.forEach((spy) => spy.mockRestore());
    await correr();
    await correr();

    expect(authorized()).toEqual([NEXT]);
    expect(months()).toEqual([
      ['2027-01-31', 'emitido'],
      ['2027-02-28', 'programado'],
    ]);

    el('27/2/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [] });
    expect(authorized()).toEqual([NEXT]);
  });

  it('la que sigue aparece recién cuando se manda la actual, y no antes', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/1/2027');

    const during: Record<string, unknown> = {};

    arca().respond((operation) => {
      // Lo que queda guardado si el proceso muere justo ahí.
      if (NUMBER_QUERIES.includes(operation) && emissions().length === 0) {
        during.asking = months();
      } else if (operation === 'FECAESolicitar') {
        during.sending = months();
      }

      return undefined;
    });
    await correr();

    expect(during).toEqual({
      asking: [['2027-01-31', 'programado']],
      sending: [
        ['2027-01-31', 'enviando'],
        ['2027-02-28', 'programado'],
      ],
    });
  });

  it('se cortó después de tocarle y antes de mandarla: no sale sola, y la de febrero sí', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');

    el('31/1/2027');
    await queue().record((await queue().find(id as string))!, { fecha: '2027-01-31', hecho: 'toca' });
    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [] });

    el('28/2/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(sentDates()).toEqual([['20270228', '20270201', '20270228', '20270310']]);
    expect(months()).toEqual([
      ['2027-01-31', 'sin-enviar'],
      ['2027-02-28', 'emitido'],
      ['2027-03-31', 'programado'],
    ]);
  });

  it('cancelarla mientras corre: o sale y sigue, o se corta, nunca las dos cosas', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');

    el('31/1/2027');

    const pending = (await queue().find(id as string))!;
    const { estado } = pending;
    const [released, cancelled] = await Promise.all([
      queue().record(pending, { fecha: '2027-01-31', hecho: 'toca' }),
      queue().record(pending, { hecho: 'descartado', visto: { estado } }),
    ]);

    expect([released.kind, cancelled.kind].filter((kind) => kind === 'done')).toHaveLength(1);
    expect(await waiting()).toHaveLength(released.kind === 'done' ? 1 : 0);
  });
});

describe('dos cuotas iguales no son la misma venta', () => {
  it('con el receptor identificado salen las dos', async () => {
    await mensual([...TO_CLIENT, ...ENERO], '31/1/2027');

    for (const date of ['31/1/2027', '28/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1, sinEmitir: 0 });
    }

    expect(authorized()).toEqual([NEXT, NEXT + 1]);
  });

  it('una sin confirmar no frena a la que sigue, y después se resuelve sola con la suya', async () => {
    const { id } = await mensual([...TO_CLIENT, ...ENERO], '31/1/2027');

    el('31/1/2027');
    // ARCA la autorizó, y se cortó antes de contestar.
    arca().respond((operation) => {
      if (operation === 'FECAESolicitar') {
        return { corta: (voucher) => voucher };
      }

      return operation === 'FECompConsultar' && emissions().length > 0 ? { corta: () => undefined } : undefined;
    });
    expect(outcomes((await correr()).json)).toEqual(['sin-emitir: sin-confirmar']);
    arca().respond(() => undefined);

    el('28/2/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(authorized()).toEqual([NEXT, NEXT + 1]);

    const retried = await run('pendientes', 'reintentar', id as string, '--emitir', '--testing', '--json');

    expect(jsonOf(retried)).toMatchObject({ emitidos: 0, yaEmitidos: 1 });
    expect(authorized()).toHaveLength(2);
  });

  it('una sin confirmar que no había llegado: la persona la manda después, y son dos', async () => {
    const { id } = await mensual([...TO_CLIENT, ...ENERO], '31/1/2027');

    el('31/1/2027');
    arca().respond((operation) =>
      operation === 'FECAESolicitar' || (operation === 'FECompConsultar' && emissions().length > 0)
        ? { corta: () => undefined }
        : undefined,
    );
    await correr();
    arca().respond(() => undefined);
    el('28/2/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    vi.setSystemTime(Date.now() + EXPIRED);

    // El número con que se había mandado la de enero lo tomó la de febrero: no se dan por la misma, y decide la persona.
    const retry = async (...more: readonly string[]) =>
      jsonOf(await run('pendientes', 'reintentar', id as string, ...more, '--testing', '--json'));

    expect(outcomes(await retry('--emitir'))).toEqual(['sin-emitir: dudoso']);
    expect(authorized()).toEqual([NEXT]);
    expect(await retry('--es-otra-venta', '--fecha', 'hoy', '--emitir')).toMatchObject({ emitidos: 1 });
    expect(authorized()).toEqual([NEXT, NEXT + 1]);
  });

  it('la misma venta hecha a mano entre medio frena la de ese mes, y la que sigue sale', async () => {
    await mensual([...TO_CLIENT, ...ENERO], '31/1/2027');
    el('31/1/2027');
    await correr();
    el('10/2/2027');

    const byHand = jsonOf(await run(...TO_CLIENT, '--emitir', '--testing', '--json'));

    expect(byHand.avisos.join(' ')).toMatch(/igual programada para el 28\/02\/2027.*se repite/);

    el('28/2/2027');

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: dudoso']);
    expect(code).toBe(1);
    expect(authorized()).toEqual([NEXT, NEXT + 1]);

    el('31/3/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1, sinEmitir: 0 });
    expect(authorized()).toHaveLength(3);
  });

  it('una hecha a mano antes de la primera no frena las que siguen', async () => {
    await run(...TO_CLIENT, '--emitir', '--testing', '--json');
    el('19/11/2026');
    await mensual([...TO_CLIENT, ...ENERO], '31/1/2027');

    for (const date of ['31/1/2027', '28/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
    }
  });
});

describe('la computadora apagada', () => {
  it('tres meses: tres pendientes con su motivo, ninguna emitida, y la próxima a futuro', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('10/4/2027');

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(Array(3).fill('sin-emitir: a-destiempo'));
    expect((json.resultados as readonly Json[]).map(({ mensaje }) => mensaje)).toEqual([
      expect.stringMatching(/31\/01\/2027.*otro mes/),
      expect.stringMatching(/28\/02\/2027.*otro mes/),
      expect.stringMatching(/31\/03\/2027.*otro mes/),
    ]);
    expect(code).toBe(1);
    expect(emissions()).toEqual([]);
    expect(months()).toEqual([
      ['2027-01-31', 'sin-enviar'],
      ['2027-02-28', 'sin-enviar'],
      ['2027-03-31', 'sin-enviar'],
      ['2027-04-30', 'programado'],
    ]);

    // Otra vuelta no crea ni emite nada.
    expect((await correr()).json).toMatchObject({ resultados: [] });
    expect(rows()).toHaveLength(4);

    el('30/4/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(sentDates()).toEqual([['20270430', '20270401', '20270430', '20270510']]);
  });

  it('se prende el día de una: esa sale en la misma vuelta', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/3/2027');

    const { json } = await correr();

    expect(outcomes(json).toSorted()).toEqual(['emitido', 'sin-emitir: a-destiempo', 'sin-emitir: a-destiempo']);
    expect(sentDates()).toEqual([['20270331', '20270301', '20270331', '20270410']]);
    expect(await waiting()).toMatchObject([{ programadaPara: '2027-04-30' }]);
  });

  it('una perdida, que manda la persona, conserva su período', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');

    el('15/2/2027');
    await correr();

    const args = ['pendientes', 'reintentar', id as string, '--fecha', 'hoy', '--emitir', '--testing', '--json'];

    expect(jsonOf(await run(...args))).toMatchObject({ emitidos: 1 });
    expect(sentDates()).toEqual([['20270215', '20270101', '20270131', '20270215']]);
  });
});

describe('sale lo que se aprobó', () => {
  it('con otra config, cada mes sale con lo que se vio', async () => {
    await mensual([...FC, ...ENERO, '--pv', '4'], '31/1/2027');
    writeConfig({ facturacion: { conceptoArca: 'productos' }, puntoVentaPorDefecto: 9 });

    for (const date of ['31/1/2027', '28/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
    }

    expect(arcaLedger().authorizations).toMatchObject([{ pointOfSale: 4 }, { pointOfSale: 4 }]);
    expect(lastSent()).toMatch(/Concepto\W+2\W/);
  });

  it.each([
    ['un mes no sale: ARCA la rechaza', () => arcaRejects(10_048), 'rechazado', 2],
    ['ARCA no contesta', () => arcaIsDown(NUMBER_QUERIES), 'arca-no-contesta', 1],
  ])('%s; dice por qué, y el mes que sigue vuelve a probar', async (_name, fail, reason, exitCode) => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/1/2027');
    await correr();
    el('28/2/2027');
    fail();

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual([`sin-emitir: ${reason}`]);
    expect(code).toBe(exitCode);
    expect((json.resultados as readonly Json[])[0]!.mensaje).toBeTruthy();
    arca().respond(() => undefined);
    el('31/3/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(sentDates().at(-1)).toEqual(['20270331', '20270301', '20270331', '20270410']);
  });

  it('un ítem guardado: el precio de cada mes, y si cambia de moneda no sale hasta que vuelva', async () => {
    const editar = (...args: readonly string[]) => run('items', 'editar', 'abono', ...args);
    const total = () => (rows().findLast(({ estado }) => estado === 'emitido')!.solicitud as never)['ImpTotal'];

    await run('items', 'agregar', 'Abono', '--precio', '1000', '--alias', 'abono');
    await mensual(['fc', '--item', '@abono|1', '--cs', '--cfinal', ...ENERO], '31/1/2027');
    el('31/1/2027');
    await correr();
    expect(total()).toBe(1000);

    await editar('--moneda', 'DOL', '--precio', '10');
    el('28/2/2027');

    const { json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: item-guardado']);
    expect((json.resultados as readonly Json[])[0]!.mensaje).toMatch(/otra moneda/);

    await editar('--moneda', 'PES', '--precio', '1500');
    el('31/3/2027');

    const march = await correr();

    expect(march.json).toMatchObject({ emitidos: 1 });
    // Contra el que se aprobó, no contra el de otro mes.
    expect(march.json.avisos.join(' ')).toMatch(/\$ 1\.500: .*\$ 1\.000/);
    expect(total()).toBe(1500);
  });

  it.each([
    ['el período', { servicioDesde: '02/02/2027' }],
    ['el vencimiento', { vencimientoPago: '11/03/2027' }],
    ['el importe', { montoTotal: 1001 }],
  ])('con %s distinto en lo guardado no sale', async (_name, change) => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/1/2027');
    await correr();
    el('28/2/2027');

    const [row] = await waiting();
    const pending = (await queue().find(row!.id as string))!;

    await queue().record(pending, {
      entrada: { ...pending.entrada, ...change },
      fecha: '2027-02-28',
      hecho: 'toca',
    });

    const result = await run('pendientes', 'reintentar', pending.id, '--emitir', '--testing', '--json');

    expect(result.stdout).toMatch(
      /ya no quedaría igual a lo que viste al programarlo: cancelá la serie y programala de/,
    );
    expect(authorized()).toEqual([NEXT]);
  });
});

describe('un mes que falla no corta la serie, y se dice', () => {
  it('ARCA rechaza enero, se descarta, y en cada paso se lee que sigue', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');
    const reintentar = () => run('pendientes', 'reintentar', id as string, '--emitir', '--testing');

    el('31/1/2027');
    arcaRejects(10_048);

    const { json } = await correr();
    const says = await goesOn('28/02/2027');

    expect((json.resultados as readonly Json[])[0]!.mensaje).toMatch(says);
    expect(seen(await reintentar())).toMatch(says);
    arca().respond(() => undefined);

    vi.setSystemTime(Date.now() + EXPIRED);

    const questions = person({ emit: true });
    const discarded = await run('pendientes', 'descartar', id as string, '--testing');

    expect(questions[0]!.shown.replace(/[│┃\s]+/g, ' ')).toMatch(says);
    expect(seen(discarded)).toMatch(says);
    // Sigue: en febrero sale, y no hay que cargarla otra vez.
    el('28/2/2027');
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
  });

  it('cancelada la serie, descartar el que falló no nombra otro; uno que no se repite, tampoco', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');
    const { id: once } = jsonOf(await programar(FC, '31/1/2027', '--json'));

    el('31/1/2027');
    arcaRejects(10_048);
    await correr();
    await run('programadas', 'cancelar', (await waiting())[0]!.id as string, '--confirmar');
    arca().respond(() => undefined);
    vi.setSystemTime(Date.now() + EXPIRED);

    for (const pending of [id, once]) {
      const discarded = await run('pendientes', 'descartar', pending as string, '--confirmar', '--testing');

      expect(discarded.code).toBe(0);
      expect(seen(discarded)).not.toMatch(/repit/);
    }
  });

  it('con meses perdidos y el de hoy emitido, el próximo es el que quedó programado', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/3/2027');

    const { json } = await correr();
    const says = await goesOn('30/04/2027');
    const failed = (json.resultados as readonly Json[]).filter(({ resultado }) => resultado === 'sin-emitir');

    expect(failed).toHaveLength(2);
    failed.forEach(({ mensaje }) => expect(mensaje).toMatch(says));
  });
});

describe('cancelar y sacar el CUIT', () => {
  it('cancelar corta la serie, lo dice antes, y las que salieron no cambian', async () => {
    await mensual([...FC, ...ENERO], '31/1/2027');
    el('31/1/2027');
    await correr();

    const [next] = await waiting();
    const questions = person({ emit: true });
    const cancelled = await run('programadas', 'cancelar', String(next!.id).slice(0, 8));

    expect(questions[0]!.shown).toMatch(/se repite todos los meses/i);
    expect(questions[0]!.shown).toMatch(/no sale ninguno más/);
    expect(seen(cancelled)).toMatch(/no sale ninguno más/);
    expect(await waiting()).toEqual([]);

    el('28/2/2027');
    expect((await correr()).json).toMatchObject({ resultados: [] });
    el('31/3/2027');
    expect((await correr()).json).toMatchObject({ resultados: [] });
    expect(authorized()).toEqual([NEXT]);
    expect(months()).toEqual([
      ['2027-01-31', 'emitido'],
      ['2027-02-28', 'descartado (persona)'],
    ]);
  });

  it('con el id de una que ya salió no corta nada, y dice cómo', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');

    el('31/1/2027');
    await correr();

    const result = await run('programadas', 'cancelar', id as string, '--confirmar');

    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(await goesOn('28/02/2027'));
    expect(await waiting()).toHaveLength(1);
  });

  it('cancelar dos veces: la segunda no manda a cancelar otro, porque no hay', async () => {
    const { id } = await mensual([...FC, ...ENERO], '31/1/2027');
    const cancelar = () => run('programadas', 'cancelar', id as string, '--confirmar');

    expect((await cancelar()).code).toBe(0);

    const again = seen(await cancelar());

    expect(again).toMatch(/ya estaba cancelado/);
    expect(again).not.toMatch(/sigue repitiendo|cancelá el que sigue/);
  });

  it('eliminar el CUIT: conservando los datos avisa, y con los datos no deja', async () => {
    await addOtherIssuer();
    await mensual(FC, '31/1/2027', '--emisor', 'estudio');

    const withData = await run('emisores', 'eliminar', OTHER_CUIT, '--con-datos');

    expect(withData.code).toBe(1);
    expect(seen(withData)).toMatch(/pendiente o programado.*no se borró nada/);
    expect(seen(await run('emisores', 'eliminar', OTHER_CUIT, '--conservar-datos'))).toMatch(
      /un comprobante programado que se repite todos los meses, que no va a salir/,
    );
  });

  it('dos CUIT, cada uno con la suya', async () => {
    await addOtherIssuer();
    await mensual(FC, '31/1/2027', '--emisor', location().cuit);
    await mensual(FC, '31/1/2027', '--emisor', 'estudio');

    for (const date of ['31/1/2027', '28/2/2027']) {
      el(date);
      expect((await correr()).json, date).toMatchObject({ emitidos: 2, sinEmitir: 0 });
    }

    for (const cuit of [location().cuit, OTHER_CUIT]) {
      expect(months(readPendingRows({ ...location(), cuit }))).toEqual([
        ['2027-01-31', 'emitido'],
        ['2027-02-28', 'emitido'],
        ['2027-03-31', 'programado'],
      ]);
    }
  });
});

describe('lo que se ve', () => {
  const PROXIMAS = [
    {
      fecha: '2027-02-28',
      servicioDesde: '2027-02-01',
      servicioHasta: '2027-02-28',
      vencimientoPago: '2027-03-10',
    },
    {
      fecha: '2027-03-31',
      servicioDesde: '2027-03-01',
      servicioHasta: '2027-03-31',
      vencimientoPago: '2027-04-10',
    },
    {
      fecha: '2027-04-30',
      servicioDesde: '2027-04-01',
      servicioHasta: '2027-04-30',
      vencimientoPago: '2027-05-10',
    },
  ];

  it('antes de confirmar, las tres próximas con su período y vencimiento', async () => {
    const questions = person({ emit: true });

    await run(...FC, ...ENERO, '--programar', '31/1/2027', '--repetir', 'mensual', '--testing');

    const shown = questions[0]!.shown.replace(/[│\s]+/g, ' ');

    expect(shown).toMatch(/Se repite todos los meses.*hasta que lo canceles/);
    expect(shown).toMatch(/28\/02\/2027.*01\/02\/2027 al 28\/02\/2027.*10\/03\/2027/);
    expect(shown).toMatch(/31\/03\/2027.*01\/03\/2027 al 31\/03\/2027.*10\/04\/2027/);
    expect(shown).toMatch(/30\/04\/2027.*01\/04\/2027 al 30\/04\/2027.*10\/05\/2027/);
    expect(await waiting()).toHaveLength(1);
  });

  it.each([
    ['31/1/2027', true],
    ['28/1/2027', true],
    ['27/1/2027', false],
  ])('del %s: avisa que un mes puede salir el último día, sin margen: %s', async (date, warns) => {
    const questions = person({ emit: true });

    await run(...FC, '--programar', date, '--repetir', 'mensual', '--testing');
    expect(/último día del mes.*apagada/.test(questions[0]!.shown.replace(/[│┃\s]+/g, ' '))).toBe(warns);
  });

  it('una sola el último día del mes, también', async () => {
    const questions = person({ emit: true });

    await run(...FC, '--programar', '30/11/2026', '--testing');
    expect(questions[0]!.shown.replace(/[│┃\s]+/g, ' ')).toMatch(/último día del mes.*apagada/);
  });

  it('--json suma `repetir`, `serie` y `proximas`, y la lista dice cuáles se repiten', async () => {
    const saved = await mensual([...FC, ...ENERO], '31/1/2027');

    expect(saved).toMatchObject({ proximas: PROXIMAS, repetir: 'mensual', serie: expect.any(String) as string });

    const once = jsonOf(await programar(FC, '1/2/2027', '--json'));

    expect(once).toMatchObject({ proximas: [], repetir: null, serie: null });

    const text = seen(await run('programadas'));

    expect(text.match(/Se repite todos los meses/g)).toHaveLength(1);
    expect(text).toMatch(/Se repite todos los meses: el que sigue, el 28\/02\/2027/);
    expect(seen(await run('programadas', 'ver', saved.id as string))).toMatch(/Se repite todos los meses/);

    el('31/1/2027');
    await correr();
    expect(await waiting()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ programadaPara: '2027-02-28', repetir: 'mensual', serie: saved.serie as string }),
      ]),
    );
  });
});

const FOREIGN = /`--repetir` todavía no va en moneda extranjera: la cotización quedaría fija.*mes a mes/;

it('un ítem guardado en dólares: tampoco se repite', async () => {
  await run('items', 'agregar', 'Abono', '--precio', '10', '--alias', 'abono', '--moneda', 'DOL');

  const args = ['fc', '--item', '@abono|1', '--cs', '--cfinal', '--moneda', 'DOL', '--cm', '1400'];

  expect(seen(await programar(args, '31/1/2027', '--repetir', 'mensual'))).toMatch(FOREIGN);
  expect(rows()).toEqual([]);
});

const IN_DOLLARS = ['--programar', '31/1/2027', '--repetir', 'mensual', '--moneda', 'DOL'] as const;

it.each([
  [[...FC, ...IN_DOLLARS, '--cotizacion-moneda', '1400'], FOREIGN],
  // Antes que pedir la cotización: escribirla no alcanza.
  [[...FC, ...IN_DOLLARS], FOREIGN],
  [[...FC, ...IN_DOLLARS, '--misma-moneda'], FOREIGN],
  [[...FE_WITHOUT_CURRENCY, ...IN_DOLLARS, '--cotizacion-moneda', '1400'], FOREIGN],
  // Sin moneda, una E va en dólares.
  [[...FE_WITHOUT_CURRENCY, ...IN_DOLLARS.slice(0, 4)], FOREIGN],
  [[...FC, '--repetir', 'mensual'], /`--repetir` va con `--programar`/],
  [[...FC, '--programar', '31/1/2027', '--repetir', 'semanal'], /"semanal".*`mensual`/],
  [[...FC, '--revisar', '--repetir', 'mensual'], /`--repetir` va con `--programar`/],
  [[...NCC, '--programar', '31/1/2027', '--repetir', 'mensual'], /`--repetir` no va con notas/],
  [
    ['nce', ...FE.slice(1), '--ac', 'fe', '--ar', '12', '--programar', '31/1/2027', '--repetir', 'mensual'],
    /`--repetir` no va con notas/,
  ],
])('%j: se rechaza y no queda nada', async (args, says) => {
  const result = await run(...args, ...(args.includes('--revisar') ? [] : ['--emitir']), '--testing');

  expect(result.code).toBe(1);
  expect(seen(result)).toMatch(says);
  expect(rows()).toEqual([]);
});
