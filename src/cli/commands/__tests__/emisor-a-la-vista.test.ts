import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { reviewBatchPanels } from '../../interactive/prompts';

import { ask, connect, onRun, shownMessages, useMcpClient, YES } from './mcp.fixture';
import { arca, location, plain, run, seen } from './pendientes.fixture';
import { batchArgs, FC, FE, inTerminal } from './pending-unsent.fixture';
import { cutSale, FAMILIES, useRepeatedSales } from './repeated-sale.fixture';

/** Con más de un CUIT, con cuál se factura se ve antes y después de emitir; con uno solo, nada cambia. ARCA es falso. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  reviewBatchPanels: vi.fn(),
  showBatchResultPanels: vi.fn(),
}));

const ANA = '20111111112';
/** No es el del receptor de los comprobantes de prueba: ARCLI no deja facturarse a uno mismo. */
const ESTUDIO = '20333333334';
const LABEL = 'estudio (20-33333333-4)';
const LINE = `Facturás con ${LABEL}.`;
const EMISOR = { alias: 'estudio', cuit: ESTUDIO, razonSocial: 'ESTUDIO SRL' };

useRepeatedSales();
useMcpClient();

const configOf = (cuit: string) => join(location().dataDirectory, 'datos', cuit, 'config.json');
const setConfig = (cuit: string, changes: object) =>
  writeFileSync(
    configOf(cuit),
    JSON.stringify({ ...(JSON.parse(readFileSync(configOf(ANA), 'utf8')) as object), cuit, ...changes }),
  );

/** `estudio` en uso, con el certificado ficticio del otro. */
async function useEstudio(): Promise<void> {
  await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');
  setConfig(ESTUDIO, { emisor: { razonSocial: 'ESTUDIO SRL' } });
  await run('emisores', 'usar', 'estudio');
}

const times = (text: string, what: string) => text.split(what).length - 1;
const json = async (...args: readonly string[]) => JSON.parse((await run(...args, '--json')).stdout) as unknown;

describe.each(FAMILIES)('$name', ({ args, keepAssociated }) => {
  it('la vista previa, el resultado y el --json dicen con cuál, una vez', async () => {
    keepAssociated();
    await useEstudio();

    const preview = seen(await run(...args, '--previsualizar'));

    expect(times(preview, LINE)).toBe(1);
    expect(await json(...args, '--previsualizar')).toMatchObject({ emisor: EMISOR });
    expect(await json(...args, '--revisar')).toMatchObject({ emisor: EMISOR });

    const result = await run(...args, '--emitir');

    expect(result.code, result.stderr).toBe(0);
    expect(times(seen(result), LINE)).toBe(1);
  });

  it('con un solo CUIT no aparece', async () => {
    keepAssociated();

    expect(seen(await run(...args, '--previsualizar'))).not.toContain('Facturás con');
    expect(await json(...args, '--previsualizar')).not.toHaveProperty('emisor');
    expect(await json(...args, '--revisar')).not.toHaveProperty('emisor');
    expect(await json(...args, '--emitir')).not.toHaveProperty('emisor');
  });
});

it.each([
  ['fc', FC],
  ['fe', FE],
])('%s: la pregunta y el resultado dicen con cuál', async (_name, args) => {
  await useEstudio();

  const questions = inTerminal('Sí, emitir ahora');
  const text = seen(await run(...args));

  expect(questions[0]?.message).toContain(`en testing con ${LABEL}?`);
  expect(questions[0]?.seenBefore).toContain(LINE);
  // En la vista previa y, de nuevo, junto al CAE.
  expect(times(text, LINE)).toBe(2);
});

it('sin alias va la razón social, y sin ninguna de las dos, el CUIT', async () => {
  await useEstudio();
  await run('emisores', 'alias', 'estudio', '--sin-alias');

  expect(seen(await run(...FC, '--previsualizar'))).toContain('Facturás con ESTUDIO SRL (20-33333333-4).');
  setConfig(ESTUDIO, {});
  expect(seen(await run(...FC, '--previsualizar'))).toContain('Facturás con 20-33333333-4.');
});

function spreadsheetArgs(): string[] {
  const path = join(location().dataDirectory, 'planilla.csv');

  writeFileSync(path, ['Cliente;Monto', 'consumidor final;1000', 'consumidor final;2000'].join('\r\n'));

  return ['fc', '--cs', '--cargar', path];
}

describe.each([
  { args: () => batchArgs({}, {}), name: 'JSON' },
  { args: spreadsheetArgs, name: 'planilla' },
])('un lote ($name)', ({ args, name }) => {
  it('seguido, lo dice una vez y no en cada comprobante', async () => {
    await useEstudio();

    expect(times(seen(await run(...args(), '--previsualizar')), LINE)).toBe(1);
    expect(times(seen(await run(...args(), '--emitir')), LINE)).toBe(1);
  });

  it('la revisión lo dice una vez, y el --json, en cada comprobante', async () => {
    await useEstudio();

    const review = seen(await run(...args(), '--revisar'));

    expect(times(review, LINE)).toBe(1);
    expect(await json(...args(), '--revisar')).toMatchObject({
      comprobantes: name === 'planilla' ? [{ fila: 2 }, { fila: 3 }] : [{ indice: 1 }, { indice: 2 }],
      emisor: EMISOR,
    });
    expect(await json(...args(), '--previsualizar')).toMatchObject([{ emisor: EMISOR }, { emisor: EMISOR }]);
  });

  it('en la terminal, arriba de la vista, en la pregunta y con el resultado', async () => {
    await useEstudio();
    vi.mocked(reviewBatchPanels).mockResolvedValue([1, 2]);

    const questions = inTerminal(/^Sí/);
    const text = seen(await run(...args()));
    const [panels] = vi.mocked(reviewBatchPanels).mock.calls.at(-1) ?? [];

    expect(panels?.map(({ panel }) => plain(panel)).join(' ')).not.toContain('Facturás con');
    expect(questions[0]?.seenBefore).toContain(LINE);
    expect(questions[0]?.message).toContain(LABEL);
    expect(times(text, LINE)).toBe(2);
  });
});

describe('reintentar un pendiente', () => {
  it('con --json, si se emitió va en la raíz y en el comprobante: es lo mismo que da emitirlo', async () => {
    await run('emisores', 'agregar', ESTUDIO);
    await cutSale(FC, { arrives: false });

    expect(await json('pendientes', 'reintentar', '--emitir')).toMatchObject({
      emisor: { cuit: ANA },
      resultados: [{ comprobante: { emisor: { cuit: ANA } }, resultado: 'emitido' }],
    });
  });

  it('la pregunta, el resultado y el --json dicen con cuál', async () => {
    await useEstudio();
    // La cola que mira el fixture es la del otro: acá alcanza con que quede uno.
    await run('emisores', 'usar', ANA);
    await run('emisores', 'alias', ANA, 'ana');
    await cutSale(FC, { arrives: false });

    const mine = 'ana (20-11111111-2)';

    expect(await json('pendientes', 'reintentar')).toMatchObject({ emisor: { alias: 'ana', cuit: ANA } });

    const questions = inTerminal(/^Emitirlo/);
    const text = seen(await run('pendientes', 'reintentar'));

    expect(questions[0]?.message).toContain(`en testing con ${mine}?`);
    expect(text).toContain(`Facturás con ${mine}.`);
  });

  it('con un solo CUIT no aparece', async () => {
    await cutSale(FC, { arrives: false });

    expect(await json('pendientes', 'reintentar')).not.toHaveProperty('emisor');
    expect(seen(await run('pendientes', 'reintentar'))).not.toContain('Facturás con');
  });
});

describe('el cuadro de `arcli mcp`', () => {
  const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
  const emit = () => ask('emitir_comprobante', { comprobante: SALE, entorno: 'testing', tipo: 'fc' });
  const sent = () => arca().count('FECAESolicitar');

  it('dice con cuál al lado del entorno, y la respuesta también', async () => {
    await useEstudio();
    await connect(YES);

    expect((await emit()).data).toMatchObject({ emisor: EMISOR, emitido: 'si' });
    expect(shownMessages()[0]?.split('\n').slice(0, 4)).toEqual([
      `¿Emitimos la factura C en testing con ${LABEL}?`,
      '',
      `Emisor: ${LABEL}`,
      'Entorno: testing. Es de prueba, sin validez fiscal',
    ]);
  });

  it.each(['auto', 'legacy'] as const)('un sí dado para uno no emite con otro (%s)', async (era) => {
    await useEstudio();
    // Sin nada que los distinga en el cuadro, salvo el CUIT.
    await connect(async () => {
      await run('emisores', 'usar', ANA);

      return YES();
    }, era);

    expect((await emit()).data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
    expect(sent()).toBe(0);
  });

  it('con uno solo, si se cambia el CUIT entre el cuadro y el sí, tampoco', async () => {
    let answered = false;

    await connect(() => {
      answered = true;

      return YES();
    });
    onRun(() => {
      if (answered) {
        const path = join(location().dataDirectory, 'config.json');

        writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), cuit: ESTUDIO }));
      }
    });

    expect((await emit()).data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
    expect(sent()).toBe(0);
    expect(shownMessages()[0]).not.toContain('Emisor:');
  });
});
