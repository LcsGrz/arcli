import { chmodSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { arcliConfigSchema } from '../../modules/config/config.schemas';
import { resolveArcaRuntime } from '../arca-runtime';
import { buildRuntimeChecks } from '../commands/config.command';

import { PROFILE_CUIT, useArcaProfileFixture } from './arca-profile.fixture';

const profile = useArcaProfileFixture();

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

/** La carpeta de la config y la de tickets, abiertas como las dejaba una version vieja. */
function openFolders(): readonly string[] {
  const folders = [profile.configDirectory, join(profile.configDirectory, 'tickets')];

  mkdirSync(folders[1] as string);
  folders.forEach((folder) => chmodSync(folder, 0o755));

  return folders;
}

describe.skipIf(process.platform === 'win32')('permisos de las carpetas del perfil', () => {
  it('config revisar tambien las deja en 0700', () => {
    const config = profile.configWith(profile.healthy);

    profile.writeConfig(config);
    const folders = openFolders();

    expect(buildRuntimeChecks(arcliConfigSchema.parse(config))[0]).toEqual({ environment: 'testing' });
    expect(folders.map(mode)).toEqual([0o700, 0o700]);
  });

  // Una config de una version vieja (0644): se corrige sin reescribirla, al emitir o en config revisar.
  it.each([
    ['config revisar', () => buildRuntimeChecks(arcliConfigSchema.parse(profile.configWith(profile.healthy)))],
    ['emitir', () => resolveArcaRuntime({})],
  ])('%s deja el config.json en 0600 sin cambiar lo que dice', (_case, run) => {
    profile.writeConfig(profile.configWith(profile.healthy));
    const configPath = join(profile.configDirectory, 'config.json');

    // La primera vez completa los valores por defecto y la reescribe; la segunda ya no la escribe.
    run();
    chmodSync(configPath, 0o644);
    chmodSync(profile.configDirectory, 0o755);
    const before = readFileSync(configPath, 'utf8');

    run();

    expect(mode(configPath)).toBe(0o600);
    expect(mode(profile.configDirectory)).toBe(0o700);
    expect(readFileSync(configPath, 'utf8')).toBe(before);
  });

  it.each([
    ['sin CUIT', () => ({ cert: { testing: profile.healthy.certPath }, key: { testing: profile.healthy.keyPath } })],
    ['sin la clave', () => ({ cert: { testing: profile.healthy.certPath }, cuit: PROFILE_CUIT })],
  ])('con la config incompleta (%s) corta antes, sin tocarlas', (_case, config) => {
    profile.writeConfig(config());
    const folders = openFolders();

    expect(() => resolveArcaRuntime({})).toThrow();
    expect(folders.map(mode)).toEqual([0o755, 0o755]);
  });

  it('config revisar con la config incompleta tampoco las toca', () => {
    const config = { cert: { testing: profile.healthy.certPath }, cuit: PROFILE_CUIT };

    profile.writeConfig(config);
    const folders = openFolders();

    expect(buildRuntimeChecks(arcliConfigSchema.parse(config))[0]).toMatchObject({
      environment: 'testing',
      error:
        'Falta la ruta de la clave privada para testing. Configurala con `arcli config establecer key.testing <ruta>`.',
    });
    expect(folders.map(mode)).toEqual([0o755, 0o755]);
  });
});
