import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';

import { arca, arcaIsDown, location, queue, rows, type Run, run, seen, writeConfig } from './pendientes.fixture';
import {
  arcaLedger,
  arcaRejects,
  authorized,
  CTRL_C,
  emissions,
  FC,
  FE,
  NEXT,
  person,
  SERVICES,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * `--programar` y `arcli programadas`: el programa entero, con una base de verdad y el ARCA falso. Lo que no puede pasar:
 * que salga dos veces, con otro CUIT o entorno, o algo que la persona no vio. Hoy es el miércoles 18/11/2026.
 */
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

const OTHER_CUIT = '30709965812';

type Json = Readonly<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

const jsonOf = ({ stderr, stdout }: Run): Json => {
  expect(stdout, stderr).toMatch(/^\s*\{/);

  return JSON.parse(stripAnsi(stdout)) as Json;
};
/** El día `day` de noviembre, al mediodía. */
const on = (day: number) => vi.setSystemTime(new Date(Date.UTC(2026, 10, day, 15)));
const programar = (args: readonly string[], date = '20/11/2026', ...more: readonly string[]) =>
  run(...args, '--programar', date, '--emitir', '--testing', ...more);
const programada = async (args: readonly string[], date?: string, ...more: readonly string[]) => {
  const result = await programar(args, date, '--json', ...more);

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
};
const correr = async (...args: readonly string[]) => {
  const result = await run('programadas', 'correr', ...args, '--json');

  return { ...result, json: jsonOf(result) };
};
const lista = async (...args: readonly string[]) =>
  jsonOf(await run('programadas', ...args, '--json')).programadas as readonly Json[];
const outcomes = ({ resultados }: Json) =>
  (resultados as readonly Json[]).map(({ motivo, resultado }) => (motivo ? `${resultado}: ${motivo}` : resultado));
const states = () => rows().map(({ estado }) => estado);
const lastSent = () => JSON.stringify(emissions().at(-1));

/** El segundo CUIT, con el mismo certificado ficticio. */
async function addOtherIssuer(changes: object = {}): Promise<void> {
  await run('emisores', 'agregar', OTHER_CUIT, '--alias', 'estudio');

  const { cuit, dataDirectory } = location();
  const configOf = (owner: string) => join(dataDirectory, 'datos', owner, 'config.json');
  const saved = JSON.parse(readFileSync(configOf(cuit), 'utf8')) as object;

  writeFileSync(configOf(OTHER_CUIT), JSON.stringify({ ...saved, cuit: OTHER_CUIT, ...changes }));
}

describe('programar', () => {
  it.each(SERVICES)('$name: no manda nada, y sale ese día una sola vez, con esa fecha', async ({ args }) => {
    const saved = await programada(args);

    expect(saved).toMatchObject({ entorno: 'testing', estado: 'programado', programadaPara: '2026-11-20' });
    expect(emissions()).toEqual([]);
    expect(jsonOf(await run('pendientes', '--testing', '--json')).pendientes).toEqual([]);

    // Antes de su día no sale.
    on(19);
    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [], sinEmitir: 0 });
    expect(emissions()).toEqual([]);

    on(20);

    const first = await correr();

    expect(first.json).toMatchObject({ emitidos: 1, fallas: [], sinEmitir: 0 });
    expect(first.json.resultados[0]).toMatchObject({ entorno: 'testing', id: saved.id, resultado: 'emitido' });
    expect(first.code).toBe(0);
    expect(lastSent()).toContain('20261120');

    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [] });
    expect(authorized()).toEqual([NEXT]);
    expect(await lista()).toEqual([]);
  });

  it.each([
    ['hoy', '2026-11-18'],
    ['+5', '2026-11-23'],
    ['26', '2026-11-26'],
    ['26/12', '2026-12-26'],
    ['26/12/2026', '2026-12-26'],
  ])('--programar %s', async (typed, para) => {
    expect((await programada(FC, typed)).programadaPara).toBe(para);
  });

  it.each([
    [['--programar', '17/11/2026'], /ya pasó/],
    [['--programar', 'nunca'], /fecha/i],
    [['--programar', '20/11/2026', '--fecha', '20/11/2026'], /--fecha/],
    [['--programar', '20/11/2026', '--email', 'a@example.com'], /--email/],
    [['--programar', '20/11/2026', '--exportar-pdf'], /--exportar-pdf/],
    [['--programar', '20/11/2026', '--guardar-cliente'], /--guardar-cliente/],
    [['--programar', '20/11/2026', '--previsualizar'], /--previsualizar/],
    [['--programar', '20/11/2026', '--revisar'], /--revisar/],
    [['--programar', '20/11/2026', '--dejar-pendiente'], /--dejar-pendiente/],
    [['--programar', '20/11/2026', '--moneda', 'DOL'], /cotización/],
  ])('%j: se rechaza y no queda nada', async (args, says) => {
    const emits = args.some((arg) => ['--previsualizar', '--revisar'].includes(arg)) ? [] : ['--emitir'];
    const result = await run(...FC, ...args, ...emits, '--testing');

    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(says);
    expect(rows()).toEqual([]);
  });

  it('un lote se rechaza', async () => {
    const file = join(location().dataDirectory, 'lote.json');

    writeFileSync(file, JSON.stringify([{ conceptoArca: 'servicios', montoTotal: 1000 }]));

    expect(seen(await programar(['fc', '--cargar', file]))).toMatch(/un solo comprobante/);
    expect(rows()).toEqual([]);
  });

  it('sin terminal hace falta --emitir: el de la config no alcanza', async () => {
    writeConfig({ output: { emitirPorDefecto: true } });

    const result = await run(...FC, '--programar', '20/11/2026', '--testing', '--json');

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--emitir');
    expect(rows()).toEqual([]);
  });

  it.each(SERVICES)('$name, en una terminal: muestra la vista previa y pregunta', async ({ args }) => {
    const questions = person({ emit: true });

    // `person` contesta que sí a una opción que emite; la de programar es sí o no.
    const result = await run(...args, '--programar', '20/11/2026', '--testing');

    expect(questions).toHaveLength(1);
    expect(stripAnsi(questions[0]!.shown)).toMatch(/20\/11\/2026/);
    expect(seen(result)).toMatch(/No sale solo.*arcli programadas correr.*23\/11\/2026/);
    expect(states()).toEqual(['programado']);
    expect(emissions()).toEqual([]);
  });

  it.each([
    ['no', false],
    ['Ctrl+C', CTRL_C],
  ])('con %s no queda programado', async (_name, emit) => {
    person({ emit });
    await run(...FC, '--programar', '20/11/2026', '--testing');

    expect(rows()).toEqual([]);
  });
});

describe('nunca dos veces', () => {
  it('correr dos veces a la vez', async () => {
    await programada(FC);
    await programada(FE);
    on(20);

    const command = async () => {
      const { runScheduled } = await import('../scheduled-run.action');
      const { createProgram } = await import('../../program');
      const program = createProgram();
      const scheduled = program.commands.find((entry) => entry.name() === 'programadas')!;
      const correrCommand = scheduled.commands.find((entry) => entry.name() === 'correr')!;

      return () => runScheduled(correrCommand);
    };
    const [one, other] = [await command(), await command()];
    const spies = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write').mockReturnValue(true));

    await Promise.all([one(), other()]);
    spies.forEach((spy) => spy.mockRestore());

    expect(authorized()).toEqual([NEXT, NEXT]);
    expect(states()).toEqual(['emitido', 'emitido']);
  });

  it('se cortó después de tocarle y antes de mandarlo: queda a la vista y no sale solo', async () => {
    const { id } = await programada(FC);

    on(20);
    await queue().record((await queue().find(id))!, { fecha: '2026-11-20', hecho: 'toca' });

    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [] });
    expect(emissions()).toEqual([]);
    expect((await lista())[0]).toMatchObject({ estado: 'sin-enviar', id });

    // La persona lo manda, una vez.
    const retried = await run('pendientes', 'reintentar', id, '--emitir', '--testing', '--json');

    expect(jsonOf(retried)).toMatchObject({ emitidos: 1 });
    expect(authorized()).toEqual([NEXT]);
  });

  it('se cortó después de mandarlo: al reintentarlo se encuentra el emitido', async () => {
    const { id } = await programada(FC);

    on(20);
    arca().respond((operation) => {
      if (operation === 'FECAESolicitar') {
        return { corta: (voucher) => voucher };
      }

      return operation === 'FECompConsultar' && emissions().length > 0 ? { corta: () => undefined } : undefined;
    });

    const cut = await correr();

    arca().respond(() => undefined);
    expect(outcomes(cut.json)).toEqual(['sin-emitir: sin-confirmar']);
    expect(cut.code).toBe(1);
    expect((await correr()).json).toMatchObject({ emitidos: 0, resultados: [] });

    const retried = await run('pendientes', 'reintentar', id, '--emitir', '--testing', '--json');

    expect(jsonOf(retried)).toMatchObject({ yaEmitidos: 1 });
    expect(authorized()).toHaveLength(1);
  });

  it('cancelarlo mientras corre: gana uno solo', async () => {
    const { id } = await programada(FC);

    on(20);

    const pending = (await queue().find(id))!;
    const { estado } = pending;
    const [released, cancelled] = await Promise.all([
      queue().record(pending, { fecha: '2026-11-20', hecho: 'toca' }),
      queue().record(pending, { hecho: 'descartado', visto: { estado } }),
    ]);

    expect([released.kind, cancelled.kind].filter((kind) => kind === 'done')).toHaveLength(1);

    const result = await run('programadas', 'cancelar', id, '--confirmar');

    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(/No se canceló nada/);
  });
});

describe('lo que sale es lo que se vio', () => {
  it('con otro CUIT en uso, sale con el suyo y en su entorno', async () => {
    await programada(FC);
    await addOtherIssuer();
    await run('emisores', 'usar', 'estudio');
    writeFileSync(
      join(location().dataDirectory, 'datos', OTHER_CUIT, 'config.json'),
      JSON.stringify({
        ...JSON.parse(readFileSync(join(location().dataDirectory, 'datos', OTHER_CUIT, 'config.json'), 'utf8')),
        entorno: 'produccion',
      }),
    );
    on(20);

    const { json } = await correr();

    expect(json.resultados[0]).toMatchObject({ emisor: location().cuit, entorno: 'testing', resultado: 'emitido' });
    expect(lastSent()).toContain(location().cuit);
    expect(lastSent()).not.toContain(OTHER_CUIT);
  });

  it('--emisor y --produccion acotan: no emite los otros', async () => {
    await programada(FC);
    await addOtherIssuer();
    on(20);

    expect((await correr('--emisor', 'estudio')).json).toMatchObject({ emitidos: 0, resultados: [] });
    expect((await correr('--produccion')).json).toMatchObject({ emitidos: 0, resultados: [] });
    expect(emissions()).toEqual([]);
    expect(states()).toEqual(['programado']);
  });

  it('cambiar la config después no cambia el comprobante', async () => {
    await programada([...FC, '--pv', '4']);
    writeConfig({ facturacion: { conceptoArca: 'productos' }, puntoVentaPorDefecto: 9 });
    on(20);

    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(arcaLedger().authorizations[0]).toMatchObject({ number: NEXT, pointOfSale: 4 });
  });

  it('un cambio en lo guardado que lo haría distinto: no sale y dice por qué', async () => {
    const { id } = await programada(FC);

    on(20);

    const pending = (await queue().find(id))!;

    await queue().record(pending, {
      entrada: { ...pending.entrada, montoTotal: 9999 },
      fecha: '2026-11-20',
      hecho: 'toca',
    });

    const result = await run('pendientes', 'reintentar', id, '--emitir', '--testing', '--json');

    expect(jsonOf(result)).toMatchObject({ emitidos: 0 });
    expect(result.stdout).toContain('ya no quedaría igual a lo que viste');
    expect(emissions()).toEqual([]);
  });
});

describe('un ítem guardado', () => {
  const agregar = (price: string) => run('items', 'agregar', 'Abono', '--precio', price, '--alias', 'abono');
  const CON_ITEM = ['fc', '--item', '@abono|1', '--cs', '--cfinal'] as const;

  it('sale con el precio de ese día, y lo avisa', async () => {
    expect((await agregar('1000')).code).toBe(0);
    expect(await programada(CON_ITEM)).toMatchObject({ preciosDelDia: true, total: 1000 });
    expect((await run('items', 'editar', 'abono', '--precio', '1500')).code).toBe(0);
    on(20);

    const { json } = await correr();

    expect(json).toMatchObject({ emitidos: 1 });
    expect(json.avisos.join(' ')).toMatch(/\$ 1\.500: .*\$ 1\.000/);
    expect(lastSent()).toContain('1500');
  });

  it('si se borró no sale, y queda con el motivo', async () => {
    await agregar('1000');
    await programada(CON_ITEM);
    expect((await run('items', 'eliminar', 'abono', '--confirmar')).code).toBe(0);
    on(20);

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: item-guardado']);
    expect(json.resultados[0].mensaje).toMatch(/"Abono" ya no está guardado/);
    expect(code).toBe(1);
    expect(emissions()).toEqual([]);
    expect(states()).toEqual(['sin-enviar']);
  });
});

describe('tarde', () => {
  it('hasta 3 días después sale con la fecha de ese día', async () => {
    await programada(FC);
    on(23);

    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    // El período y el resto, como en la vista previa.
    expect(lastSent()).toContain('20261123');
    expect(lastSent()).toMatch(/FchServDesde\W+20261120/);
  });

  it.each([
    ['más de 3 días', '20/11/2026', new Date(Date.UTC(2026, 10, 24, 15)), /más de 3 días/],
    ['otro mes', '30/11/2026', new Date(Date.UTC(2026, 11, 1, 15)), /otro mes/],
  ])('%s: no sale, queda pendiente y dice por qué', async (_name, date, now, says) => {
    await programada(FC, date);
    vi.setSystemTime(now);

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: a-destiempo']);
    expect(json.resultados[0].mensaje).toMatch(says);
    expect(code).toBe(1);
    expect(emissions()).toEqual([]);
    expect(seen(await run('pendientes', '--testing'))).toMatch(says);
  });
});

describe('si ese día no se puede', () => {
  it('ARCA no contesta: queda pendiente, no sale solo y se puede reintentar', async () => {
    const { id } = await programada(FC);

    on(20);
    arcaIsDown(['FECompUltimoAutorizado', 'FECompConsultar', 'FECAESolicitar', 'FEDummy']);

    const { json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: arca-no-contesta']);
    arca().respond(() => undefined);
    expect((await correr()).json).toMatchObject({ resultados: [] });
    expect((await lista())[0]).toMatchObject({ error: { codigo: 'arca-no-contesta' }, estado: 'sin-enviar', id });
    expect(emissions()).toEqual([]);
  });

  it('ARCA lo rechaza: sale con 2 y queda para revisar', async () => {
    await programada(FC);
    on(20);
    arcaRejects(10_048);

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: rechazado']);
    expect(code).toBe(2);
    expect(states()).toEqual(['a-revisar']);
  });

  it('con el certificado vencido no sale ninguno, siguen programados, y ya se había avisado', async () => {
    const saved = await programada(FC, '03/01/2028');

    expect(saved.avisos.join(' ')).toMatch(/certificado.*vence/i);
    expect(jsonOf(await run('programadas', '--json')).avisos).toHaveLength(1);
    vi.setSystemTime(new Date(Date.UTC(2028, 0, 3, 15)));

    const { code, json } = await correr();

    expect(json.fallas).toEqual([expect.objectContaining({ emisor: location().cuit, programadas: 1 })]);
    expect(json.avisos.join(' ')).toMatch(/Sigue programado/);
    expect(code).toBe(1);
    expect(states()).toEqual(['programado']);
    expect(emissions()).toEqual([]);
  });

  it('el CUIT que no se puede usar no frena a los otros', async () => {
    await addOtherIssuer();
    await programada(FC, undefined, '--emisor', 'estudio');
    await programada(FC, undefined, '--emisor', location().cuit);

    const file = join(location().dataDirectory, 'datos', OTHER_CUIT, 'config.json');

    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), cert: {} }));
    on(20);

    const { json } = await correr();

    expect(json).toMatchObject({ emitidos: 1, fallas: [{ emisor: OTHER_CUIT, programadas: 1 }] });
    expect(lastSent()).toContain(location().cuit);
  });
});

describe('ver y cancelar', () => {
  it('la lista junta todos los CUIT y entornos', async () => {
    await programada(FC);
    await addOtherIssuer();
    await programada(FC, '21/11/2026', '--emisor', 'estudio');

    expect((await lista()).map(({ emisor, programadaPara }) => [emisor, programadaPara])).toEqual([
      [location().cuit, '2026-11-20'],
      [OTHER_CUIT, '2026-11-21'],
    ]);

    const text = seen(await run('programadas'));

    expect(text).toMatch(/20\/11\/2026.*21\/11\/2026/);
    expect(text).toContain('No salen solos');
  });

  it('sin ninguno lo dice', async () => {
    expect(seen(await run('programadas'))).toContain('No hay comprobantes programados');
  });

  it('ver: lo que se va a emitir', async () => {
    const { id } = await programada(FC);

    expect(seen(await run('programadas', 'ver', id.slice(0, 8)))).toMatch(/20\/11\/2026.*\$ 1\.000/);
    expect(jsonOf(await run('programadas', 'ver', id, '--json'))).toMatchObject({ datos: { montoTotal: 1000 }, id });
  });

  it('un id que no es de uno programado', async () => {
    const result = await run('programadas', 'ver', 'ffff');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('No hay un comprobante programado');
  });

  it('cancelado no sale', async () => {
    const { id } = await programada(FC);

    expect((await run('programadas', 'cancelar', id)).code).toBe(1);
    expect(states()).toEqual(['programado']);
    expect(jsonOf(await run('programadas', 'cancelar', id, '--confirmar', '--json'))).toMatchObject({
      estado: 'descartado',
    });
    on(20);
    expect((await correr()).json).toMatchObject({ resultados: [] });
    expect(emissions()).toEqual([]);
  });

  it('pendientes reintentar no lo adelanta', async () => {
    const { id } = await programada(FC);
    const result = await run('pendientes', 'reintentar', id, '--emitir', '--testing', '--json');

    expect(outcomes(jsonOf(result))).toEqual(['sin-emitir: programado']);
    expect(emissions()).toEqual([]);
  });
});

describe('sacar el CUIT de uno programado', () => {
  it('conservando los datos, avisa que no va a salir', async () => {
    await addOtherIssuer();
    await programada(FC, undefined, '--emisor', 'estudio');

    const text = seen(await run('emisores', 'eliminar', OTHER_CUIT, '--conservar-datos'));

    expect(text).toMatch(/un comprobante programado, que no va a salir/);
    // Nunca se mandó: no puede estar emitido.
    expect(text).not.toMatch(/Puede estar emitido/);
  });

  it('con los datos, no deja', async () => {
    await addOtherIssuer();
    await programada(FC, undefined, '--emisor', 'estudio');

    const result = await run('emisores', 'eliminar', OTHER_CUIT, '--con-datos');

    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(/pendiente o programado.*no se borró nada.*arcli programadas/);
    expect(await lista()).toHaveLength(1);
  });
});
