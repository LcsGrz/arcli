import { describe, expect, it, vi } from 'vitest';

import { arca, arcaIsDown, location, run, seen } from './pendientes.fixture';
import { FC, FE, useRetryCommand } from './pendientes.reintentar.fixture';
import { inTerminal } from './pending-unsent.fixture';
import { addOtherIssuer, correr, jsonOf, lista, on, OTHER_CUIT, programada } from './programadas.fixture';

/** Los programados con varios CUIT: con cuál se factura se ve igual que al emitir, y cada comando lleva el suyo. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

useRetryCommand();

const LABEL = 'estudio (30-70996581-2)';
const LINE = `Facturás con ${LABEL}.`;
const ESTUDIO = ['--emisor', 'estudio'] as const;
const QUERIES = ['FECompUltimoAutorizado', 'FEXGetLast_CMP'];
const times = (text: string, what: string) => text.split(what).length - 1;

/** El comando que nombra un texto, como lo pegaría una persona. */
function commandIn(text: string, name: RegExp): string[] {
  const found = [...text.matchAll(/`arcli ([^`]+)`/g)]
    .map(([, command]) => command!)
    .find((command) => name.test(command));

  expect(found, text).toBeDefined();

  return found!.split(' ');
}

describe.each([
  ['fc', FC],
  ['fe', FE],
])('programar una %s', (_name, args) => {
  it('la vista previa, la pregunta y la confirmación dicen con cuál, una vez cada una', async () => {
    await addOtherIssuer();

    const questions = inTerminal('Sí, programarlo');
    const text = seen(await run(...args, '--programar', '20/11/2026', '--testing', ...ESTUDIO));

    expect(questions.map(({ message }) => message)).toEqual([`¿Lo programamos en testing con ${LABEL}?`]);
    expect(questions[0]?.seenBefore).toContain(LINE);
    expect(times(text, LINE)).toBe(1);
    expect(text).toMatch(/Quedó programado para el 20\/11\/2026 .* con estudio \(30-70996581-2\) en testing/i);
    expect(times(text, LABEL)).toBe(3);
  });

  it('con un solo CUIT la vista previa y la pregunta no lo dicen', async () => {
    const questions = inTerminal('Sí, programarlo');
    const text = seen(await run(...args, '--programar', '20/11/2026', '--testing'));

    expect(questions[0]?.message).toBe('¿Lo programamos en testing?');
    expect(text).not.toContain('Facturás con');
    expect(text).not.toContain('--emisor');
  });
});

it('correr: cada resultado dice su CUIT una vez, y el --json, el que lo emitió', async () => {
  await addOtherIssuer();
  await programada(FC, undefined, ...ESTUDIO);
  await programada(FC, undefined, '--emisor', location().cuit);
  on(20);

  const text = seen(await run('programadas', 'correr'));

  expect(times(text, LINE)).toBe(1);
  expect(times(text, 'Facturás con')).toBe(2);
  // El título de un cuadro va en mayúsculas.
  expect(times(text.toLowerCase(), LABEL)).toBe(1);
  expect(commandIn(text, /^pdf .*30709965812/)).toContain('--emisor');

  await programada(FC, '21/11/2026', ...ESTUDIO);
  await programada(FC, '21/11/2026', '--emisor', location().cuit);
  on(21);

  const { resultados } = (await correr()).json;

  expect(resultados).toHaveLength(2);
  for (const { comprobante, emisor } of resultados) {
    expect(comprobante.emisor.cuit).toBe(emisor);
  }
});

describe('los comandos de los textos van al CUIT de ese comprobante', () => {
  it('cancelar, al programarlo y en el aviso de una igual', async () => {
    await addOtherIssuer();

    const text = seen(await run(...FC, '--programar', '20/11/2026', '--emitir', '--testing', ...ESTUDIO));
    const { avisos } = jsonOf(await run(...FC, '--previsualizar', '--testing', '--json', ...ESTUDIO));
    const cancel = commandIn(avisos.join(' '), /cancelar/);

    expect(commandIn(text, /cancelar/)).toEqual(cancel);
    expect(cancel).toContain(OTHER_CUIT);
    expect(jsonOf(await run(...cancel, '--confirmar', '--json'))).toMatchObject({ emisor: OTHER_CUIT });
    expect(await lista()).toEqual([]);
  });

  it('reintentar y descartar, si no salió su día', async () => {
    await addOtherIssuer();
    await programada(FC, undefined, ...ESTUDIO);
    on(20);
    arcaIsDown(QUERIES);
    await correr();
    arca().respond(() => undefined);

    const retry = commandIn((await correr()).json.avisos.join(' '), /reintentar/);
    const { avisos } = jsonOf(await run(...FC, '--previsualizar', '--testing', '--json', ...ESTUDIO));
    const discard = commandIn(avisos.join(' '), /descartar/);

    expect(retry).toContain(OTHER_CUIT);
    expect(jsonOf(await run(...retry, '--json')).resultados).toMatchObject([{ motivo: 'falta-emitir' }]);
    expect(jsonOf(await run(...discard, '--confirmar', '--json')).resultados).toMatchObject([
      { resultado: 'descartado' },
    ]);
  });
});

it('emisores ver los cuenta aparte de los pendientes', async () => {
  await addOtherIssuer();
  await programada(FC, undefined, ...ESTUDIO);

  expect(jsonOf(await run('emisores', 'ver', 'estudio', '--json')).datos).toMatchObject({
    pendientes: { produccion: 0, testing: 0 },
    programadas: { produccion: 0, testing: 1 },
  });

  const text = seen(await run('emisores', 'ver', 'estudio'));

  expect(text).toMatch(/Programados de testing\W+1/);
  expect(text).not.toContain('Pendientes');
});
