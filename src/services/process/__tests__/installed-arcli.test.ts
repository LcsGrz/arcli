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

/** Las rutas de una instalación de verdad con cada pnpm: el archivo, el enlace y con cuál lo abre su `arcli`. */
describe.skipIf(process.platform === 'win32')('con pnpm va el enlace, que no lleva la versión', () => {
  const CLI = 'arcli/dist/cli/index.js';
  const install = (real: string, link: string) => {
    mkdirSync(join(folder, real, 'arcli', 'dist', 'cli'), { recursive: true });
    writeFileSync(join(folder, real, CLI), '');
    mkdirSync(join(folder, link, '..'), { recursive: true });
    rmSync(join(folder, link), { force: true });
    symlinkSync(join(folder, real, 'arcli'), join(folder, link));
  };

  it.each([
    ['9', (_version: string) => `global/5/node_modules/${CLI}`],
    ['10', (version: string) => `global/5/.pnpm/arcli@${version}/node_modules/${CLI}`],
  ])('pnpm %s', (_name, openedAs) => {
    const link = 'global/5/node_modules/arcli';

    for (const version of ['2.9.0', '2.11.0']) {
      install(`global/5/.pnpm/arcli@${version}/node_modules`, link);
      process.argv[1] = join(folder, openedAs(version));
      expect(installedArcli()).toMatchObject({ cliPath: join(folder, link, 'dist/cli/index.js') });
      expect(installedArcli().isTemporary).toBeUndefined();
    }
  });

  it('con `.pnpm` adentro de node_modules', () => {
    install('app/node_modules/.pnpm/arcli@2.9.0/node_modules', 'app/node_modules/arcli');
    process.argv[1] = join(folder, 'app/node_modules/.pnpm/arcli@2.9.0/node_modules', CLI);
    expect(installedArcli().cliPath).toBe(join(folder, 'app/node_modules', CLI));
  });

  it('pnpm 11: el archivo está en su almacén', () => {
    install('store/v11/links/@/arcli/2.9.0/e630/node_modules', 'global/v11/535b/node_modules/arcli');
    process.argv[1] = join(folder, 'global/v11/535b/node_modules', CLI);
    expect(installedArcli().cliPath).toBe(join(folder, 'global/v11/535b/node_modules', CLI));
    expect(installedArcli().isTemporary).toBeUndefined();

    // `pnpm dlx` lo abre directo del almacén, y sin nada que lo enlace pnpm lo borra.
    process.argv[1] = join(folder, 'store/v11/links/@/arcli/2.9.0/e630/node_modules', CLI);
    expect(installedArcli().isTemporary).toBe(true);
  });

  it('un enlace que apunta a otro ARCLI no sirve', () => {
    install('global/5/.pnpm/arcli@2.9.0/node_modules', 'global/5/node_modules/arcli');
    install('global/5/.pnpm/arcli@2.11.0/node_modules', 'global/5/node_modules/arcli');

    const opened = join(folder, 'global/5/.pnpm/arcli@2.9.0/node_modules', CLI);

    process.argv[1] = opened;
    expect(installedArcli().cliPath).toBe(opened);
  });
});

it('con npm y bun sigue yendo el archivo, que no lleva la versión', () => {
  const real = join(folder, 'lib', 'node_modules', 'arcli');

  mkdirSync(real, { recursive: true });
  writeFileSync(join(real, 'index.js'), '');
  process.argv[1] = join(real, 'index.js');
  expect(installedArcli().cliPath).toBe(join(real, 'index.js'));

  if (process.platform !== 'win32') {
    mkdirSync(join(folder, 'bin'));
    symlinkSync(join(real, 'index.js'), join(folder, 'bin', 'arcli'));
    process.argv[1] = join(folder, 'bin', 'arcli');
    expect(installedArcli().cliPath).toBe(join(real, 'index.js'));
  }
});

it.each([
  ['npx', '_npx/a1b2/node_modules/arcli'],
  ['pnpm dlx', 'pnpm/dlx/xtag/1a2b-17/node_modules/arcli'],
  ['pnpm dlx en Windows', 'pnpm-cache/dlx/xtag/1a2b-17/node_modules/arcli'],
  ['bunx', '.bun/install/cache/.bunx-501/arcli@2.9.0/node_modules/arcli'],
  ['bunx, en la carpeta temporal', 'bunx-501-arcli@2.9.0/node_modules/arcli'],
])('desde el caché de %s, lo dice', (_name, path) => {
  const cached = join(folder, path);

  mkdirSync(cached, { recursive: true });
  writeFileSync(join(cached, 'index.js'), '');
  writeFileSync(join(folder, 'index.js'), '');

  process.argv[1] = join(cached, 'index.js');
  expect(installedArcli().isTemporary).toBe(true);

  process.argv[1] = join(folder, 'index.js');
  expect(installedArcli().isTemporary).toBeUndefined();
});
