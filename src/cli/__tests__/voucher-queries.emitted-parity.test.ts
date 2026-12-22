import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { arcaObserves, mirrorArca } from './arca-mirror.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, useClockFixture } from './clock.fixture';

/**
 * LIBRO-1 PR 3a: lo que se guardó al emitir (`fuente = 'emitido'`) se muestra en `consultar` igual que lo que contesta
 * ARCA de ese mismo comprobante. Emite por el CLI en producción con el SDK falso, que después contesta la consulta con
 * lo mismo que recibió al emitir (como ARCA), y compara `consultar N --json` (de la base) con `consultar N --arca
 * --json`, sin `origen` ni `guardadoEl`.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const profile = useClockFixture();

type Json = Record<string, unknown>;

interface Run {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

async function run(args: readonly string[]): Promise<Run> {
  const json = args.includes('--json');
  const [stdoutStart, stderrStart] = [profile.stdout.length, profile.stderr.length];
  let code = 0;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    code = reportCliError(error, json);
  }

  return {
    code,
    stderr: stripAnsi(profile.stderr.slice(stderrStart)),
    stdout: stripAnsi(profile.stdout.slice(stdoutStart)),
  };
}

function jsonOf(result: Run): Json {
  expect(result.code, `stderr: ${result.stderr}`).toBe(0);

  return JSON.parse(result.stdout) as Json;
}

/** Sin `origen` ni `guardadoEl`: lo que tiene que ser igual venga de donde venga. */
function withoutOrigin({ guardadoEl: _savedAt, origen: _origin, ...rest }: Json): Json {
  return rest;
}

beforeEach(() => {
  profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, entornoPorDefecto: 'produccion' }));
  mirrorArca();
});

const RECEIVER = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const FE = [
  ...['--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212', '-m', '1500'],
  ...['--item', '001|Servicios de consultoría|1|1500|unidad', '--cuit-pais', '55000002126', '--pv', '4'],
];

/** Emite y devuelve con qué se consulta: el atajo, el número y el punto de venta. */
async function emit(shortcut: string, args: readonly string[]): Promise<readonly [string, string, string]> {
  const result = jsonOf(await run([shortcut, ...args, '--emitir', '--json']));

  expect(result).toMatchObject({ guardadoLocal: { guardado: true } });

  const number = String(result.numero ?? (result.comprobante as Json | undefined)?.numero);
  const pointOfSale = String(result.puntoVenta ?? 3);

  return [shortcut, number, pointOfSale];
}

/** `consultar` desde la base y desde ARCA. */
async function consultBoth([shortcut, number, pointOfSale]: readonly [string, string, string]) {
  const local = jsonOf(await run(['consultar', shortcut, number, '--pv', pointOfSale, '--json']));
  const arca = jsonOf(await run(['consultar', shortcut, number, '--pv', pointOfSale, '--arca', '--json']));

  expect(local.origen).toBe('local');
  expect(arca.origen).toBe('arca');

  return { arca: withoutOrigin(arca), local: withoutOrigin(local) };
}

describe('lo emitido, consultado desde la base, es lo mismo que contesta ARCA', () => {
  it.each<[string, string, readonly string[]]>([
    ['fa con IVA', 'fa', ['-m', '12100', ...RECEIVER]],
    ['fcea con CBU', 'fcea', ['-m', '5000000', ...RECEIVER, '--cbu', '0110599520000012345678']],
    ['fc en dólares', 'fc', ['-m', '100', '--cs', '--cfinal', '--moneda', 'USD', '--cm', '1450']],
    ['rc', 'rc', ['-m', '1000', '--cs', '--cfinal']],
    ['fe', 'fe', FE],
  ])('%s', async (_name, shortcut, args) => {
    const { arca, local } = await consultBoth(await emit(shortcut, args));

    expect(local).toEqual(arca);
  });

  it('observada con CAE: las observaciones de la emisión son las que da la consulta', async () => {
    arcaObserves([{ Code: 10217, Msg: 'El credito fiscal discriminado no corresponde' }]);

    const { arca, local } = await consultBoth(await emit('fa', ['-m', '12100', ...RECEIVER]));

    expect(local.observaciones).toEqual(['El credito fiscal discriminado no corresponde']);
    expect(local).toEqual(arca);
  });

  it('nca con su asociado', async () => {
    const [, invoice] = await emit('fa', ['-m', '12100', ...RECEIVER]);
    const { arca, local } = await consultBoth(
      await emit('nca', ['-m', '1210', ...RECEIVER, '--ac', 'fa', '--apv', '3', '--ar', invoice]),
    );

    expect(local).toEqual(arca);
  });

  it('nce con su asociado', async () => {
    const [, invoice] = await emit('fe', FE);
    const { arca, local } = await consultBoth(
      await emit('nce', ['-m', '500', '--ar', invoice, '--apv', '4', '--pv', '4']),
    );

    expect(local).toEqual(arca);
  });
});
