import { describe, expect, it, vi } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import {
  capturePdfReceivers,
  CBU,
  expectNothingSentToArca,
  failure,
  type Json,
  json,
  sdk,
  useSavedClientFixture,
  warningsOf,
  wsfeSent,
} from './saved-client.fixture';

/** El receptor con pasaporte por el comando y por `--cargar`: lo que recibe ARCA y lo que ve quien factura. */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, store, writeInput } = fixture;

const EMIT = ['--emitir', '--json'];
const SALE = ['-m', '1000', '--cs', '--ir-cf'];
const JSON_SALE = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  numeroDocumento: 123456,
  tipoDocumento: 'pasaporte',
};
const PERIOD = ['--pd', '1/11/2026', '--ph', '10/11/2026'];
const JSON_PERIOD = { periodoAsociado: { desde: '1/11/2026', hasta: '10/11/2026' } };

const FAMILIES = [
  ['fc', 11, [], {}],
  ['fb', 6, [], {}],
  ['ncc', 13, PERIOD, JSON_PERIOD],
  ['ncb', 8, PERIOD, JSON_PERIOD],
  ['ndc', 12, PERIOD, JSON_PERIOD],
  ['ndb', 7, PERIOD, JSON_PERIOD],
  ['rc', 15, [], {}],
  ['rb', 9, [], {}],
] as const;

describe('ARCA recibe el pasaporte: DocTipo 94 y su número', () => {
  it.each(FAMILIES)('%s con `--pasaporte`', async (shortcut, type, flags) => {
    json(await run(shortcut, ...SALE, ...flags, '--pasaporte', '123456', ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ CbteTipo: type, DocNro: 123456, DocTipo: 94 })]);
  });

  it.each(FAMILIES)('%s con `--cargar`', async (shortcut, type, _flags, extra) => {
    const path = writeInput('comprobante.json', { ...JSON_SALE, ...extra });

    json(await run(shortcut, '--cargar', path, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ CbteTipo: type, DocNro: 123456, DocTipo: 94 })]);
  });

  it.each([
    ['1', 1],
    ['12345678901', 12_345_678_901],
    ['12-345 678', 12_345_678],
  ])('`--pasaporte "%s"`: de 1 a 11 dígitos, con o sin separadores', async (typed, sent) => {
    json(await run('fc', ...SALE, '--pasaporte', typed, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ DocNro: sent, DocTipo: 94 })]);
  });

  it('desde el tope identifica al consumidor final (10015), sin consultar el padrón', async () => {
    fixture.configure({ consultarPadron: true });

    json(await run('fb', '-m', '10000000', '--cs', '--ir-cf', '--pasaporte', '123456', ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ CondicionIVAReceptorId: 5, DocTipo: 94 })]);
    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
  });
});

describe('un pasaporte que ARCA no puede recibir es un error antes de llamarla', () => {
  it('con letras, dice por qué y muestra el flag con sus dígitos', async () => {
    expect(failure(await run('fc', ...SALE, '--pasaporte', 'AAB123456', ...EMIT))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: '`--pasaporte` "AAB123456" no es válido: ARCA solo recibe los números del pasaporte, sin letras.',
      sugerencia: expect.stringContaining('`--pasaporte 123456`'),
    });
    expectNothingSentToArca();
  });

  it('con letras en `--cargar`, lo mismo con la clave', async () => {
    const path = writeInput('comprobante.json', { ...JSON_SALE, numeroDocumento: 'AAB123456' });

    expect(failure(await run('fc', '--cargar', path, ...EMIT))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campos: [{ ruta: ['numeroDocumento'] }] },
      error: expect.stringContaining('ARCA solo recibe los números del pasaporte, sin letras'),
      sugerencia: expect.stringContaining('`"numeroDocumento": 123456`'),
    });
    expectNothingSentToArca();
  });

  it('en un lote, el comprobante con letras no frena la forma del error', async () => {
    const path = writeInput('lote.json', [JSON_SALE, { ...JSON_SALE, numeroDocumento: 'AAB123456' }]);
    const result = await run('fc', '--cargar', path, ...EMIT);

    expect(`${result.stdout}${result.stderr}${String((result.error as Error | undefined)?.message)}`).toContain(
      'ARCA solo recibe los números del pasaporte, sin letras',
    );
    expectNothingSentToArca();
  });

  it.each([
    ['ABC', 'sin letras'],
    ['123456789012', 'de 1 a 11 dígitos'],
    ['0', 'de 1 a 11 dígitos'],
  ])('`--pasaporte %s`, sin sugerir un número que tampoco sirve', async (typed, reason) => {
    const { error, sugerencia } = failure(await run('fc', ...SALE, '--pasaporte', typed, ...EMIT));

    expect(error).toContain(reason);
    expect(String(sugerencia)).not.toContain('--pasaporte');
    expectNothingSentToArca();
  });

  it.each([
    ['fa', '10013'],
    ['nca', '10013'],
    ['ra', '10013'],
    ['fceb', '10015'],
    ['fcec', '10015'],
  ])('`%s` solo va a un CUIT (%s)', async (shortcut, code) => {
    const flags = shortcut.startsWith('fce') ? ['--cbu', CBU] : shortcut === 'nca' ? PERIOD : [];
    const { error } = failure(
      await run(shortcut, '-m', '1000', '--cs', '--ir-rm', ...flags, '--pasaporte', '123456', ...EMIT),
    );

    expect(error).toContain('con pasaporte');
    expect(error).toContain(code);
    expectNothingSentToArca();
  });

  it('con otro documento, son dos identidades', async () => {
    const { error } = failure(await run('fc', ...SALE, '--pasaporte', '123456', '--dni', '30123456', ...EMIT));

    expect(error).toContain('una identidad de receptor');
  });
});

describe('se ve "Pasaporte"', () => {
  it('en el PDF y en los listados de lo guardado', async () => {
    const receivers = capturePdfReceivers(fixture);

    json(await run('fc', ...SALE, '--pasaporte', '123456', ...EMIT));

    expect(receivers()).toEqual([expect.objectContaining({ documentoNro: '123456', documentoTipo: 'Pasaporte' })]);
    expect((await run('comprobantes')).stdout).toContain('Pasaporte 123456');
  });

  it('en la vista previa', async () => {
    const { stdout } = await run('fc', ...SALE, '--pasaporte', '123456', '--previsualizar');

    expect(stdout).toMatch(/Tipo de documento\s+Pasaporte/);
    expect(stdout).toMatch(/Número de documento\s+123456\b/);
  });
});

describe('una B con pasaporte y sin nombre avisa: después no se puede armar el Libro IVA', () => {
  const WARNING = 'Sin el nombre del receptor, después no vas a poder armar el Libro IVA de ese mes.';
  const PASSPORT = ['--pasaporte', '123456'];

  it.each([
    ['fb', []],
    ['rb', []],
    ['ncb', PERIOD],
    ['ndb', PERIOD],
  ])('%s: en `avisos`, y se emite igual', async (shortcut, flags) => {
    const { avisos } = json(await run(shortcut, ...SALE, ...flags, ...PASSPORT, ...EMIT));

    expect(avisos).toContain(`${WARNING} Sumalo con \`--receptor-nombre\`.`);
    expect(wsfeSent()).toHaveLength(1);
  });

  it('en la vista previa', async () => {
    const { stderr, stdout } = await run('fb', ...SALE, ...PASSPORT, '--previsualizar');

    expect(`${stdout}${stderr}`.replace(/[│┃\s]+/g, ' ')).toContain('no vas a poder armar el Libro IVA');
  });

  it('con `--cargar`, solo el del lote que no lo tiene, con la clave', async () => {
    const path = writeInput('lote.json', [JSON_SALE, { ...JSON_SALE, receptorNombre: 'Hans Ficticio' }]);
    const vouchers = json<Json[]>(await run('fb', '--cargar', path, ...EMIT));

    expect(vouchers.map(({ avisos }) => (avisos as string[]).filter((aviso) => aviso.includes('Libro IVA')))).toEqual([
      [`${WARNING} Sumalo con \`"receptorNombre"\` en el JSON.`],
      [],
    ]);
  });

  it.each([
    ['la B con nombre', 'fb', [...PASSPORT, '--receptor-nombre', 'Hans Ficticio']],
    ['la C', 'fc', PASSPORT],
    ['la B a un DNI', 'fb', ['--dni', '30123456']],
  ])('%s, no', async (_name, shortcut, flags) => {
    expect(warningsOf(await run(shortcut, ...SALE, ...flags, ...EMIT))).not.toContain('Libro IVA');
  });
});

/*
 * ARCLI 2.9.0 no conoce el tipo 94 en clientes.db: lee a un cliente así como si no tuviera documento, y su
 * asistente le facturaría como consumidor final sin identificar. Por eso todavía no se guarda.
 */
describe('`--guardar-cliente` con un pasaporte: avisa y emite igual', () => {
  const NOT_SAVED = /No se guardó el receptor como cliente: .*pasaporte/;

  it.each([['--guardar-cliente'], ['--guardar-cliente=hans']])('%s', async (flag) => {
    const result = await run('fc', ...SALE, '--pasaporte', '123456', ...EMIT, flag);

    expect(json(result)).toMatchObject({ cae: '76463926585341' });
    expect(json(result)).not.toHaveProperty('clienteGuardado');
    expect(warningsOf(result)).toMatch(NOT_SAVED);
    expect(await store().list()).toEqual([]);
  });

  it('en un lote, los demás se guardan', async () => {
    const company = companyClient();
    const path = writeInput('lote.json', [
      { ...JSON_SALE, guardarCliente: 'hans' },
      { ...JSON_SALE, guardarCliente: true, numeroDocumento: Number(company.numeroDocumento), tipoDocumento: 'cuit' },
    ]);
    const result = await run('fc', '--cargar', path, ...EMIT);

    expect(json<Json[]>(result)).toHaveLength(2);
    expect(warningsOf(result)).toMatch(NOT_SAVED);
    expect((await store().list()).map(({ tipoDocumento }) => tipoDocumento)).toEqual([80]);
  });
});
