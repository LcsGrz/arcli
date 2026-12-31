import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { maskPath } from '../../../lib/paths/mask-path';
import { stripAnsi } from '../../../ui/primitives';
import type { LocalDatabaseStatus, LocalDataStatus } from '../local-data-status';
import * as presenter from '../local-data-status.presenter';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Comandos" y "JSON"): el presenter de `arcli datos`, que también usa
 * Configuración > Datos locales del asistente. Recibe datos (lo que describen los adaptadores de las dos bases) y
 * devuelve el panel o el JSON; no toca el disco.
 *
 * src/modules/local-data/local-data-status.presenter.ts (como pdf.presenter.ts y config.presenter.ts), con
 * `formatLocalDataStatusAsText(status)` y `serializeLocalDataStatus(status)` sobre la vista `LocalDataStatus`
 * (local-data-status.ts). La vista trae rutas absolutas y el presenter las enmascara con `maskPath`, en el texto y en
 * el JSON (como `config --json`, decidido el 1/12).
 */

const CUIT = '20111111112';
/** Una carpeta de usuario ficticia: no tiene que salir en el texto. */
const HOME = join('/', 'Users', 'ana-ficticia', 'Library', 'Preferences');
const FOLDER = join(HOME, 'arcli', 'datos', CUIT);
const MB_1_2 = Math.round(1.2 * 1024 * 1024);
const MB_1_1 = Math.round(1.1 * 1024 * 1024);

/** El ejemplo del diseño: producción con base y copia, testing sin base y clientes con una apartada. */
const STATUS: LocalDataStatus = {
  backupsEnabled: true,
  cuit: CUIT,
  databases: [
    {
      base: 'comprobantes',
      environment: 'produccion',
      exists: true,
      lastBackup: {
        // 09:14 en Argentina.
        createdAt: '2026-12-01T12:14:00.000Z',
        kind: 'daily',
        path: join(FOLDER, 'produccion', 'copias', 'comprobantes-2026-12-01-091400.db'),
        sizeBytes: MB_1_1,
      },
      records: 148,
      setAside: [],
      sizeBytes: MB_1_2,
    },
    { base: 'comprobantes', environment: 'testing', exists: false, records: 0, setAside: [] },
    {
      base: 'clientes',
      environment: null,
      exists: true,
      lastBackup: {
        createdAt: '2026-11-30T21:02:00.000Z',
        kind: 'daily',
        path: join(FOLDER, 'copias', 'clientes-2026-11-30-180200.db'),
        sizeBytes: 52 * 1024,
      },
      records: 12,
      setAside: [join(FOLDER, 'clientes.danada-2026-11-28-100200.db')],
      sizeBytes: 56 * 1024,
    },
  ],
  folder: FOLDER,
};

/** El texto sin color ni bordes, con los espacios juntos; el separador `·` también en ASCII (`-`). */
const plain = (text: string) =>
  stripAnsi(text)
    .replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ')
    .replace(/ - /g, ' · ');

const text = (status = STATUS) => plain(presenter.formatLocalDataStatusAsText(status));

describe('el panel de arcli datos (DATOS-1)', () => {
  // El título del panel va en mayúscula: lo pone el panel (docs/design-system.md, "Paneles").
  it('cada base con su título: comprobantes por entorno y clientes de los dos', () => {
    const shown = text();

    expect(shown).toContain('DATOS LOCALES');
    expect(shown).toContain('Comprobantes · producción');
    expect(shown).toContain('Comprobantes · testing');
    expect(shown).toContain('Clientes e ítems (ambos entornos)');
    expect(shown.indexOf('Comprobantes · producción')).toBeLessThan(shown.indexOf('Comprobantes · testing'));
    expect(shown.indexOf('Comprobantes · testing')).toBeLessThan(shown.indexOf('Clientes e ítems (ambos entornos)'));
  });

  it('la base con su tamaño y la cantidad, y la última copia con fecha argentina, tipo y tamaño', () => {
    const shown = text();

    expect(shown).toContain('1,2 MB · 148 comprobantes');
    expect(shown).toContain('01/12/2026 09:14 · diaria · 1,1 MB');
    expect(shown).toContain('56 KB · 12 clientes');
    expect(shown).toContain('30/11/2026 18:02 · diaria · 52 KB');
  });

  // Los ítems están en la misma base que los clientes: se cuentan aparte, sin sumarlos.
  it.each([
    [1, '12 clientes y 1 ítem'],
    [5, '12 clientes y 5 ítems'],
  ])('la de clientes dice también cuántos ítems hay: %i', (items, expected) => {
    const databases = STATUS.databases.map((database) =>
      database.base === 'clientes' ? { ...database, items } : database,
    );

    expect(text({ ...STATUS, databases })).toContain(expected);
  });

  it('una base que no está dice cuándo se crea', () => {
    expect(text()).toMatch(/Comprobantes · testing Base Todavía no hay: se crea al emitir o consultar/);
  });

  // Decidido el 9/12/2026: sin la base ni `.db`, y con una sola, sin cantidad; una `danada-…` vieja se ve `rota-…`.
  it('una apartada, con su nombre corto y sin cantidad (nunca se borran)', () => {
    const shown = text();

    expect(shown).toContain('Apartadas rota-2026-11-28-100200');
    expect(shown).not.toContain('Apartadas (');
    expect(shown).not.toContain('clientes.danada');
    expect(shown).not.toContain('(rota');
  });

  // A 40 columnas el más largo no se parte: antes iba entre paréntesis y con la base (41 a 47 caracteres).
  it('a 40 columnas, el nombre de la apartada más largo va entero en una línea', () => {
    const clients = STATUS.databases[2] as LocalDatabaseStatus;
    const setAside = [join(FOLDER, 'clientes.reemplazada-2026-11-28-100200.db')];

    process.stdout.columns = 40;

    try {
      const lines = stripAnsi(
        presenter.formatLocalDataStatusAsText({ ...STATUS, databases: [{ ...clients, setAside }] }),
      ).split('\n');

      expect(lines.filter((line) => line.length > 40)).toEqual([]);
      expect(lines).toContain('│      reemplazada-2026-11-28-100200   │');
    } finally {
      process.stdout.columns = undefined as never;
    }
  });

  // Con más de una, la cantidad en la etiqueta. Hasta tres se nombran todas; con más, la más nueva (la última).
  it.each([
    [2, 'Apartadas (2) rota-2026-11-21-100000, reemplazada-2026-11-22-100000'],
    [3, 'Apartadas (3) rota-2026-11-21-100000, rota-2026-11-22-100000, reemplazada-2026-11-23-100000'],
    [4, 'Apartadas (4) la más nueva: reemplazada-2026-11-24-100000 Las copias diarias'],
  ])('con %i apartadas: %s', (count, expected) => {
    const clients = STATUS.databases[2] as LocalDatabaseStatus;
    const setAside = Array.from({ length: count }, (_, index) =>
      join(FOLDER, `clientes.${index === count - 1 ? 'reemplazada' : 'rota'}-2026-11-2${index + 1}-100000.db`),
    );
    const shown = plain(
      presenter.formatLocalDataStatusAsText({
        ...STATUS,
        databases: [{ ...clients, problem: 'damaged', setAside }],
      }),
    );

    expect(shown).toContain(expected);
  });

  it('una base que está pero sin copias: Última copia, todavía no hay', () => {
    const production = STATUS.databases[0] as LocalDatabaseStatus;
    const withoutBackup: LocalDatabaseStatus = {
      base: production.base,
      environment: production.environment,
      exists: true,
      records: production.records,
      setAside: [],
      sizeBytes: MB_1_2,
    };

    expect(plain(presenter.formatLocalDataStatusAsText({ ...STATUS, databases: [withoutBackup] }))).toMatch(
      /148 comprobantes Última copia Todavía no hay/,
    );
  });

  it('la carpeta enmascarada, sin la del usuario', () => {
    const shown = text();

    expect(shown).toMatch(/Carpeta \S*datos\/20111111112/);
    expect(shown).not.toContain('ana-ficticia');
  });

  // Cómo cambiarlo va en la leyenda, debajo del panel, no en el valor (galería de la 2.7).
  it.each([
    [true, /Copias diarias Sí .*Las copias diarias se apagan con `arcli config establecer copias no`\.$/],
    [false, /Copias diarias No .*Las copias diarias se prenden con `arcli config establecer copias si`\.$/],
  ])('copias en %s: lo dice y, en la leyenda, cómo cambiarlo', (backupsEnabled, expected) => {
    expect(plain(presenter.formatLocalDataStatusAsText({ ...STATUS, backupsEnabled })).trim()).toMatch(expected);
  });
});

describe('una base que no se puede leer, en el panel (DATOS-1, decidido el 2/12)', () => {
  const LAST = {
    createdAt: '2026-11-30T21:02:00.000Z',
    kind: 'daily' as const,
    path: join(FOLDER, 'testing', 'copias', 'comprobantes-2026-11-30-180200.db'),
    sizeBytes: 2048,
  };
  const unreadable = (
    problem: LocalDatabaseStatus['problem'],
    {
      base = 'comprobantes',
      lastBackup,
      setAside = [],
    }: {
      base?: 'clientes' | 'comprobantes';
      lastBackup?: LocalDatabaseStatus['lastBackup'];
      setAside?: readonly string[];
    } = {},
  ) =>
    plain(
      presenter.formatLocalDataStatusAsText({
        ...STATUS,
        databases: [
          {
            base,
            environment: base === 'clientes' ? null : 'testing',
            exists: true,
            problem,
            records: null,
            setAside,
            sizeBytes: 100,
            ...(lastBackup === undefined ? {} : { lastBackup }),
          },
        ],
      }),
    );

  // En el panel, solo el estado; qué pasó y qué hacer, en un aviso debajo (galería de la 2.7, `danada-aviso`).
  it('dañada: en el panel solo "Dañada", el tamaño, y debajo el aviso con la base y cómo volver a la copia', () => {
    const shown = unreadable('damaged', { lastBackup: LAST });

    expect(shown).toContain('Base Dañada Tamaño 100 B');
    expect(shown).toContain(
      'BASE DAÑADA La base de comprobantes de testing está dañada. Volvé a la última copia con `arcli datos restaurar ultima --testing`.',
    );
    expect(shown).not.toContain('Qué hacer');
    expect(shown).not.toContain('damaged');
  });

  it('de clientes, la sugerencia lleva --clientes', () => {
    const shown = unreadable('mismatch', { base: 'clientes', lastBackup: LAST });

    expect(shown).toContain('Base De otra base: no se puede leer');
    expect(shown).toContain('`arcli datos restaurar ultima --clientes`');
    expect(shown).toContain('La base de clientes e ítems es de otro CUIT o no es una base de clientes e ítems.');
    expect(shown).not.toContain('otro entorno');
  });

  it('sin copias no sugiere restaurar: dice que no hay a cuál volver', () => {
    const shown = unreadable('damaged');

    expect(shown).toContain('está dañada. No hay copias para volver a una.');
    expect(shown).not.toContain('restaurar');
  });

  it('de otra base y sin copias: tampoco sugiere restaurar', () => {
    const shown = unreadable('mismatch');

    expect(shown).toContain('No hay copias para volver a una.');
    expect(shown).not.toContain('restaurar');
  });

  // Una carpeta en el lugar de la base: no hay tamaño que mostrar (ni `NaN B`).
  it('sin tamaño conocido no hay fila Tamaño', () => {
    const shown = plain(
      presenter.formatLocalDataStatusAsText({
        ...STATUS,
        databases: [
          {
            base: 'comprobantes',
            environment: 'testing',
            exists: true,
            problem: 'unavailable',
            records: null,
            setAside: [],
          },
        ],
      }),
    );

    expect(shown).toContain('Base No se pudo abrir');
    expect(shown).toContain('No se pudo abrir la base de comprobantes de testing o su carpeta.');
    expect(shown).not.toContain('Tamaño');
    expect(shown).not.toContain('NaN');
  });

  it('el orden: Base, Tamaño, Última copia, Apartadas y, debajo del panel, el aviso', () => {
    const shown = unreadable('damaged', {
      lastBackup: LAST,
      setAside: [join(FOLDER, 'testing', 'comprobantes.danada-x.db')],
    });
    const order = ['Base Dañada', 'Tamaño', 'Última copia', 'Apartadas', 'BASE DAÑADA'].map((label) =>
      shown.indexOf(label),
    );

    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it.each([
    ['newer-version', 'De un ARCLI más nuevo', 'la escribió un ARCLI más nuevo', 'Actualizá ARCLI'],
    ['locked', 'La está usando otro ARCLI', 'la está usando otro ARCLI', 'reintentá en un rato'],
    ['unavailable', 'No se pudo abrir', 'No se pudo abrir la base de comprobantes de testing', 'Revisá los permisos'],
  ] as const)('%s: su estado, su motivo y lo que lo arregla, no restaurar', (problem, status, reason, suggestion) => {
    const shown = unreadable(problem, { lastBackup: LAST });

    expect(shown).toContain(`Base ${status}`);
    expect(shown).toContain('NO SE PUEDE LEER');
    expect(shown).toContain(reason);
    expect(shown).toContain(suggestion);
    expect(shown).not.toContain('restaurar ultima');
  });
});

describe('el JSON de arcli datos (DATOS-1)', () => {
  it('la forma aprobada: registros en las dos bases, entorno null en clientes y nombres sin ruta', () => {
    expect(presenter.serializeLocalDataStatus(STATUS)).toEqual({
      bases: [
        {
          apartadas: [],
          base: 'comprobantes',
          bytes: MB_1_2,
          entorno: 'produccion',
          existe: true,
          problema: null,
          registros: 148,
          ultimaCopia: {
            bytes: MB_1_1,
            fecha: '2026-12-01T12:14:00.000Z',
            nombre: 'comprobantes-2026-12-01-091400.db',
            tipo: 'diaria',
          },
        },
        {
          apartadas: [],
          base: 'comprobantes',
          bytes: null,
          entorno: 'testing',
          existe: false,
          problema: null,
          registros: 0,
          ultimaCopia: null,
        },
        {
          apartadas: ['clientes.danada-2026-11-28-100200.db'],
          base: 'clientes',
          bytes: 56 * 1024,
          entorno: null,
          existe: true,
          problema: null,
          registros: 12,
          ultimaCopia: {
            bytes: 52 * 1024,
            fecha: '2026-11-30T21:02:00.000Z',
            nombre: 'clientes-2026-11-30-180200.db',
            tipo: 'diaria',
          },
        },
      ],
      carpeta: maskPath(FOLDER),
      copias: true,
      cuit: CUIT,
    });
  });

  it('una copia de antes de migrar sale con tipo antes-de-migrar', () => {
    const production = STATUS.databases[0] as LocalDatabaseStatus;
    const status: LocalDataStatus = {
      ...STATUS,
      databases: [
        {
          ...production,
          lastBackup: {
            createdAt: '2026-11-25T15:00:00.000Z',
            kind: 'migration',
            path: join(FOLDER, 'produccion', 'copias', 'comprobantes-2026-11-25-120000-antes-de-1001.db'),
            sizeBytes: 10,
          },
        },
      ],
    };

    expect(presenter.serializeLocalDataStatus(status)).toMatchObject({
      bases: [{ ultimaCopia: { nombre: 'comprobantes-2026-11-25-120000-antes-de-1001.db', tipo: 'antes-de-migrar' } }],
    });
  });

  it('una base que no se puede leer: problema con el vocabulario de guardadoLocal y registros null', () => {
    const status: LocalDataStatus = {
      ...STATUS,
      databases: [
        {
          base: 'clientes',
          environment: null,
          exists: true,
          problem: 'damaged',
          records: null,
          setAside: [join(FOLDER, 'clientes.danada-2026-11-28-100200.db')],
          sizeBytes: 100,
        },
      ],
    };

    expect(presenter.serializeLocalDataStatus(status).bases).toEqual([
      {
        apartadas: ['clientes.danada-2026-11-28-100200.db'],
        base: 'clientes',
        bytes: 100,
        entorno: null,
        existe: true,
        problema: 'danada',
        registros: null,
        ultimaCopia: null,
      },
    ]);
  });
});
