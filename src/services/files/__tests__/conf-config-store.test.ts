import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveConfigLocation } from '../../../modules/config/config.service';
import { openConfConfigStore, openConfigFileStore } from '../conf-config-store';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arcli-config-store-'));
});

afterEach(() => {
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
  it('el config.json nuevo queda en 0600 y la carpeta que crea, en 0700', () => {
    const folder = join(dir, 'arcli');
    const store = openConfigFileStore(folder);

    store.update(() => ({ emisor: { cuit: '20111111112' } }));

    expect(modeOf(store.path)).toBe(0o600);
    expect(modeOf(folder)).toBe(0o700);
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

  it('una carpeta que ya existía queda como estaba', () => {
    const folder = join(dir, 'elegida');

    mkdirSync(folder, { mode: 0o755 });
    chmodSync(folder, 0o755);
    openConfigFileStore(folder).update(() => ({ nueva: 1 }));

    expect(modeOf(folder)).toBe(0o755);
  });

  it('los cachés (monotributo.json) también quedan en 0600', () => {
    const store = openConfConfigStore({ configName: 'monotributo', cwd: dir, invalid: 'empty' });

    store.update(() => ({ categorias: [] }));

    expect(modeOf(store.path)).toBe(0o600);
  });
});
