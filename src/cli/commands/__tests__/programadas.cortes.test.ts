import { readFileSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { VERIFY_LIMIT_MS } from '../../../lib/time/times';
import { pendingDatabaseFile } from '../../../testing/pending-database';

import {
  arca,
  arcaIsDown,
  discard,
  EXPIRED,
  location,
  queue,
  rowOf,
  run,
  seen,
  writeConfig,
} from './pendientes.fixture';
import {
  arcaRejects,
  authorized,
  emissions,
  FC,
  FC_ELSEWHERE,
  FE,
  NEXT,
  SERVICES,
  useRetryCommand,
} from './pendientes.reintentar.fixture';
import {
  addOtherIssuer,
  correr,
  jsonOf,
  lastSent,
  lista,
  on,
  OTHER_CUIT,
  outcomes,
  programada,
  programar,
  states,
} from './programadas.fixture';

/** Los programados cuando algo pasa en el medio: un corte, otra venta igual, la config cambiada o una base ilegible. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useRetryCommand();

const NUMBER_QUERIES = ['FECompUltimoAutorizado', 'FEXGetLast_CMP'];
const A_TO_CLIENT = [
  'fc',
  '-m',
  '1000',
  '--cs',
  '--cuit',
  '30712345671',
  '--iva-receptor',
  'responsable-inscripto',
] as const;

describe('un corte', () => {
  it('mientras se consulta ARCA siguen todos programados, y al mandar uno, los demás', async () => {
    await programada(FC);
    await programada(FC_ELSEWHERE);
    on(20);

    const during: Record<string, unknown> = {};

    arca().respond((operation) => {
      // Lo que queda guardado si el proceso muere justo ahí.
      if (NUMBER_QUERIES.includes(operation) && emissions().length === 0) {
        during.asking = states();
      } else if (operation === 'FECAESolicitar') {
        during.sending ??= states();
      }

      return undefined;
    });
    expect((await correr()).json).toMatchObject({ emitidos: 2 });
    expect(during.asking).toEqual(['programado', 'programado']);
    expect((during.sending as string[]).toSorted()).toEqual(['enviando', 'programado']);
  });

  it.each(SERVICES)(
    '$name: con Ctrl+C antes de mandarlo sigue programado, y sale en el próximo correr',
    async ({ args }) => {
      const { id } = await programada(args);

      on(20);
      vi.spyOn(process, 'kill').mockImplementation(() => true);

      let signals = 0;

      arca().respond((operation) => {
        if (NUMBER_QUERIES.includes(operation) && signals === 0) {
          signals += 1;
          process.emit('SIGINT', 'SIGINT');
        }

        return undefined;
      });

      // La señal corta el proceso: no llega a escribir nada.
      const cut = await run('programadas', 'correr');

      expect(signals).toBe(1);
      expect(cut.code).not.toBe(0);
      expect(rowOf(id)).toMatchObject({ estado: 'programado' });
      expect(emissions()).toEqual([]);

      expect((await correr()).json).toMatchObject({ emitidos: 1 });
      expect(authorized()).toEqual([NEXT]);
    },
  );

  it('con Ctrl+C mientras se manda uno, ese termina y el que sigue queda programado', async () => {
    await programada(FC);
    await programada(FC_ELSEWHERE);
    on(20);
    vi.spyOn(process, 'kill').mockImplementation(() => true);

    let signals = 0;

    arca().respond((operation) => {
      if (operation === 'FECAESolicitar' && signals === 0) {
        signals += 1;
        process.emit('SIGINT', 'SIGINT');
      }

      return undefined;
    });

    const cut = await correr();

    expect(outcomes(cut.json).toSorted()).toEqual(['emitido', 'sin-emitir: cancelado']);
    expect(JSON.stringify(cut.json)).toContain('sigue programado y sale la próxima vez');
    expect(cut.json.avisos.join(' ')).not.toContain('no se vuelve a mandar solo');
    expect(cut.code).toBe(1);
    expect(states().toSorted()).toEqual(['emitido', 'programado']);
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(authorized()).toHaveLength(2);
  });

  it('uno sin confirmar de otro día se recuerda cada vez, con el comando', async () => {
    const { id } = await programada(FC);

    on(20);
    arca().respond((operation) =>
      operation === 'FECAESolicitar' || (operation === 'FECompConsultar' && emissions().length > 0)
        ? { corta: () => undefined }
        : undefined,
    );
    await correr();
    arca().respond(() => undefined);
    vi.setSystemTime(Date.now() + EXPIRED + VERIFY_LIMIT_MS);

    for (const again of [await run('programadas', 'correr'), await run('programadas', 'correr')]) {
      expect(again.code).toBe(1);
      expect(seen(again)).toMatch(/no se sabe si se emitió/);
      expect(seen(again)).toContain(`arcli pendientes reintentar ${id.slice(0, 8)} --testing`);
    }
  });

  it('el que está mandando otro ARCLI no se da por perdido', async () => {
    const { id } = await programada(FC);

    on(20);

    let taken = false;

    arca().respond((operation) => {
      if (NUMBER_QUERIES.includes(operation) && !taken) {
        taken = true;
        void queue()
          .record({ id, intento: 0 }, { fecha: '2026-11-20', hecho: 'toca' })
          .then((outcome) => ('pending' in outcome ? queue().take(outcome.pending, lastRequest(id)) : undefined));
      }

      return undefined;
    });

    const { json } = await correr();

    expect(taken).toBe(true);
    expect(outcomes(json)).toEqual(['sin-emitir: otro-arcli-lo-emite']);
    // El número que tomó el otro puede terminar siendo el de otra venta: se nombra por su id.
    expect(json.resultados[0].mensaje).toContain(id.slice(0, 8));
    expect(json.resultados[0].mensaje).not.toContain(String(NEXT).padStart(8, '0'));
    expect(json.avisos.join(' ')).not.toContain('no se vuelve a mandar solo');
    expect(emissions()).toEqual([]);
  });
});

/** Una solicitud cualquiera de ese pendiente, con la que lo toma el otro. */
const lastRequest = (_id: string) =>
  ({
    CbteDesde: NEXT,
    CbteFch: '20261120',
    CbteHasta: NEXT,
    CbteTipo: 11,
    Concepto: 2,
    DocNro: 0,
    DocTipo: 99,
    ImpTotal: 1000,
    MonCotiz: 1,
    MonId: 'PES',
    PtoVta: 3,
  }) as never;

describe('la config cambia mientras espera', () => {
  const conItem = async (args: readonly string[]) => {
    await run('items', 'agregar', 'Abono', '--precio', '1210', '--alias', 'abono');
    await programada([...args, '--item', '@abono|1']);
    await run('items', 'editar', 'abono', '--precio', '2420');
  };

  it('B con un ítem guardado: sale con la alícuota que se vio y el precio de hoy', async () => {
    await conItem(['fb', '--cs', '--cfinal']);
    writeConfig({ alicuotaPorDefecto: '10.5' });
    on(20);

    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(lastSent()).toContain('2420');
    // 21 %: Id 5, neto 2000 e IVA 420.
    expect(lastSent()).toMatch(/AlicIva.{0,20}Id\W+5\W/);
    expect(lastSent()).toContain('420');
  });

  it('una alícuota distinta en lo guardado no sale', async () => {
    await conItem(['fb', '--cs', '--cfinal']);

    const [row] = await lista();
    const pending = (await queue().find(row!.id))!;

    on(20);
    await queue().record(pending, {
      entrada: { ...pending.entrada, alicuotaIva: '10.5' },
      fecha: '2026-11-20',
      hecho: 'toca',
    });

    const result = await run('pendientes', 'reintentar', row!.id, '--emitir', '--testing', '--json');

    expect(result.stdout).toContain('ya no quedaría igual a lo que viste');
    expect(emissions()).toEqual([]);
  });

  it('E: sale con la actividad que se vio', async () => {
    await programada(FE);
    writeConfig({ exportacion: { actividad: 620_200 } });
    on(20);

    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(lastSent()).toContain('620100');
    expect(lastSent()).not.toContain('620200');
  });
});

describe('otra venta igual', () => {
  const NOTICE = /igual programada para el 20\/11\/2026.*arcli programadas cancelar/;
  const aMano = (args: readonly string[]) => run(...args, '--emitir', '--testing', '--json');

  it('a consumidor final sin documento: avisa al emitirla y la programada sale igual', async () => {
    await programada(FC);

    const preview = jsonOf(await run(...FC, '--previsualizar', '--testing', '--json'));

    expect(preview.avisos.join(' ')).toMatch(NOTICE);
    expect(jsonOf(await aMano(FC)).avisos.join(' ')).toMatch(NOTICE);
    on(20);
    expect((await correr()).json).toMatchObject({ emitidos: 1, sinEmitir: 0 });
    expect(authorized()).toEqual([NEXT, NEXT + 1]);
  });

  it.each([
    ['fc', A_TO_CLIENT],
    ['fe', FE],
  ] as const)('%s con el receptor identificado: avisa, y la programada la decide la persona', async (_name, args) => {
    await programada(args);
    expect(jsonOf(await aMano(args)).avisos.join(' ')).toMatch(NOTICE);
    on(20);

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: dudoso']);
    expect(code).toBe(1);
    expect(authorized()).toEqual([NEXT]);
  });

  it('dos programadas iguales a consumidor final para el mismo día salen las dos', async () => {
    await programada(FC);
    await programada(FC);
    on(20);
    expect((await correr()).json).toMatchObject({ emitidos: 2, sinEmitir: 0 });
    expect(authorized()).toEqual([NEXT, NEXT + 1]);
  });

  it('la que no salió su día: avisa al emitirla a mano, y al reintentarla la decide la persona', async () => {
    const { id } = await programada(FC);
    const short = id.slice(0, 8);

    on(20);
    arcaIsDown(NUMBER_QUERIES);
    expect(outcomes((await correr()).json)).toEqual(['sin-emitir: arca-no-contesta']);
    arca().respond(() => undefined);

    const { avisos } = jsonOf(await aMano(FC));

    expect(avisos.join(' ')).toMatch(/estaba programada para el 20\/11\/2026 y no se emitió/);
    expect(avisos.join(' ')).toContain(`arcli pendientes descartar ${short} --testing`);
    expect(avisos.join(' ')).not.toContain('programadas cancelar');

    const retried = await run('pendientes', 'reintentar', short, '--emitir', '--testing', '--json');

    expect(outcomes(jsonOf(retried))).toEqual(['sin-emitir: dudoso']);
    expect(authorized()).toEqual([NEXT]);

    // Sigue sin resolver: `correr` lo recuerda y no da 0.
    const { code, json } = await correr();

    expect(code).toBe(1);
    expect(json.avisos.join(' ')).toMatch(/puede ser una venta que ya está emitida/);
    expect(json.avisos.join(' ')).not.toContain('no se emitió');
    expect(json.avisos.join(' ')).toContain(`arcli pendientes reintentar ${short} --testing`);
    // Y una tercera igual avisa con lo que se sabe.
    expect(jsonOf(await run(...FC, '--previsualizar', '--testing', '--json')).avisos.join(' ')).toMatch(
      /puede ser una venta que ya está emitida .*pendientes reintentar/,
    );
  });

  it('una sin confirmar de otro día avisa que puede estar emitida', async () => {
    const { id } = await programada(FC);

    on(20);
    arca().respond((operation) =>
      operation === 'FECAESolicitar' || (operation === 'FECompConsultar' && emissions().length > 0)
        ? { corta: () => undefined }
        : undefined,
    );
    await correr();
    arca().respond(() => undefined);

    const { avisos } = jsonOf(await run(...FC, '--previsualizar', '--testing', '--json'));

    expect(avisos.join(' ')).toMatch(/no se sabe si se emitió/);
    expect(avisos.join(' ')).toContain(`arcli pendientes reintentar ${id.slice(0, 8)} --testing`);
  });

  it('con el precio de ese día, avisa de una igual a la que no salió', async () => {
    await run('items', 'agregar', 'Abono', '--precio', '1000', '--alias', 'abono');
    await programada(['fc', '--cs', '--cfinal', '--item', '@abono|1']);
    await run('items', 'editar', 'abono', '--precio', '2000');
    on(20);
    arcaIsDown(NUMBER_QUERIES);
    await correr();
    arca().respond(() => undefined);

    const preview = await run('fc', '-m', '2000', '--cs', '--cfinal', '--previsualizar', '--testing', '--json');

    expect(jsonOf(preview).avisos.join(' ')).toMatch(/estaba programada para el 20\/11\/2026/);
  });

  it('una que ARCA rechazó se recuerda en cada correr', async () => {
    await programada(FC);
    on(20);
    arcaRejects(10_016);
    expect(outcomes((await correr()).json)).toEqual(['sin-emitir: rechazado']);
    arca().respond(() => undefined);

    const { code, json } = await correr();

    expect(code).toBe(1);
    expect(json.avisos.join(' ')).toMatch(/estaba programado para el 20\/11\/2026 y no se emitió/);
  });

  it('una distinta no avisa, ni una cancelada', async () => {
    const { id } = await programada(FC);

    expect(
      jsonOf(await run('fc', '-m', '999', '--cs', '--cfinal', '--previsualizar', '--testing', '--json')).avisos,
    ).toEqual([]);
    await run('programadas', 'cancelar', id, '--confirmar');
    expect(jsonOf(await run(...FC, '--previsualizar', '--testing', '--json')).avisos).toEqual([]);
  });

  it('programar dos veces lo mismo avisa con el id de la primera, y no frena', async () => {
    const first = await programada(FC);
    const second = await programada(FC, '25/11/2026');

    expect(first.avisos.join(' ')).not.toMatch(NOTICE);
    expect(second.avisos.join(' ')).toMatch(NOTICE);
    expect(second.avisos.join(' ')).toContain(first.id.slice(0, 8));
    expect(seen(await programar(FC, '26/11/2026'))).toMatch(NOTICE);
    expect(states()).toEqual(['programado', 'programado', 'programado']);
  });
});

it('pendientes descartar no toca una programada, y dice cómo cancelarla', async () => {
  const { id } = await programada(FC);
  const { code, json } = await discard(id, '--testing');

  expect(json.resultados[0]).toMatchObject({ motivo: 'programado', resultado: 'sin-descartar' });
  expect(json.resultados[0]!.mensaje).toContain(`arcli programadas cancelar ${id.slice(0, 8)}`);
  expect(code).toBe(1);
  expect(states()).toEqual(['programado']);
});

it('cancelar una que se está enviando', async () => {
  const { id } = await programada(FC);

  await queue().record((await queue().find(id))!, { fecha: '2026-11-18', hecho: 'toca' });
  await queue().take((await queue().find(id))!, lastRequest(id));

  const text = seen(await run('programadas', 'cancelar', id, '--confirmar'));

  expect(text).toContain('se está enviando a ARCA');
  expect(text).not.toContain('ya pasó su día');
});

describe('con la base de otro CUIT ilegible', () => {
  const damaged = async () => {
    await addOtherIssuer();
    await programada(FC, undefined, '--emisor', 'estudio');

    const mine = await programada(FC, undefined, '--emisor', location().cuit);
    const file = pendingDatabaseFile({ ...location(), cuit: OTHER_CUIT });

    // Dañada hace rato: una recién cortada puede ser otra que se está copiando, y se espera.
    truncateSync(file, 100);
    utimesSync(file, 1, 1);

    return mine.id as string;
  };

  it('la lista, ver y cancelar andan para los demás, y lo avisan', async () => {
    const id = await damaged();
    const list = jsonOf(await run('programadas', '--json'));

    expect(list.programadas).toEqual([expect.objectContaining({ id })]);
    expect(list.avisos.join(' ')).toMatch(/dañada/);
    expect(seen(await run('programadas'))).toMatch(/dañada/);
    expect(jsonOf(await run('programadas', 'ver', id, '--json'))).toMatchObject({ avisos: [expect.any(String)], id });
    expect(jsonOf(await run('programadas', 'cancelar', id, '--confirmar', '--json'))).toMatchObject({
      avisos: [expect.stringMatching(/dañada/)],
      estado: 'descartado',
    });
  });

  it('uno que no está en las otras dice que puede estar en esa', async () => {
    await damaged();

    const result = await run('programadas', 'ver', 'ffff', '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr).sugerencia).toMatch(/dañada/);
  });
});

it('avisa de los dos certificados que vencen antes, el general y el de exportación', async () => {
  const { dataDirectory } = location();
  const exportCert = join(dataDirectory, 'exportacion.pem');

  writeFileSync(exportCert, readFileSync(join(dataDirectory, 'cert.pem')));
  writeConfig({
    exportacion: {
      actividad: 620_100,
      cert: { testing: exportCert },
      key: { testing: join(dataDirectory, 'key.pem') },
    },
  });
  await programada(FC, '03/01/2028');
  await programada(FE, '03/01/2028');

  const { avisos } = jsonOf(await run('programadas', '--json'));

  expect(avisos).toHaveLength(2);
  expect(avisos.join(' ')).toContain('exportación');
});
