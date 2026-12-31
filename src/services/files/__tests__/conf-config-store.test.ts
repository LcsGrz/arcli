import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { summarizeError } from '../../../lib/errors/error-summary';
import { errorText } from '../../../lib/files/file-error';
import { ConfigService, resolveConfigLocation } from '../../../modules/config/config.service';
import { openConfConfigStore, openConfigFileStore } from '../conf-config-store';
import { nodeLocalFiles } from '../local-files';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arcli-config-store-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { force: true, recursive: true });
});

describe('openConfConfigStore', () => {
  it('la ruta del config.json es la que vigila el setup de los tests', () => {
    expect(openConfigFileStore(dir).path).toBe(resolveConfigLocation({ cwd: dir }).configPath);
  });

  it('armarlo no lee ni crea nada: los errores salen al leer', () => {
    const missing = join(dir, 'nueva');
    const broken = join(dir, 'rota');

    openConfigFileStore(missing);
    expect(existsSync(missing)).toBe(false);

    writeFileSync(join(dir, 'config.json'), '{ esto no es JSON');
    writeFileSync(broken, '');

    const store = openConfigFileStore(dir);

    expect(() => store.read()).toThrow(SyntaxError);
    expect(() => openConfigFileStore(broken).read()).toThrow(/ENOTDIR|EEXIST/);
  });

  it('update relee, escribe lo que devuelve y no escribe si devuelve undefined', () => {
    const store = openConfConfigStore({ configName: 'prueba', cwd: dir, invalid: 'throw' });

    store.update(() => undefined);
    // La carpeta y no `existsSync` de la ruta que se escribe después: CodeQL lo toma como carrera.
    expect(readdirSync(dir)).not.toContain('prueba.json');

    writeFileSync(store.path, '{"otra": 1}');
    store.update((saved) => ({ ...saved, nueva: 2 }));

    expect(readFileSync(store.path, 'utf8')).toBe('{\n\t"otra": 1,\n\t"nueva": 2\n}');
  });

  it('si el cambio lanza, no escribe', () => {
    const store = openConfConfigStore({ configName: 'prueba', cwd: dir, invalid: 'throw' });

    writeFileSync(store.path, '{"otra": 1}');

    expect(() =>
      store.update(() => {
        throw new Error('inválido');
      }),
    ).toThrow('inválido');
    expect(readFileSync(store.path, 'utf8')).toBe('{"otra": 1}');
  });

  it('un caché roto se lee como vacío', () => {
    const store = openConfConfigStore({ configName: 'cache', cwd: dir, invalid: 'empty' });

    writeFileSync(store.path, '{ esto no es JSON');

    expect(store.read()).toEqual({});
  });
});

/** Los permisos POSIX de un archivo o carpeta. */
function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

// Guarda CUIT y cuentas bancarias: solo para el dueño, aunque el proceso tenga la umask de siempre (022).
describe.skipIf(process.platform === 'win32')('permisos de los archivos de la carpeta de datos', () => {
  it('el config.json nuevo queda en 0600', () => {
    const store = openConfigFileStore(join(dir, 'arcli'));

    store.update(() => ({ emisor: { cuit: '20111111112' } }));

    expect(modeOf(store.path)).toBe(0o600);
  });

  it('un config.json que ya estaba abierto se corrige en la próxima escritura', () => {
    const store = openConfigFileStore(dir);

    writeFileSync(store.path, '{"otra": 1}');
    chmodSync(store.path, 0o644);
    store.update((saved) => ({ ...saved, nueva: 2 }));

    expect(modeOf(store.path)).toBe(0o600);
  });

  it('leer no cambia los permisos', () => {
    const store = openConfigFileStore(dir);

    writeFileSync(store.path, '{"otra": 1}');
    chmodSync(store.path, 0o644);
    store.read();

    expect(modeOf(store.path)).toBe(0o644);
  });

  it('los cachés (monotributo.json) también quedan en 0600', () => {
    const store = openConfConfigStore({ configName: 'monotributo', cwd: dir, invalid: 'empty' });

    store.update(() => ({ categorias: [] }));

    expect(modeOf(store.path)).toBe(0o600);
  });
});

/**
 * Otro que está en medio de un cambio: `run` corre mientras un `update` de otra instancia tiene el turno, que es lo que
 * ve otro proceso. Con procesos reales está en src/services/data/__tests__/data.e2e.ts.
 */
function whileChanging(configName: string, run: () => void): void {
  openConfConfigStore({ configName, cwd: dir, invalid: 'throw' }).update(() => {
    run();

    return undefined;
  });
}

/** Cada mirada al reloj son 3 s más: los 5 s de espera pasan enseguida. */
function speedUpClock(): void {
  const start = performance.now();
  let looks = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => start + 3000 * (looks += 1));
}

describe('con otro ARCLI cambiando el mismo archivo', () => {
  it.each(['config', 'monotributo'])(
    '%s.json ocupado más de 5 s: dice que lo usa otro programa y no toca nada',
    (name) => {
      const store = openConfConfigStore({ configName: name, cwd: dir, invalid: 'throw' });
      const change = vi.fn(() => ({ pisado: true }));
      let error: unknown;

      writeFileSync(store.path, '{"otra": 1}');
      whileChanging(name, () => {
        speedUpClock();

        try {
          store.update(change);
        } catch (thrown) {
          error = thrown;
        }
      });

      expect(errorText(error)).toMatch(
        new RegExp(`^No se pudo escribir .*${name}\\.json: lo está usando otro programa\\.$`),
      );
      expect(summarizeError(error)).toEqual({
        code: 'UNEXPECTED_ERROR',
        suggestion: 'Cerrá el programa que lo está usando.',
      });
      expect(change).not.toHaveBeenCalled();
      expect(readFileSync(store.path, 'utf8')).toBe('{"otra": 1}');
    },
  );

  it('leer no espera, tampoco una config a la que le faltan los valores por defecto', () => {
    const store = openConfigFileStore(dir);
    let config: unknown;

    writeFileSync(store.path, '{"cuit": "20111111112"}');
    whileChanging('config', () => {
      expect(store.read()).toEqual({ cuit: '20111111112' });
      // Esperar el turno acá terminaría en error: el otro no lo suelta hasta que esto vuelve.
      config = new ConfigService({ files: nodeLocalFiles, store }).getConfig();
    });

    expect(config).toMatchObject({ cuit: '20111111112' });
    expect(readFileSync(store.path, 'utf8')).toBe('{"cuit": "20111111112"}');

    // Con el archivo libre se completan, como siempre.
    new ConfigService({ files: nodeLocalFiles, store });
    expect(Object.keys(store.read()).length).toBeGreaterThan(1);
  });

  it('config.json y monotributo.json no se esperan entre sí', () => {
    const store = openConfigFileStore(dir);

    whileChanging('monotributo', () => store.update(() => ({ guardada: true })));

    expect(store.read()).toEqual({ guardada: true });
  });

  it('un cambio que falla suelta el archivo', () => {
    const store = openConfigFileStore(dir);

    expect(() =>
      store.update(() => {
        throw new Error('inválido');
      }),
    ).toThrow('inválido');
    openConfigFileStore(dir).update(() => ({ siguiente: true }));

    expect(store.read()).toEqual({ siguiente: true });
  });

  it('si no se puede pedir el turno, guarda igual que antes', () => {
    const store = openConfigFileStore(dir);

    mkdirSync(join(dir, '.turno-config.db'));
    store.update(() => ({ guardada: true }));

    expect(store.read()).toEqual({ guardada: true });
  });

  it.skipIf(process.platform === 'win32')('un config.json que es un enlace sigue siéndolo; el turno, en 0600', () => {
    const target = join(dir, 'en-otro-lado.json');
    const store = openConfigFileStore(dir);

    writeFileSync(target, '{"otra": 1}');
    symlinkSync(target, store.path);
    store.update((saved) => ({ ...saved, nueva: 2 }));

    expect(lstatSync(store.path).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ nueva: 2, otra: 1 });
    expect(modeOf(target)).toBe(0o600);
    expect(modeOf(join(dir, '.turno-config.db'))).toBe(0o600);
  });
});
