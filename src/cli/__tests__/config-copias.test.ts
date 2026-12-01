import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../ui';

import { runCli, useConfigKeysFixture } from './config-keys.fixture';

/**
 * LIBRO-1 PR 2 (diseño 3.3): la clave `copias`, de sí o no y `true` por defecto, en una sección nueva "Datos locales" de
 * `arcli config`. Que apagada no haya copia diaria lo fija local-records.command.test.ts; que la de antes de migrar se
 * haga igual, backups.test.ts del adaptador.
 */

useConfigKeysFixture();

async function configJson(): Promise<Record<string, unknown>> {
  const { code, stderr, stdout } = await runCli('config', '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as Record<string, unknown>;
}

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘\s]+/g, ' ');

describe('la clave copias (LIBRO-1 PR 2)', () => {
  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('sin configurar, arcli config --json dice copias en true', async () => {
    expect(await configJson()).toHaveProperty('copias', true);
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('se apaga y se vuelve a prender con config establecer', async () => {
    expect((await runCli('config', 'establecer', 'copias', 'no')).code).toBe(0);
    expect(await configJson()).toHaveProperty('copias', false);

    expect((await runCli('config', 'establecer', 'copias', 'si')).code).toBe(0);
    expect(await configJson()).toHaveProperty('copias', true);
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('un valor que no es sí o no se rechaza y no cambia nada', async () => {
    expect((await runCli('config', 'establecer', 'copias', 'quizas')).code).toBe(1);
    expect(await configJson()).toHaveProperty('copias', true);
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('arcli config la muestra en la sección "Datos locales", prendida por defecto', async () => {
    const { code, stdout } = await runCli('config');
    const [, section = ''] = plain(stdout).split(' Datos locales ');

    expect(code).toBe(0);
    expect(section.slice(0, 80)).toMatch(/sí \(por defecto\)/);
  });
});
