import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { findBunLockProblems, parseBunLock } from '../check-bun-lock.mjs';

const SHA = 'sha512-1Yjs2SvM8TflER/OD3cOjhWWOZb58A2t7wpE2S9XfBYTiIl+XFhQG2bjy4Pu1I+EAlCNUzRDYDdFwFYUKvXcIA==';
const lock = (packages) => ({ lockfileVersion: 1, packages });

describe('check-bun-lock', () => {
  it('los bun.lock del repo pasan', () => {
    for (const file of ['bun.lock', 'site/bun.lock']) {
      expect(findBunLockProblems(parseBunLock(readFileSync(file, 'utf8'))), file).toEqual([]);
    }
  });

  it('lee el JSON con comas al final', () => {
    expect(parseBunLock('{ "packages": { "a": ["a@1.0.0", "", {}, "x",], }, }')).toEqual({
      packages: { a: ['a@1.0.0', '', {}, 'x'] },
    });
  });

  it('acepta paquetes con scope, anidados y con prerelease', () => {
    expect(
      findBunLockProblems(
        lock({
          '@scope/pkg': ['@scope/pkg@1.2.3', '', {}, SHA],
          'padre/hijo/ms': ['ms@2.1.3', 'https://registry.npmjs.org/', {}, SHA],
          beta: ['beta@3.0.0-rc.1', '', {}, SHA],
        }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['github', ['x@github:alguien/x#abc', '', {}, SHA], 'no es una versión del registro'],
    ['tarball', ['x@https://otro.com/x.tgz', '', {}, SHA], 'no es una versión del registro'],
    ['carpeta', ['x@file:../x', '', {}, SHA], 'no es una versión del registro'],
    ['otro registro', ['x@1.0.0', 'https://registro.malo/', {}, SHA], 'se baja de https://registro.malo/'],
    ['sin hash', ['x@1.0.0', '', {}], 'no tiene hash sha512'],
    ['hash sha1', ['x@1.0.0', '', {}, 'sha1-abc='], 'no tiene hash sha512'],
    ['otro nombre', ['y@1.0.0', '', {}, SHA], 'no coincide con la clave'],
  ])('rechaza %s', (_, entry, problem) => {
    expect(findBunLockProblems(lock({ x: entry }))).toEqual([expect.stringContaining(problem)]);
  });

  it('un nombre que termina igual que la clave no alcanza: tiene que ser el último tramo', () => {
    expect(findBunLockProblems(lock({ 'padre/xms': ['ms@1.0.0', '', {}, SHA] }))).toEqual([
      expect.stringContaining('no coincide con la clave'),
    ]);
  });

  it('acepta un paquete del repo solo si es uno de sus workspaces, con el mismo nombre', () => {
    const workspaces = { '': { name: 'raiz' }, 'packages/pdf': { name: '@arcli/pdf' } };
    const withWorkspaces = (packages) => ({ ...lock(packages), workspaces });

    expect(findBunLockProblems(withWorkspaces({ '@arcli/pdf': ['@arcli/pdf@workspace:packages/pdf'] }))).toEqual([]);
    expect(findBunLockProblems(withWorkspaces({ '@arcli/pdf': ['@arcli/pdf@workspace:../otro'] }))).toEqual([
      expect.stringContaining('no es un workspace de este repo'),
    ]);
    expect(findBunLockProblems(withWorkspaces({ otro: ['otro@workspace:packages/pdf'] }))).toEqual([
      expect.stringContaining('no es un workspace de este repo'),
    ]);
    expect(findBunLockProblems(lock({ '@arcli/pdf': ['@arcli/pdf@workspace:packages/pdf'] }))).toEqual([
      expect.stringContaining('no es un workspace de este repo'),
    ]);
  });

  it('un lock sin paquetes falla', () => {
    expect(findBunLockProblems({})).toEqual(['no tiene "packages"']);
  });
});
