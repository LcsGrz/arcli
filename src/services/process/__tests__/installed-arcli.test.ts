import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installedArcli } from '../installed-arcli';

let folder: string;
const argv = [...process.argv];

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'arcli-rutas-')));
});
afterEach(() => {
  process.argv = [...argv];
  vi.unstubAllEnvs();
  rmSync(folder, { force: true, recursive: true });
});

// En Windows crear un enlace pide permisos.
describe.skipIf(process.platform === 'win32')('la ruta de Node', () => {
  const bin = (name: string) => {
    const path = join(folder, name);

    mkdirSync(path);

    return path;
  };

  it('si el node del PATH es un enlace a este mismo, va el enlace: la de Homebrew lleva la versión', () => {
    const linked = bin('homebrew');

    symlinkSync(process.execPath, join(linked, 'node'));
    vi.stubEnv('PATH', [bin('vacia'), linked].join(delimiter));

    expect(installedArcli().nodePath).toBe(join(linked, 'node'));
  });

  it('si el del PATH es otro, o no hay, va el que corre', () => {
    const other = bin('otro');

    writeFileSync(join(folder, 'otro-node'), '');
    symlinkSync(join(folder, 'otro-node'), join(other, 'node'));

    for (const path of [other, '', 'relativa']) {
      vi.stubEnv('PATH', path);
      expect(installedArcli().nodePath).toBe(process.execPath);
    }
  });

  it('una carpeta enlazada que es de una sola terminal (fnm) no se guarda', () => {
    const real = bin('version');

    writeFileSync(join(real, 'node'), '');
    symlinkSync(real, join(folder, 'multishell'));
    vi.stubEnv('PATH', join(folder, 'multishell'));

    expect(installedArcli().nodePath).toBe(process.execPath);
  });
});

it('desde el caché de npx, lo dice', () => {
  const cached = join(folder, '_npx', 'a1b2', 'node_modules', 'arcli');

  mkdirSync(cached, { recursive: true });
  writeFileSync(join(cached, 'index.js'), '');
  writeFileSync(join(folder, 'index.js'), '');

  process.argv[1] = join(cached, 'index.js');
  expect(installedArcli().isTemporary).toBe(true);

  process.argv[1] = join(folder, 'index.js');
  expect(installedArcli().isTemporary).toBeUndefined();
});
