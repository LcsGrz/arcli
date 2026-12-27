import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { CONFIG_COPY_FILE_NAME } from '../../../modules/config/issuer-config-store';

import { arca, arcaIsDown, location, run, seen } from './pendientes.fixture';
import { emissions, FC, useRetryCommand } from './pendientes.reintentar.fixture';
import { inTerminal } from './pending-unsent.fixture';
import {
  addOtherIssuer,
  correr,
  FE,
  type Json,
  jsonOf,
  lista,
  on,
  OTHER_CUIT,
  programada,
} from './programadas.fixture';

/** Los programados con varios CUIT: con cuál se factura se ve igual que al emitir, y cada comando lleva el suyo. */
// Como desde el código fuente: no hay tarea que crear, y no pregunta por ella.
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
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
});

it.each(['--json', 'texto'])('la lista de CUIT desaparece entre uno y otro: no se emite con otro (%s)', async (as) => {
  await addOtherIssuer();
  await programada(FC, undefined, '--emisor', location().cuit);
  await programada(FC, undefined, ...ESTUDIO);
  on(20);

  const { cuit, dataDirectory } = location();

  arca().respond((operation) => {
    // Alguien vuelve a la copia de antes de separar la config, que es del primer CUIT.
    if (operation === 'FECAESolicitar') {
      copyFileSync(join(dataDirectory, CONFIG_COPY_FILE_NAME), join(dataDirectory, 'config.json'));
    }

    return undefined;
  });

  const result = await run('programadas', 'correr', ...(as === '--json' ? [as] : []));

  expect(result.code).toBe(1);
  expect(emissions()).toHaveLength(1);
  expect(JSON.stringify(emissions())).toContain(cuit);
  expect(JSON.stringify(emissions())).not.toContain(OTHER_CUIT);
  expect(seen(result)).toContain('La lista de tus CUIT ya no está en la configuración');
  expect(seen(result)).toContain(LABEL.slice(LABEL.indexOf('(') + 1, -1));

  if (as === '--json') {
    expect(jsonOf(result)).toMatchObject({
      emitidos: 1,
      fallas: [{ emisor: { cuit: OTHER_CUIT }, programadas: 1 }],
    });
  }
});

describe('el `emisor` del --json', () => {
  const withName = (cuit: string, razonSocial: string, file = join('datos', cuit, 'config.json')) => {
    const path = join(location().dataDirectory, file);

    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), emisor: { razonSocial } }));
  };
  const ANA = () => ({ alias: null, cuit: location().cuit, razonSocial: 'ANA FICTICIA' });
  const ESTUDIO_JSON = { alias: 'estudio', cuit: OTHER_CUIT, razonSocial: 'ESTUDIO SRL' };

  /** Programar, listar, ver y correr: todos los de arriba, y los de adentro. */
  async function shown(args: readonly string[]) {
    const scheduled = await programada(FC, undefined, ...args);
    const { id } = scheduled;
    const listed = (await lista()).find((one) => one.id === id)!;
    const seenOne = jsonOf(await run('programadas', 'ver', id, '--json'));
    const other = await programada(FC, '25/11/2026', ...args);
    const cancelled = jsonOf(await run('programadas', 'cancelar', other.id, '--confirmar', '--json'));

    on(20);

    const [result] = (await correr()).json.resultados;

    return {
      above: [scheduled, listed, seenOne, cancelled, result].map(({ emisor }) => emisor),
      inside: [scheduled.vistaPrevia, result.comprobante],
    };
  }

  it('con un solo CUIT está arriba en todos, y adentro no, como al emitir', async () => {
    withName(location().cuit, 'ANA FICTICIA', 'config.json');

    const { above, inside } = await shown([]);

    expect(above).toEqual(Array.from({ length: 5 }, ANA));
    inside.forEach((voucher) => expect(voucher).not.toHaveProperty('emisor'));
  });

  it('con dos, arriba y adentro es el mismo', async () => {
    await addOtherIssuer();
    withName(OTHER_CUIT, 'ESTUDIO SRL');

    const { above, inside } = await shown(ESTUDIO);

    expect([...above, ...inside.map(({ emisor }) => emisor)]).toEqual(Array.from({ length: 7 }, () => ESTUDIO_JSON));
  });

  it('al correr los de los dos, cada comprobante lleva el que lo emitió', async () => {
    await addOtherIssuer();
    withName(location().cuit, 'ANA FICTICIA');
    withName(OTHER_CUIT, 'ESTUDIO SRL');
    await programada(FC, undefined, ...ESTUDIO);
    await programada(FC, undefined, '--emisor', location().cuit);
    on(20);

    const { resultados } = (await correr()).json;

    expect(resultados.map(({ emisor }: Json) => emisor)).toEqual(expect.arrayContaining([ANA(), ESTUDIO_JSON]));
    expect(resultados.map(({ comprobante }: Json) => comprobante.emisor)).toEqual(
      resultados.map(({ emisor }: Json) => emisor),
    );
  });
});

describe('los comandos de los textos van al CUIT de ese comprobante', () => {
  it('cancelar, al programarlo y en el aviso de una igual', async () => {
    await addOtherIssuer();

    const text = seen(await run(...FC, '--programar', '20/11/2026', '--emitir', '--testing', ...ESTUDIO));
    const { avisos } = jsonOf(await run(...FC, '--previsualizar', '--testing', '--json', ...ESTUDIO));
    const cancel = commandIn(avisos.join(' '), /cancelar/);

    expect(commandIn(text, /cancelar/)).toEqual(cancel);
    expect(cancel).toContain(OTHER_CUIT);
    expect(jsonOf(await run(...cancel, '--confirmar', '--json'))).toMatchObject({ emisor: { cuit: OTHER_CUIT } });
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
