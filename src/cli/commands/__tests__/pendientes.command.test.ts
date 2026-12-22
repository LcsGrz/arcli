import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, truncateSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { EMPTY_AFTER_MS, SENDING_EXPIRES_MS } from '../../../modules/pending/pending-times';
import type { SqlitePendingStoreOptions } from '../../../services/data';
import { pendingDatabaseFile } from '../../../testing/pending-database';

import {
  arca,
  arcaIsDown,
  CAE,
  EXPIRED,
  exportInvoice,
  HALF_MATCH,
  IN_FLIGHT,
  invoice,
  location,
  MINUTE,
  neverSent,
  NO_ANSWER,
  plain,
  rowOf,
  type Run,
  run,
  seen,
  sent,
  usePendingCommands,
  writeConfig,
} from './pendientes.fixture';

/**
 * `arcli pendientes`: los comprobantes que quedaron sin confirmar, sin preguntarle nada a ARCA. `descartar`, en
 * pendientes.descartar.test.ts.
 *
 * Se supone que el CLI abre la cola con `openSqlitePendingStore` del paquete de datos: la falla al vaciar se simula ahí.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

const data = vi.hoisted(() => ({ failsToEmpty: false }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions) => {
      const store = actual.openSqlitePendingStore(options);

      return data.failsToEmpty ? { ...store, emptyClosed: () => Promise.reject(new Error('falla al vaciar')) } : store;
    },
  };
});

usePendingCommands();

interface ListJson {
  readonly avisos: readonly string[];
  readonly entorno: string;
  readonly pendientes: ReadonlyArray<Record<string, unknown>>;
}

function listOf({ code, stderr, stdout }: Run): ListJson {
  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as ListJson;
}

const listed = async (...args: readonly string[]) => listOf(await run('pendientes', '--json', ...args));
const numbers = async (...args: readonly string[]) => (await listed(...args)).pendientes.map(({ numero }) => numero);

describe('arcli pendientes', () => {
  it('sin ninguno lo dice, sale 0 y no crea la base', async () => {
    const result = await run('pendientes');

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/no (hay|tenés|quedó|quedan?) .*pendiente/i);
    expect(await listed()).toEqual({ avisos: [], entorno: 'testing', pendientes: [] });
    expect(existsSync(pendingDatabaseFile(location()))).toBe(false);
    expect(existsSync(join(location().dataDirectory, 'datos'))).toBe(false);
  });

  it('en texto: qué comprobante es, a quién, por cuánto, cuándo y qué pasó', async () => {
    const uncertain = await sent(invoice(), {
      agoMs: 4 * EXPIRED,
      contexto: { receptorNombre: 'Juana Prueba' },
    });
    const doubtful = await sent(exportInvoice(), { agoMs: 3 * EXPIRED, events: [NO_ANSWER, HALF_MATCH] });
    const unsent = await neverSent(2 * EXPIRED);
    const result = await run('pendientes');
    const text = plain(result.stdout);

    expect(result.code).toBe(0);
    expect(text).toMatch(/Factura C/);
    expect(text).toMatch(/0*2-0*41\b/);
    expect(text).toMatch(/Juana Prueba|12\.?345\.?678/);
    expect(text).toMatch(/\$ ?1\.234,35/);
    expect(text).toMatch(/Factura (de exportación )?E/);
    expect(text).toMatch(/0*3-0*7\b/);
    expect(text).toContain('Acme Inc.');
    expect(text).toMatch(/100,50 USD/);
    expect(text).toContain('18/11/2026');
    expect(text).toMatch(/sin confirmar/i);
    expect(text).toMatch(/revis/i);
    expect(text).toMatch(/sin enviar|no se (envió|mandó|llegó)/i);

    // Con lo que se ve alcanza para descartarlo.
    for (const { id } of [uncertain, doubtful, unsent]) {
      expect(text).toContain(id.slice(0, 8));
    }
  });

  it('no consulta a ARCA: anda sin conexión y sin el certificado', async () => {
    await sent(invoice());
    await sent(invoice(42), { agoMs: IN_FLIGHT, events: [] });
    arcaIsDown(['loginCms', 'FECompConsultar']);
    writeConfig({ cert: {}, key: {} });

    expect(await numbers()).toEqual([41]);
    expect((await run('pendientes')).code).toBe(0);
    expect(arca().requests).toEqual([]);
  });

  it('del más viejo al más nuevo, sin importar el número ni el estado', async () => {
    await sent(invoice(43), { agoMs: 2 * EXPIRED });
    await sent(exportInvoice(7), { agoMs: 4 * EXPIRED });
    await neverSent(3 * EXPIRED);
    await sent(invoice(41));

    expect(await numbers()).toEqual([7, null, 43, 41]);
  });

  it.each([
    ['más nuevo que el límite no figura', SENDING_EXPIRES_MS - 1000, []],
    ['más viejo figura como sin confirmar', SENDING_EXPIRES_MS + 1000, [{ estado: 'sin-confirmar', numero: 41 }]],
  ])('uno que se está enviando: %s', async (_name, agoMs, expected) => {
    await sent(invoice(), { agoMs, events: [] });

    const { pendientes } = await listed();

    expect(pendientes).toHaveLength(expected.length);
    expect(pendientes).toMatchObject(expected);
  });

  it('los emitidos y los descartados no figuran', async () => {
    await sent(invoice(41), { events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 }] });
    await sent(invoice(42), { events: [NO_ANSWER, { hecho: 'numero-libre' }, { hecho: 'descartado' }] });

    expect(await listed()).toEqual({ avisos: [], entorno: 'testing', pendientes: [] });
  });

  it('los del otro entorno no se mezclan, y una línea dice que hay', async () => {
    await sent(invoice(41));
    await sent(invoice(42), { agoMs: 2 * EXPIRED, environment: 'produccion' });
    await sent(invoice(43), { environment: 'produccion' });

    expect(await listed('--testing')).toMatchObject({ entorno: 'testing', pendientes: [{ numero: 41 }] });
    expect(await listed('--produccion')).toMatchObject({
      entorno: 'produccion',
      pendientes: [{ numero: 42 }, { numero: 43 }],
    });

    const text = seen(await run('pendientes'));

    expect(text).toMatch(/2 [^.]*producción|producción[^.]* 2\b/i);
    expect(text).toContain('arcli pendientes --produccion');
  });

  it('sin ninguno en este entorno, la línea del otro sale igual; sin ninguno en el otro, no sale', async () => {
    await sent(invoice(42), { environment: 'produccion' });

    expect(seen(await run('pendientes'))).toContain('arcli pendientes --produccion');
    expect(seen(await run('pendientes', '--produccion'))).not.toContain('arcli pendientes --testing');
  });

  it('con --json, los del otro entorno van en `avisos`', async () => {
    await sent(invoice(42), { environment: 'produccion' });

    const { avisos } = await listed();

    expect(avisos).toEqual([expect.stringMatching(/1 .*producción.*arcli pendientes --produccion/)]);
    expect((await listed('--produccion')).avisos).toEqual([]);
  });
});

describe('el --json, byte a byte', () => {
  it('pendientes: cada estado, con todas las claves', async () => {
    const pendings = [
      await sent(invoice(), { agoMs: 4 * EXPIRED }),
      await sent(exportInvoice(), { agoMs: 3 * EXPIRED, events: [NO_ANSWER, HALF_MATCH] }),
      await neverSent(2 * EXPIRED),
      await sent(invoice(42, { DocNro: 0, DocTipo: 99 }), { events: [] }),
    ];
    const { code, stderr, stdout } = await run('pendientes', '--json');
    const withoutIds = pendings.reduce((text, { id }, index) => text.replace(id, `<id-${index + 1}>`), stdout);

    await expect(
      [
        '$ arcli pendientes --json',
        `exit: ${code}`,
        '--- stdout ---',
        withoutIds.trim(),
        '--- stderr ---',
        stderr,
      ].join('\n'),
    ).toMatchFileSnapshot('../../__tests__/__golden__/pendientes.txt');
  });

  it('descartar: uno de cada resultado, con todas las claves', async () => {
    const free = await sent(invoice(41));
    const recent = await sent(invoice(42), { agoMs: IN_FLIGHT });
    const issued = await sent(invoice(43), {
      events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 43 }],
    });
    const ids = [free.id, recent.id, issued.id, 'no-es-un-id'];
    const { code, stdout } = await run('pendientes', 'descartar', ...ids, '--confirmar', '--json');
    // Su texto no es contrato; que esté, sí.
    const same = {
      cae: null,
      mensaje: expect.stringMatching(/\S/) as string,
      motivo: null,
      puntoVenta: 2,
      tipoArca: 11,
    };

    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toEqual({
      avisos: [],
      descartados: 1,
      entorno: 'testing',
      resultados: [
        { ...same, id: free.id, numero: 41, resultado: 'descartado' },
        { ...same, id: recent.id, motivo: 'en-viaje', numero: 42, resultado: 'sin-descartar' },
        { ...same, cae: CAE, id: issued.id, numero: 43, resultado: 'ya-emitido' },
        {
          ...same,
          id: 'no-es-un-id',
          motivo: 'no-existe',
          numero: null,
          puntoVenta: null,
          resultado: 'sin-descartar',
          tipoArca: null,
        },
      ],
      sinDescartar: 2,
      yaEmitidos: 1,
    });
  });
});

describe('al abrirlo se vacían los cerrados viejos', () => {
  const issuedAgo = (agoMs: number, number: number) =>
    sent(invoice(number), {
      agoMs,
      contexto: { receptorNombre: 'Juana Prueba' },
      events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: number }],
    });

  it.each([
    ['la lista', ['pendientes']],
    ['descartar', ['pendientes', 'descartar', 'no-es-un-id', '--confirmar']],
  ])('%s: los que pasaron el plazo, y los otros no', async (_name, args) => {
    const old = await issuedAgo(EMPTY_AFTER_MS + MINUTE, 41);
    const recent = await sent(invoice(42), {
      agoMs: EMPTY_AFTER_MS - MINUTE,
      events: [NO_ANSWER, { hecho: 'numero-libre' }, { hecho: 'descartado' }],
    });

    await run(...args);

    expect(rowOf(old.id)).toMatchObject({
      cae: CAE,
      contexto: null,
      entrada: null,
      estado: 'emitido',
      solicitud: null,
    });
    expect(rowOf(recent.id).entrada).not.toBeNull();
  });

  it('si falla, lista y descarta igual', async () => {
    const { id } = await sent(invoice());

    data.failsToEmpty = true;

    try {
      expect(await numbers()).toEqual([41]);
      expect((await run('pendientes', 'descartar', id, '--confirmar', '--json')).code).toBe(0);
      expect(rowOf(id).estado).toBe('descartado');
    } finally {
      data.failsToEmpty = false;
    }
  });
});

describe('con la base dañada', () => {
  // Dañada hace rato: una recién cortada puede ser otra que se está copiando, y se espera.
  function damage(): string {
    const file = pendingDatabaseFile(location());

    truncateSync(file, 100);
    utimesSync(file, 1, 1);

    return file;
  }

  it.each<[string, (id: string) => readonly string[]]>([
    ['la lista', () => ['pendientes']],
    ['descartar', (id) => ['pendientes', 'descartar', id, '--confirmar']],
    ['descartar uno que no parece un id', () => ['pendientes', 'descartar', 'no-es-un-id', '--confirmar']],
  ])('%s da el error, también la segunda vez, y no toca el archivo', async (_name, argsFor) => {
    const { id } = await sent(invoice(), {
      agoMs: EMPTY_AFTER_MS + EXPIRED,
      events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 }],
    });
    const file = damage();
    const before = readFileSync(file);

    for (const flags of [[], ['--json'], ['--json'], []]) {
      const result = await run(...argsFor(id), ...flags);

      expect(result).toMatchObject({ code: 1, stdout: '' });

      if (flags.length > 0) {
        expect(JSON.parse(result.stderr)).toMatchObject({
          codigo: 'LOCAL_DATA_ERROR',
          detalles: { motivo: 'danada' },
        });
      } else {
        expect(plain(result.stderr)).toContain('La base de pendientes de testing está dañada');
      }
    }

    expect(readFileSync(file)).toEqual(before);
    expect(readdirSync(dirname(file))).toEqual(['pendientes.db']);
    expect(arca().requests).toEqual([]);
  });

  it('una de otro entorno no se reemplaza: no promete que se empieza otra y dice qué hacer', async () => {
    await sent(invoice());

    const target = pendingDatabaseFile(location('produccion'));

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(pendingDatabaseFile(location()), target);

    const { code, stderr } = await run('pendientes', '--produccion', '--json');
    const error = JSON.parse(stderr) as Record<string, string>;

    expect(code).toBe(1);
    expect(error).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'otra-base' } });
    expect(error.sugerencia).not.toMatch(/se empieza una nueva/);
    expect(error.sugerencia).toMatch(/no se guardan .*`pendientes\.db`/);
    // Lo mismo en `arcli datos`.
    expect(seen(await run('datos', '--produccion'))).toContain(plain(error.sugerencia!));
  });
});

describe('arcli datos', () => {
  it('muestra pendientes.db de cada entorno, con cuántos siguen pendientes', async () => {
    await sent(invoice(41));
    await sent(invoice(42), { events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 42 }] });
    await sent(invoice(43), { environment: 'produccion' });
    await sent(exportInvoice(), { environment: 'produccion' });

    const { bases } = JSON.parse((await run('datos', '--json')).stdout) as {
      readonly bases: ReadonlyArray<Record<string, unknown>>;
    };
    const pendings = bases.filter(({ base }) => base === 'pendientes');

    expect(pendings).toHaveLength(2);
    expect(pendings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entorno: 'testing', existe: true, problema: null, registros: 1 }),
        expect.objectContaining({ entorno: 'produccion', existe: true, problema: null, registros: 2 }),
      ]),
    );
    expect(seen(await run('datos'))).toMatch(/pendientes/i);
  });

  it('la muestra solo donde existe', async () => {
    await sent(invoice(), { environment: 'produccion' });

    const { bases } = JSON.parse((await run('datos', '--json')).stdout) as {
      readonly bases: ReadonlyArray<Record<string, unknown>>;
    };

    expect(bases.filter(({ base }) => base === 'pendientes')).toMatchObject([{ entorno: 'produccion' }]);
    expect(seen(await run('datos', '--testing'))).not.toMatch(/pendientes/i);
  });
});

describe('la ayuda y el autocompletado', () => {
  it('pendientes y descartar, con sus flags', async () => {
    const list = seen(await run('pendientes', '--ayuda'));
    const discarding = seen(await run('pendientes', 'descartar', '--ayuda'));

    expect(list).toContain('descartar');
    expect(list).toContain('--produccion');
    expect(discarding).toContain('--confirmar');
    expect(discarding).toContain('--json');
    // Lo que nadie esperaría de "descartar".
    expect(discarding).toMatch(/consulta/i);
  });

  it('__completar los ofrece', async () => {
    expect((await run('__completar', '--', 'pend')).stdout.split('\n')).toContain('pendientes');
    expect((await run('__completar', '--', 'pendientes', 'desc')).stdout.split('\n')).toContain('descartar');
  });
});
