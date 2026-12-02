import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { maskPath } from '../../../lib/paths/mask-path';
import { importPending } from '../../../testing/pending-module';
import { stripAnsi } from '../../../ui/primitives';
import type { ArcliEnvironment } from '../../config/config.schemas';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Comandos" y "JSON"): el presenter de `arcli datos`, que también usa
 * Configuración > Datos locales del asistente. Recibe datos (lo que describen los adaptadores de las dos bases) y
 * devuelve el panel o el JSON; no toca el disco.
 *
 * Se supone src/modules/local-data/local-data-status.presenter.ts (como pdf.presenter.ts y config.presenter.ts) con
 * `formatLocalDataStatusAsText(status)` y `serializeLocalDataStatus(status)`, y la vista `LocalDataStatus` de abajo.
 * La vista trae rutas absolutas y el presenter las enmascara con `maskPath`, en el texto y en el JSON (como
 * `config --json`, decidido el 1/12). Si la implementación elige otros nombres, se cambian acá sin tocar las
 * aserciones.
 */

/** Una copia, como la da `listVoucherBackups` (y `listClientBackups`). */
interface LocalDataBackupView {
  readonly createdAt: string;
  readonly kind: 'daily' | 'migration';
  readonly path: string;
  readonly sizeBytes: number;
}

interface LocalDatabaseStatus {
  readonly base: 'clientes' | 'comprobantes';
  /** `null` en clientes: una base por CUIT para los dos entornos. */
  readonly environment: ArcliEnvironment | null;
  readonly exists: boolean;
  readonly sizeBytes?: number;
  /** Comprobantes vigentes o clientes sin eliminar. */
  readonly records: number;
  readonly lastBackup?: LocalDataBackupView;
  /** Las apartadas, con su ruta. */
  readonly setAside: readonly string[];
}

interface LocalDataStatus {
  readonly cuit: string;
  /** `datos/<CUIT>/`, absoluta. */
  readonly folder: string;
  /** La clave `copias`. */
  readonly backupsEnabled: boolean;
  readonly databases: readonly LocalDatabaseStatus[];
}

interface Presenter {
  formatLocalDataStatusAsText(status: LocalDataStatus): string;
  serializeLocalDataStatus(status: LocalDataStatus): unknown;
}

const presenter = await importPending<Presenter>(new URL('../local-data-status.presenter.ts', import.meta.url));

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

const text = () => plain(presenter.formatLocalDataStatusAsText?.(STATUS) ?? '');

describe('el panel de arcli datos (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('cada base con su título: comprobantes por entorno y clientes de los dos', () => {
    const shown = text();

    expect(shown).toContain('Datos locales');
    expect(shown).toContain('Comprobantes · producción');
    expect(shown).toContain('Comprobantes · testing');
    expect(shown).toContain('Clientes (los dos entornos)');
    expect(shown.indexOf('Comprobantes · producción')).toBeLessThan(shown.indexOf('Comprobantes · testing'));
    expect(shown.indexOf('Comprobantes · testing')).toBeLessThan(shown.indexOf('Clientes (los dos entornos)'));
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('la base con su tamaño y la cantidad, y la última copia con fecha argentina, tipo y tamaño', () => {
    const shown = text();

    expect(shown).toContain('1,2 MB · 148 comprobantes');
    expect(shown).toContain('01/12/2026 09:14 · diaria · 1,1 MB');
    expect(shown).toContain('56 KB · 12 clientes');
    expect(shown).toContain('30/11/2026 18:02 · diaria · 52 KB');
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('una base que no está dice cuándo se crea', () => {
    expect(text()).toMatch(/Comprobantes · testing Base Todavía no hay: se crea al emitir o consultar/);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('las apartadas, con cuántas y su nombre (nunca se borran)', () => {
    expect(text()).toContain('Apartadas 1 (clientes.danada-2026-11-28-100200.db)');
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('la carpeta enmascarada, sin la del usuario', () => {
    const shown = text();

    expect(shown).toMatch(/Carpeta \S*datos\/20111111112/);
    expect(shown).not.toContain('ana-ficticia');
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails.each([
    [true, /Copias diarias Sí \(se cambia con `arcli config establecer copias no`\)/],
    [false, /Copias diarias No \(se cambia con `arcli config establecer copias si`\)/],
  ])('copias en %s: lo dice y cómo cambiarlo', (backupsEnabled, expected) => {
    expect(plain(presenter.formatLocalDataStatusAsText?.({ ...STATUS, backupsEnabled }) ?? '')).toMatch(expected);
  });
});

describe('el JSON de arcli datos (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('la forma aprobada: registros en las dos bases, entorno null en clientes y nombres sin ruta', () => {
    expect(presenter.serializeLocalDataStatus?.(STATUS)).toEqual({
      bases: [
        {
          apartadas: [],
          base: 'comprobantes',
          bytes: MB_1_2,
          entorno: 'produccion',
          existe: true,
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
          registros: 0,
          ultimaCopia: null,
        },
        {
          apartadas: ['clientes.danada-2026-11-28-100200.db'],
          base: 'clientes',
          bytes: 56 * 1024,
          entorno: null,
          existe: true,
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

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('una copia de antes de migrar sale con tipo antes-de-migrar', () => {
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

    expect(presenter.serializeLocalDataStatus?.(status)).toMatchObject({
      bases: [{ ultimaCopia: { nombre: 'comprobantes-2026-11-25-120000-antes-de-1001.db', tipo: 'antes-de-migrar' } }],
    });
  });
});
