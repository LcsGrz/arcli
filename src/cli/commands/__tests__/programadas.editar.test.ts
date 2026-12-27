import { describe, expect, it, vi } from 'vitest';

import type { QueuedPending, StoredPending } from '../../../modules/pending/pending-store';
import { readTag } from '../../../testing/arca-soap';

import {
  arca,
  discard,
  plain,
  queue,
  readConfig,
  rowOf,
  rows,
  type Run,
  run,
  seen,
  writeConfig,
} from './pendientes.fixture';
import { FC, NCC } from './pendientes.reintentar.fixture';
import { errorOf, inTerminal } from './pending-unsent.fixture';
import {
  addOtherIssuer,
  correr,
  FE,
  type Json,
  jsonOf,
  lista,
  on,
  OTHER_CUIT,
  programada,
  states,
} from './programadas.fixture';
import { arcaLedger, authorizedNumbers, FAMILIES, useRepeatedSales } from './repeated-sale.fixture';

/**
 * `arcli programadas editar`: el programa entero, con una base de verdad y el ARCA falso. Lo que no puede pasar: que salga
 * algo distinto de lo que se confirmó, que queden las dos o que no quede ninguna. Hoy es el miércoles 18/11/2026.
 */
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

useRepeatedSales();

const YES = 'Sí, cambiarlo';
const NO = 'No, dejarlo como estaba';
const NOT_ISSUED = /No se cambió nada/;
const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
const CLIENT = ['--cuit', '30712345671', '--iva-receptor', 'responsable-inscripto'] as const;

const editar = (id: string, ...args: readonly string[]) => run('programadas', 'editar', id, ...args);
/** Lo cambia un script, y tiene que andar. */
async function editada(id: string, ...args: readonly string[]): Promise<Json> {
  const result = await editar(id, ...args, '--emitir', '--json');

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
}
const cambios = ({ cambios: changes }: Json) =>
  Object.fromEntries((changes as readonly Json[]).map(({ ahora, antes, dato }) => [dato, [antes, ahora]]));
const sentRequests = () => arca().requests.filter(({ operation }) => EMISSIONS.includes(operation));
const totalsSent = () => sentRequests().map(({ body }) => readTag(body, 'ImpTotal') ?? readTag(body, 'Imp_total'));
const datesSent = () =>
  sentRequests().map(({ body }) =>
    ['CbteFch', 'FchServDesde', 'FchServHasta', 'FchVtoPago'].map((tag) => readTag(body, tag)),
  );
const el = (year: number, month: number, day: number) => vi.setSystemTime(Date.UTC(year, month - 1, day, 15));

/** Lo que recién se sabe al emitir. */
const WHEN_ISSUED = ['CbteDesde', 'CbteHasta', 'Cbte_nro', 'Id'];
const withoutNumber = (request: object) =>
  Object.fromEntries(Object.entries(request).filter(([key]) => !WHEN_ISSUED.includes(key)));

const OTHER_ASSOCIATED = '13';
/** Sin esos flags; el número es cuántos lugares ocupa cada uno. */
const without = (args: readonly string[], ...flags: ReadonlyArray<readonly [string, number?]>) =>
  flags.reduce<readonly string[]>(
    (rest, [flag, places = 1]) => (rest.includes(flag) ? rest.toSpliced(rest.indexOf(flag), places) : rest),
    args,
  );

describe('lo editado sale como programado de cero con ese dato', () => {
  const EDITS = FAMILIES.flatMap((family) => {
    const isExport = family.name.endsWith('e') && !family.name.startsWith('fc');
    const amount = isExport ? ['--item', 'Consultoría|2|350'] : ['--monto', '7000'];
    const from = family.args.indexOf(isExport ? '--item' : '-m');

    return [
      { ...family, edit: amount, scratch: [...family.args.toSpliced(from, 2), ...amount], what: 'el importe' },
      { ...family, edit: ['--programar', '+3'], scratch: family.args, what: 'el día' },
      { ...family, edit: ['--pv', '5'], scratch: [...family.args, '--pv', '5'], what: 'el punto de venta' },
      ...(family.args.includes('--ar')
        ? [
            {
              ...family,
              edit: ['--ar', OTHER_ASSOCIATED],
              scratch: family.args.with(family.args.indexOf('--ar') + 1, OTHER_ASSOCIATED),
              what: 'el asociado',
            },
          ]
        : []),
      // Una nota con asociado va a su receptor.
      ...(isExport || family.args.includes('--ar')
        ? []
        : [
            {
              ...family,
              edit: ['--cliente', 'otra'],
              // La cuenta de cobro de una FCE tampoco es la del anterior: va la de la config.
              scratch: [
                ...without(family.args, ['--cfinal'], ['--cuit', 2], ['--ir-se'], ['--ir-ri'], ['--cbu', 2]),
                ...['--cliente', 'otra'],
              ],
              what: 'el cliente',
            },
          ]),
    ];
  });

  it.each(EDITS)('$name: $what', async ({ args, edit, keepAssociated, name, scratch, what }) => {
    keepAssociated();
    keepAssociated(Number(OTHER_ASSOCIATED));
    writeConfig({ ...readConfig(), cbu: '0170099220000067797370' });
    await run(
      ...['clientes', 'agregar', '--cuit', '30712345671', '--nombre', 'Otra', '--alias', 'otra'],
      /b$/.test(name) ? '--ir-se' : '--ir-ri',
    );

    // Sin moneda, una nota E toma la del asociado, que al programarla todavía no se leyó.
    const currency = name.endsWith('e') && !args.includes('--moneda') ? ['--moneda', 'PES'] : [];
    const day = what === 'el día' ? '+3' : '+2';
    const { id: wanted, vistaPrevia } = await programada([...scratch, ...currency], day);

    await run('programadas', 'cancelar', wanted, '--confirmar', '--json');

    const { id } = await programada([...args, ...currency], '+2');

    expect(await editada(id, ...edit)).toMatchObject({ estado: 'programado', id });
    expect(arcaLedger().authorizations).toEqual([]);
    on(what === 'el día' ? 21 : 20);

    const { code, json } = await correr();

    expect(code, JSON.stringify(json)).toBe(0);
    expect(json).toMatchObject({ emitidos: 1 });
    expect(authorizedNumbers()).toHaveLength(1);
    expect(withoutNumber(rowOf(id).solicitud!)).toEqual(withoutNumber(vistaPrevia.solicitud));
  });
});

/** El que quedaría con $ 2.000, para guardarlo por la cola como otra terminal. */
async function editedTo2000(): Promise<QueuedPending> {
  const { id } = await programada(['fc', '-m', '2000', '--cs', '--cfinal']);
  const saved = (await queue().find(id)) as StoredPending;

  await run('programadas', 'cancelar', id, '--confirmar', '--json');

  const { atajo, contexto, entrada, fecha, moneda, puntoVenta, tipo, totalCentavos } = saved;

  return {
    ...{ atajo, contexto, entrada, fecha, moneda, puntoVenta, tipo, totalCentavos },
    origen: 'cola',
    servicio: 'wsfe',
  } as QueuedPending;
}

describe('sale mientras se edita', () => {
  /** Las consultas de `correr` hasta que la manda, en orden: en cada una puede entrar la edición. */
  const STEPS = [0, 1, 2, 3, 4, 5];

  it.each(STEPS)(
    'la edición entra en el paso %i de `correr`: nunca sale la vieja con la nueva guardada',
    async (at) => {
      const nuevo = await editedTo2000();
      const { id } = await programada(FC);
      const stored = (await queue().find(id))!;

      on(20);

      const from = arca().requests.length;
      const outcomes: string[] = [];
      let editing: Promise<unknown> | undefined;

      arca().respond(() => {
        if (!editing && arca().requests.length - from >= at) {
          editing = queue()
            .record(stored, { hecho: 'editado', nuevo })
            .then(({ kind }) => outcomes.push(kind));
        }

        return undefined;
      });

      const first = await correr();

      arca().respond(() => undefined);
      await (editing ??= queue()
        .record(stored, { hecho: 'editado', nuevo })
        .then(({ kind }) => outcomes.push(kind)));

      if (outcomes[0] === 'done') {
        expect(totalsSent(), 'la vieja no sale').toEqual([]);
        expect(JSON.stringify(first.json)).toContain('programado');
        expect(rowOf(id)).toMatchObject({ estado: 'programado', intento: 1 });
        expect((await correr()).json).toMatchObject({ emitidos: 1 });
        expect(totalsSent()).toEqual(['2000']);
      } else {
        // Ya no está programado, o ya se tomó para mandarlo.
        expect(['not-allowed', 'taken-by-other']).toContain(outcomes[0]);
        expect(totalsSent()).toEqual(['1000']);
      }

      expect(authorizedNumbers()).toHaveLength(1);
      expect(rowOf(id)).toMatchObject({ estado: 'emitido' });
    },
  );

  it('la edición entra antes de que la mande, y también cuando ya la mandó', async () => {
    // Para que el test de arriba pruebe los dos lados: hasta dónde llegan los pasos.
    await programada(FC);
    on(20);

    const from = arca().requests.length;

    await correr();

    const operations = arca()
      .requests.slice(from)
      .map(({ operation }) => operation);
    const sentAt = operations.findIndex((operation) => EMISSIONS.includes(operation));

    expect(sentAt).toBeGreaterThan(0);
    expect(Math.max(...STEPS)).toBeGreaterThan(sentAt);
  });

  it.each([
    ['salió', () => correr(), /ya está emitido, con CAE \d{14}/],
    [
      'la cancelaron',
      (id: string) => run('programadas', 'cancelar', id, '--confirmar', '--json'),
      /ya estaba cancelado/,
    ],
    ['la editó otra terminal', (id: string) => editada(id, '--monto', '3000'), /cambió mientras lo mirabas/],
  ] as const)('%s con la pregunta abierta: no se guarda nada y lo dice', async (_name, meanwhile, says) => {
    const { id } = await programada(FC, '18/11/2026');

    inTerminal(YES);

    let before: unknown;
    let errors = '';
    const { listSelect } = await import('../../interactive/list-select');
    const answer = vi.mocked(listSelect).getMockImplementation()!;

    vi.mocked(listSelect).mockImplementation(async (...args) => {
      const chosen = await answer(...args);

      await meanwhile(id);
      before = rowOf(id);
      // El otro comando ya devolvió la salida a su lugar.
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        errors += String(chunk);

        return true;
      });

      return chosen;
    });

    const { code } = await editar(id, '--monto', '1800');

    expect(code).toBe(1);
    expect(before).toBeDefined();
    expect(rowOf(id)).toEqual(before);
    expect(plain(errors)).toMatch(says);
  });
});

describe('hasta el sí no se toca nada', () => {
  const unchanged = async (args: readonly string[], ...answers: readonly string[]): Promise<Run> => {
    const { id } = await programada(FC);
    const before = JSON.stringify(rows());

    if (answers.length > 0) {
      inTerminal(...answers);
    }

    const result = await editar(id, ...args);

    expect(JSON.stringify(rows())).toBe(before);

    return result;
  };

  it('una descripción en una con ítems no cambia nada, y dice por qué', async () => {
    const { id } = await programada(['fc', '--cs', '--cfinal', '--item', 'Abono|1|1000']);

    inTerminal();

    const shown = seen(await editar(id, '--descripcion', 'Otra'));

    expect(shown).toMatch(/No se cambió nada: el comprobante queda igual/);
    expect(shown).toMatch(/`--descripcion` se usa solo cuando no hay "items"/);
    expect(shown).not.toMatch(/ya estaba así/);
  });

  it('sin nada que cambiar, manda a la ayuda que existe', async () => {
    const { id } = await programada(FC);

    expect(errorOf(await editar(id, '--json')).sugerencia).toMatch(/`arcli programadas editar --ayuda`/);
  });

  it('decir que no', async () => {
    const result = await unchanged(['--monto', '1800'], NO);

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/No se cambió nada\. Sigue programado como estaba/);
  });

  it.each(['Ctrl+C', 'Esc'])('%s', async (key) => {
    await unchanged(['--monto', '1800'], key);
  });

  it.each([
    ['un importe que no vale', ['--monto', '0', '--emitir']],
    ['un día que ya pasó', ['--programar', '17/11/2026', '--emitir']],
    ['un vencimiento anterior al comprobante', ['--vto', '19/11/2026', '--emitir']],
    ['sin nada que cambiar', ['--emitir']],
    ['sin terminal ni --emitir', ['--monto', '1800']],
    ['algo que no va en ese comprobante', ['--pais-destino', '203', '--emitir']],
    ['repetir y no repetir', ['--repetir', 'mensual', '--sin-repetir', '--emitir']],
    ['con un email y sin él', ['--email', 'a@ficticia.test', '--sin-email', '--emitir']],
    ['un asunto sin email', ['--asunto', 'Hola', '--emitir']],
    ['cada cuánto que no existe', ['--repetir', 'semanal', '--emitir']],
  ])('%s', async (_name, args) => {
    const result = await unchanged(args);

    expect(result, seen(result)).toMatchObject({ code: 1, stdout: '' });
  });

  it('ARCA no contesta la vista previa', async () => {
    const { id } = await programada(FE);
    const before = JSON.stringify(rows());

    arca().respond(() => ({ corta: () => undefined }));
    expect((await editar(id, '--item', 'Consultoría|1|10', '--emitir')).code).toBe(1);
    expect(JSON.stringify(rows())).toBe(before);
  });

  it('lo mismo que ya tenía no cambia nada', async () => {
    const { id } = await programada(FC);
    const before = JSON.stringify(rows());
    const result = await editar(id, '--monto', '1000', '--emitir');

    expect(result.code, seen(result)).toBe(0);
    expect(seen(result)).toMatch(/No se cambió nada: el comprobante queda igual/);
    expect(await editada(id, '--monto', '1000')).toMatchObject({ cambios: [], id });
    expect(JSON.stringify(rows())).toBe(before);
  });
});

describe('en una serie', () => {
  const mensual = (args: readonly string[], date = '31/01/2027') => programada(args, date, '--repetir', 'mensual');
  const waiting = async () => (await lista()).find(({ estado }) => estado === 'programado')!;

  it('del 31/1, el importe cambia después de que salió enero: febrero el 28, marzo el 31, con el nuevo', async () => {
    await mensual(FC);
    el(2027, 1, 31);
    expect((await correr()).json).toMatchObject({ emitidos: 1 });

    const january = JSON.stringify(rows()[0]);
    const { id } = await waiting();
    const edited = await editada(id, '--monto', '1500');

    expect(cambios(edited)).toEqual({ total: [1000, 1500] });
    expect(edited.proximas.map(({ fecha }: Json) => fecha)).toEqual(['2027-03-31', '2027-04-30', '2027-05-31']);
    expect(JSON.stringify(rows()[0])).toBe(january);

    for (const [month, day] of [
      [2, 28],
      [3, 31],
    ] as const) {
      el(2027, month, day);
      expect((await correr()).json).toMatchObject({ emitidos: 1 });
    }

    expect(totalsSent()).toEqual(['1000', '1500', '1500']);
    expect(datesSent().map(([date]) => date)).toEqual(['20270131', '20270228', '20270331']);
    expect(await waiting()).toMatchObject({ programadaPara: '2027-04-30', total: 1500 });
  });

  it('un vencimiento nuevo se corre con el mes, y la fecha sigue siendo la del 31', async () => {
    await mensual([...FC, '--sd', '1/1/2027', '--sh', '31/1/2027', '--vto', '10/2/2027']);
    el(2027, 1, 31);
    await correr();

    const edited = await editada((await waiting()).id, '--vto', '15/3/2027');

    expect(cambios(edited)).toEqual({ vencimientoPago: ['2027-03-10', '2027-03-15'] });
    el(2027, 2, 28);
    await correr();
    el(2027, 3, 31);
    await correr();
    expect(datesSent().slice(1)).toEqual([
      ['20270228', '20270201', '20270228', '20270315'],
      ['20270331', '20270301', '20270331', '20270415'],
    ]);
  });

  it('un vencimiento el 31, en febrero: las fechas siguen siendo las del 31, en la misma serie', async () => {
    await mensual(FC);
    el(2027, 1, 31);
    await correr();

    const before = await waiting();
    const edited = await editada(String(before.id), '--vto', '31/3/2027');

    expect(cambios(edited)).toEqual({ vencimientoPago: ['2027-02-28', '2027-03-31'] });
    expect(edited).toMatchObject({
      proximas: before.proximas.map(({ fecha }: Json) => ({ fecha })),
      serie: before.serie,
    });
    el(2027, 2, 28);
    await correr();
    el(2027, 3, 31);
    await correr();
    expect(
      datesSent()
        .slice(1)
        .map((dates) => [dates[0], dates[3]]),
    ).toEqual([
      ['20270228', '20270331'],
      ['20270331', '20270430'],
    ]);
  });

  it('otro día: se cuenta desde ese, y lo que no se escribió va con él', async () => {
    await mensual(FC);
    el(2027, 1, 31);
    await correr();

    const edited = await editada((await waiting()).id, '--programar', '5/2/2027');

    expect(edited.proximas.map(({ fecha }: Json) => fecha)).toEqual(['2027-03-05', '2027-04-05', '2027-05-05']);
    expect(cambios(edited)).toMatchObject({
      programadaPara: ['2027-02-28', '2027-02-05'],
      servicioDesde: ['2027-02-28', '2027-02-05'],
      vencimientoPago: ['2027-02-28', '2027-02-05'],
    });
    el(2027, 2, 5);
    await correr();
    el(2027, 3, 5);
    await correr();
    expect(datesSent().slice(1)).toEqual([Array(4).fill('20270205'), Array(4).fill('20270305')]);
  });

  it('un día que ese mes no existe en el primero sigue en la misma serie, sin perder ninguno', async () => {
    await mensual(FC, '28/02/2027');
    el(2027, 2, 28);
    await correr();

    const { id, serie } = await waiting();
    const edited = await editada(id, '--programar', '30/3/2027');

    expect(edited).toMatchObject({ serie });
    expect(edited.proximas.map(({ fecha }: Json) => fecha)).toEqual(['2027-04-30', '2027-05-30', '2027-06-30']);

    for (const [month, day] of [
      [3, 30],
      [4, 30],
    ] as const) {
      el(2027, month, day);
      expect((await correr()).json).toMatchObject({ emitidos: 1 });
    }

    expect(await waiting()).toMatchObject({ programadaPara: '2027-05-30' });
  });

  it('empezar a repetir, y dejar de repetir', async () => {
    const { id } = await programada(FC);

    expect(await editada(id, '--repetir', 'mensual')).toMatchObject({ repetir: 'mensual' });

    const once = await editada(id, '--sin-repetir');

    expect(once).toMatchObject({ proximas: [], repetir: null, serie: null });
    expect(cambios(once)).toMatchObject({ repetir: ['mensual', null] });
    on(20);
    await correr();
    expect(states()).toEqual(['emitido']);
  });

  it('la pregunta dice desde cuál vale', async () => {
    const { id } = await mensual(FC);
    const questions = inTerminal(YES);

    await editar(id, '--monto', '1500');
    expect(questions[0]).toMatchObject({ marked: NO, message: '¿Lo cambiamos en testing?' });
    expect(questions[0]?.seenBefore).toMatch(/vale para este y para los que siguen\. Los que ya salieron no cambian/);
  });
});

describe('qué se muestra', () => {
  it('la vista previa entera, qué cambia y, al confirmar, sale con lo nuevo', async () => {
    const { id } = await programada(FC);
    const questions = inTerminal(YES);
    const result = await editar(id, '--monto', '1800', '--descripcion', 'Abono');
    const before = questions[0]!.seenBefore;

    expect(result.code, seen(result)).toBe(0);
    expect(before).toMatch(/FACTURA C .*Consumidor final.*SIN EMITIR.*Qué cambia/);
    expect(before).toMatch(/Qué cambia:.*Total: \$ 1\.000 → \$ 1\.800.*Descripción: .*Abono/);
    expect(seen(result)).toMatch(/Se cambió \([\da-f]{8}\): sale el 20\/11\/2026/);
    on(20);
    await correr();
    expect(totalsSent()).toEqual(['1800']);
  });

  it('otro día: el período y el vencimiento escritos quedan, y los que no se escribieron cambian y se dice', async () => {
    const written = await programada([...FC, '--sd', '1/11/2026', '--sh', '30/11/2026', '--vto', '10/12/2026']);

    expect(cambios(await editada(written.id, '--programar', '25/11/2026'))).toEqual({
      programadaPara: ['2026-11-20', '2026-11-25'],
    });

    const { id } = await programada(FC);

    expect(cambios(await editada(id, '--programar', '25/11/2026'))).toEqual({
      programadaPara: ['2026-11-20', '2026-11-25'],
      servicioDesde: ['2026-11-20', '2026-11-25'],
      servicioHasta: ['2026-11-20', '2026-11-25'],
      vencimientoPago: ['2026-11-20', '2026-11-25'],
    });
  });

  it('--json trae lo mismo que `programadas ver`, y qué cambió', async () => {
    const { id } = await programada(FC);
    const { cambios: changes, ...edited } = await editada(id, '--monto', '1800');
    const shown = jsonOf(await run('programadas', 'ver', id, '--json'));

    // Los avisos son los de cada momento: al editar suman los de la vista previa.
    expect({ ...edited, avisos: [] }).toEqual({ ...shown, avisos: [] });
    expect(changes).toEqual([{ ahora: 1800, antes: 1000, dato: 'total' }]);
    expect(shown.datos).toMatchObject({ montoTotal: 1800 });
  });

  it('no avisa que ya hay una igual por él mismo, y sí por otra', async () => {
    const { id } = await programada(FC);

    expect(JSON.stringify((await editada(id, '--descripcion', 'Otra')).avisos)).not.toContain('venta igual');
    await programada(FC);
    expect(JSON.stringify((await editada(id, '--descripcion', 'Abono')).avisos)).toContain('venta igual');
  });

  it('uno que ya no espera su día: el error dice cómo está', async () => {
    const { id } = await programada(FC);

    on(20);
    await correr();

    const { error } = errorOf(await editar(id, '--monto', '1800', '--emitir', '--json'));

    expect(error).toMatch(/ya está emitido, con CAE \d{14}/);
    expect(error).toMatch(NOT_ISSUED);
  });

  it('uno que nadie corrió ese día pide el día nuevo', async () => {
    const { id } = await programada(FC);

    on(21);
    expect(errorOf(await editar(id, '--monto', '1800', '--emitir', '--json')).error).toMatch(
      /Tenía que salir el 20\/11\/2026.*`--programar`/,
    );
    expect(await editada(id, '--monto', '1800', '--programar', '22/11/2026')).toMatchObject({
      programadaPara: '2026-11-22',
      total: 1800,
    });
  });
});

describe('lo que arrastra un cambio', () => {
  it('una igual emitida mientras esperaba sigue contando después de editarla', async () => {
    const sale = ['fc', '-m', '1000', '--cs', ...CLIENT] as const;
    const { id } = await programada(sale);

    vi.setSystemTime(Date.now() + 60_000);
    expect((await run(...sale, '--emitir', '--json')).code).toBe(0);
    vi.setSystemTime(Date.now() + 60_000);
    await editada(id, '--descripcion', 'Abono');
    on(20);
    await correr();
    expect(authorizedNumbers()).toHaveLength(1);
    expect(rowOf(id)).toMatchObject({ cae: null });
  });

  it('otro asociado en una nota A: el sujeto a retención se busca de nuevo', async () => {
    const invoice = (number: number, type: number) =>
      arcaLedger().keep(
        'wsfe',
        { number, pointOfSale: 3, type },
        {
          ...{
            CbteDesde: number,
            CbteFch: '20261105',
            CbteHasta: number,
            CbteTipo: type,
            CodAutorizacion: '75123456789000',
          },
          ...{ Concepto: 2, DocNro: 30_712_345_671, DocTipo: 80, FchVto: '20261115', ImpIVA: 0, ImpNeto: 5000 },
          ...{
            ImpOpEx: 0,
            ImpTotConc: 0,
            ImpTotal: 5000,
            ImpTrib: 0,
            MonCotiz: 1,
            MonId: 'PES',
            PtoVta: 3,
            Resultado: 'A',
          },
        },
      );

    invoice(12, 51);
    invoice(13, 1);

    const { id } = await programada(['nca', '-m', '1210', '--cs', ...CLIENT, '--ac', 'fa', '--apv', '3', '--ar', '12']);

    expect(rowOf(id).entrada).toMatchObject({ comprobanteAsociado: { tipo: 51 } });
    await editada(id, '--ar', '13');
    on(20);
    await correr();
    expect(rowOf(id).solicitud).toMatchObject({ CbtesAsoc: [{ Nro: 13, Tipo: 1 }] });
  });

  it('varias alícuotas sin `--monto`: el total es su suma', async () => {
    const { id } = await programada(['fa', '-m', '1210', '--cs', ...CLIENT]);

    expect(await editada(id, '--alicuota', '21:1210', '--alicuota', '10.5:1105')).toMatchObject({ total: 2315 });
  });

  it('a productos no van el período ni el vencimiento, y los ítems reemplazan al exento', async () => {
    const services = await programada([...FC, '--sd', '1/11/2026', '--sh', '30/11/2026', '--vto', '10/12/2026']);

    expect(cambios(await editada(services.id, '--cp'))).toMatchObject({
      servicioDesde: ['2026-11-01', null],
      vencimientoPago: ['2026-12-10', null],
    });

    const exempt = await programada(['fa', '-m', '1310', '--exento', '100', '--cs', ...CLIENT]);

    expect(cambios(await editada(exempt.id, '--item', 'Abono|1|1210'))).toMatchObject({
      importeExento: [100, null],
      total: [1310, 1210],
    });
  });

  it('otro cliente se lleva todo lo del anterior', async () => {
    await run('clientes', 'agregar', '--cuit', '30709965812', '--nombre', 'Acme', '--alias', 'acme', '--ir-ri');

    const { id } = await programada([...FC.slice(0, 4), ...CLIENT, '--receptor-nombre', 'Vieja SA']);
    const edited = await editada(id, '--cliente', 'acme');

    expect(edited.datos).toMatchObject({ numeroDocumento: 30_709_965_812, receptorNombre: 'Acme' });
    expect(JSON.stringify(rowOf(id))).not.toContain('Vieja');
    // El vínculo sigue si se cambia otra cosa, y se pierde con otro receptor.
    await editada(id, '--monto', '1500');
    expect(rowOf(id).contexto?.clienteId).toEqual(expect.any(String));
    await editada(id, '--cfinal');
    expect(rowOf(id).contexto?.clienteId).toBeUndefined();
    expect(JSON.stringify(rowOf(id))).not.toContain('Acme');
  });

  it('un ítem guardado que no se tocó sigue con el precio del día', async () => {
    await run('items', 'agregar', 'Abono', '--precio', '1210', '--alias', 'abono');

    const { id } = await programada(['fc', '--cs', '--cfinal', '--item', '@abono|1']);

    await run('items', 'editar', 'abono', '--precio', '2000');
    expect(await editada(id, '--descripcion', 'Otra')).toMatchObject({ preciosDelDia: true, total: 2000 });
    await run('items', 'editar', 'abono', '--precio', '2420');
    on(20);
    await correr();
    expect(totalsSent()).toEqual(['2420']);
  });

  it('un ítem guardado en pesos no pasa a otra moneda, y `--monto` lo reemplaza', async () => {
    await run('items', 'agregar', 'Abono', '--precio', '1210', '--alias', 'abono');

    const { id } = await programada(['fc', '--cs', '--cfinal', '--item', '@abono|1']);
    const dollars = await editar(id, '--moneda', 'USD', '--cm', '1450', '--emitir', '--json');

    expect(errorOf(dollars).error).toMatch(/tiene el precio en Pesos/);
    await run('items', 'eliminar', 'abono', '--confirmar');
    expect(errorOf(await editar(id, '--descripcion', 'Otra', '--emitir', '--json')).error).toMatch(
      /el ítem "Abono" ya no está guardado/,
    );
    expect(await editada(id, '--monto', '900')).toMatchObject({ preciosDelDia: false, total: 900 });
    expect(rowOf(id).entrada).not.toHaveProperty('items');
  });

  it('el email se suma, se cambia y se saca', async () => {
    const claveArchivo = String((readConfig().key as Json).testing);

    writeConfig({
      email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: 'ana@ficticia.test' },
      emisor: { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Ana Ficticia' },
    });

    // Sin PDF: con un email lo lleva igual.
    const { id } = await programada([...FC, '--sin-pdf']);

    expect(await editada(id, '--email', 'a@ficticia.test', '--asunto', 'Va {numero}')).toMatchObject({
      email: { asunto: 'Va {numero}', para: ['a@ficticia.test'] },
    });
    expect(cambios(await editada(id, '--email', 'b@ficticia.test'))).toEqual({
      email: [['a@ficticia.test'], ['b@ficticia.test']],
    });
    expect(await editada(id, '--monto', '1500')).toMatchObject({ email: { para: ['b@ficticia.test'] } });
    expect(await editada(id, '--sin-email')).toMatchObject({ email: null });
  });

  it('en moneda extranjera: al repetirse va la oficial, y al dejar de repetirse hace falta escribirla', async () => {
    arca()
      .useLedger(() => '20261118')
      .quote({ 20261117: 1450, 20261118: 1450 });

    const { id } = await programada(FE);

    await editada(id, '--repetir', 'mensual');
    expect(rowOf(id).entrada).not.toHaveProperty('cotizacionMoneda');
    expect(errorOf(await editar(id, '--sin-repetir', '--emitir', '--json')).sugerencia).toMatch(
      /`--cotizacion-moneda`/,
    );
    expect(await editada(id, '--sin-repetir', '--cm', '1450')).toMatchObject({ repetir: null });
  });

  it('un flag de otra familia es un error que lo nombra', async () => {
    const [invoice, note, exportation] = [await programada(FC), await programada(NCC), await programada(FE)];
    const errorsOf = async ({ id }: Json, ...args: readonly string[]) =>
      errorOf(await editar(id, ...args, '--emitir', '--json')).error;

    expect(await errorsOf(invoice, '--incoterm', 'FOB')).toMatch(/`--incoterm` no va en Factura C/);
    expect(await errorsOf(invoice, '--alicuota', '21')).toMatch(/`--alicuota` no va en Factura C/);
    expect(await errorsOf(note, '--repetir', 'mensual')).toMatch(/`--repetir` no va en Nota de crédito C/i);
    expect(await errorsOf(exportation, '--vto', '1/12/2026', '--cfinal')).toMatch(/`--cfinal`.* no va/);
  });
});

it('con dos CUIT y dos entornos, cambia solo el pedido, con lo suyo', async () => {
  await addOtherIssuer({ puntoVentaPorDefecto: 7 });

  const mine = await programada(FC);
  const other = await programada([...FC, '--emisor', 'estudio']);
  const production = jsonOf(
    await run(...FC, '--programar', '20/11/2026', '--emitir', '--produccion', '--emisor', 'estudio', '--json'),
  );
  const listed = async () => new Map((await lista()).map((item) => [item.id, item]));
  const before = await listed();
  const edited = await editada(production.id, '--monto', '1800');

  expect(edited).toMatchObject({ emisor: { cuit: OTHER_CUIT }, entorno: 'produccion', puntoVenta: 7, total: 1800 });

  const after = await listed();

  expect(after.get(production.id)).toMatchObject({ total: 1800 });
  expect([mine.id, other.id].map((id) => after.get(id))).toEqual([mine.id, other.id].map((id) => before.get(id)));
  expect(sentRequests()).toEqual([]);
});

// `discard` cierra los que quedaron: que un editado también se pueda resolver como cualquiera.
it('uno editado que no salió se descarta desde los pendientes', async () => {
  const { id } = await programada(FC);

  await editada(id, '--monto', '1800');
  arca().respond(() => ({ corta: () => undefined }));
  on(20);
  await correr();
  arca().respond(() => undefined);
  expect((await discard(id, '--testing')).json).toMatchObject({ descartados: 1 });
});
