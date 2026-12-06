import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { CLIENT_CUIT, CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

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

/** Lo que recibió ARCA al emitir, por tipo y número, con el CAE que dio. */
const emitted = new Map<string, Json>();
const key = (type: unknown, number: unknown) => `${String(type)}-${String(number)}`;
/** Un CAE distinto por emisión: el CAE identifica al comprobante guardado. */
const nextCae = () => `7646392658${String(emitted.size + 1).padStart(4, '0')}`;

/** Lo que ARCA observa al autorizar, si el test lo pide: FECompConsultar devuelve las mismas observaciones. */
let observations: ReadonlyArray<{ readonly Code: number; readonly Msg: string }> = [];

/** Las listas que FECAESolicitar recibe como arrays y FECompConsultar devuelve envueltas. */
const WRAPPED = { CbtesAsoc: 'CbteAsoc', Iva: 'AlicIva', Opcionales: 'Opcional', Tributos: 'Tributo' } as const;

/** ARCA, que contesta FECompConsultar y FEXGetCMP con lo mismo que recibió al emitir. */
function mirrorArca(): void {
  const fallback = sdk.generic.call.getMockImplementation();

  emitted.clear();
  observations = [];
  sdk.wsfe.createVoucher.mockImplementation(async (request: Json) => {
    const cae = nextCae();

    emitted.set(key(request.CbteTipo, request.CbteDesde), { ...request, cae });

    return {
      cae,
      caeFchVto: '20261211',
      response: {
        FeDetResp: {
          FECAEDetResponse: [
            {
              CbteDesde: request.CbteDesde,
              CbteHasta: request.CbteDesde,
              ...(observations.length > 0 ? { Observaciones: { Obs: observations } } : {}),
              Resultado: 'A',
            },
          ],
        },
      },
    };
  });
  sdk.generic.call.mockImplementation(async (service: string, method: string, params?: unknown) => {
    if (method !== 'FECompConsultar') {
      return fallback?.(service, method, params);
    }

    const { CbteNro, CbteTipo } = (params as { FeCompConsReq: Json }).FeCompConsReq;
    const request = emitted.get(key(CbteTipo, CbteNro));

    if (!request) {
      return { FECompConsultarResult: { Errors: { Err: [{ Code: 602, Msg: 'Sin Resultados' }] } } };
    }

    // FECompConsultar no devuelve `CantReg`, que es de la solicitud.
    const { cae, ...sent } = Object.fromEntries(Object.entries(request).filter(([name]) => name !== 'CantReg'));
    const lists = Object.entries(WRAPPED).flatMap(([name, item]) =>
      Array.isArray(sent[name]) ? [[name, { [item]: sent[name] }] as const] : [],
    );

    return {
      FECompConsultarResult: {
        ResultGet: {
          ...sent,
          ...Object.fromEntries(lists),
          CodAutorizacion: cae,
          EmisionTipo: 'CAE',
          FchVto: '20261211',
          ...(observations.length > 0 ? { Observaciones: { Obs: observations } } : {}),
          Resultado: 'A',
        },
      },
    };
  });
  sdk.wsfex.authorize.mockImplementation(async ({ Cmp }: { Cmp: Json }) => {
    const cae = nextCae();

    emitted.set(key(Cmp.Cbte_Tipo, Cmp.Cbte_nro), { ...Cmp, cae });

    return {
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXEvents: { EventCode: 0, EventMsg: 'OK' },
        FEXResultAuth: {
          Cae: cae,
          Cbte_nro: Cmp.Cbte_nro,
          Cbte_tipo: Cmp.Cbte_Tipo,
          Fch_cbte: Cmp.Fecha_cbte,
          Fch_venc_Cae: '20261211',
          Id: Cmp.Id,
          Motivos_Obs: '',
          Punto_vta: Cmp.Punto_vta,
          Reproceso: 'N',
          Resultado: 'A',
        },
      },
    };
  });
  sdk.wsfex.getCmp.mockImplementation(async ({ Cmp: query }: { Cmp: Json }) => {
    const sent = emitted.get(key(query.Cbte_tipo, query.Cbte_nro));

    if (!sent) {
      return { FEXGetCMPResult: { FEXErr: { ErrCode: 1020, ErrMsg: 'No existe' } } };
    }

    const { Cbte_Tipo: type, cae, ...rest } = sent;

    return {
      FEXGetCMPResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXResultGet: { ...rest, Cae: cae, Cbte_tipo: type, Fch_venc_Cae: '20261211', Resultado: 'A' },
      },
    };
  });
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
    observations = [{ Code: 10217, Msg: 'El credito fiscal discriminado no corresponde' }];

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
