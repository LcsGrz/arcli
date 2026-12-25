import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { mockPdfRender } from '../../../testing/pdf-renderer';

import { arca, location, plain, queue, rowOf, run, savedVoucher, writeConfig } from './pendientes.fixture';
import {
  arcaLedger,
  backThen,
  DAY,
  jsonOf,
  NEXT,
  outcomesOf,
  reintentar,
  unconfirmed,
  unsent,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * `emisor.facturaA`: qué A hace quien emite (RG 5762/2025). Con `sujeta-a-retencion`, `fa`, `nda`, `nca` y `ra` salen con
 * los códigos 51 a 54; lo demás no cambia. Entra por el CLI entero, contra el ARCA falso que numera cada código aparte:
 * en ese ARCA, el 41 existe en todos y el que sigue es el 42.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));

useRetryCommand();

type FacturaA = 'cbu-informada' | 'comun' | 'sujeta-a-retencion';

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const RECEIVER = ['--cuit', '30709965812', '--ir', 'responsable-inscripto'] as const;
const FA = ['fa', '-m', '1210', '--cs', ...RECEIVER] as const;
const PERIOD = ['--periodo-desde', '01/11/2026', '--periodo-hasta', '15/11/2026'] as const;
const KINDS = [
  { args: FA, common: 1, withheld: 51 },
  { args: ['nda', ...FA.slice(1), ...PERIOD], common: 2, withheld: 52 },
  { args: ['nca', ...FA.slice(1), ...PERIOD], common: 3, withheld: 53 },
  { args: ['ra', ...FA.slice(1)], common: 4, withheld: 54 },
] as const;

/** Lo que recibió el que dibuja cada PDF, en orden. */
let drawn: InvoicePdfData[] = [];

const issuesA = (facturaA?: FacturaA) => writeConfig({ emisor: { ...ISSUER, ...(facturaA && { facturaA }) } });

beforeEach(() => {
  drawn = [];
  mockPdfRender(async (data) => {
    drawn.push(data);

    return new Uint8Array([1]);
  });
  writeConfig({ pdfCarpeta: join(location().dataDirectory, 'pdf') });
  issuesA();
});

/** Las solicitudes de emisión, como las recibió ARCA, sin la autenticación. */
const sentRequests = () =>
  arca()
    .requests.filter(({ operation }) => operation === 'FECAESolicitar')
    .map(({ body }) => /<([\w:]*)FeCAEReq>.*<\/\1FeCAEReq>/s.exec(body)?.[0] ?? '');

const authorizedTypes = () => arcaLedger().authorizations.map(({ number, type }) => [type, number]);

async function json(...args: readonly string[]) {
  const { stderr, stdout } = await run(...args, '--json');

  expect(stdout, stderr).toMatch(/^\s*[[{]/);

  return JSON.parse(stdout) as Record<string, never> & { readonly solicitud: VoucherRequest };
}

const emit = (...args: readonly string[]) => json(...args, '--emitir');

/** El error de un `--json`. */
async function failure(...args: readonly string[]): Promise<string> {
  const { code, stderr, stdout } = await run(...args, '--json');

  expect(code, stdout).not.toBe(0);

  const { error, sugerencia } = JSON.parse(stderr) as Record<string, string | null>;

  return plain(`${error} ${sugerencia ?? ''}`);
}

/** La misma factura A, emitida como `as`. En cada una, el primer número que toca es el 42. */
async function issued(as: FacturaA, ...extra: readonly string[]) {
  issuesA(as);

  return emit(...FA, ...extra);
}

describe('lo que recibe ARCA', () => {
  it.each(KINDS)('$common sale como $withheld, y lo demás es idéntico', async ({ args, common, withheld }) => {
    issuesA('sujeta-a-retencion');
    expect(await emit(...args)).toMatchObject({ atajo: args[0], tipoArca: withheld });
    issuesA('comun');
    expect(await emit(...args)).toMatchObject({ atajo: args[0], tipoArca: common });

    const [asWithheld = '', asCommon = ''] = sentRequests();

    expect(asWithheld).toContain(`CbteTipo>${withheld}</`);
    expect(asWithheld.replace(`CbteTipo>${withheld}</`, `CbteTipo>${common}</`)).toBe(asCommon);
    expect(authorizedTypes()).toEqual([
      [withheld, NEXT],
      [common, NEXT],
    ]);
  });

  it.each(KINDS)('$common: sin la clave, con `comun` y con `cbu-informada` va lo mismo', async ({ args, common }) => {
    const payloads = [];

    for (const facturaA of [undefined, 'comun', 'cbu-informada'] as const) {
      issuesA(facturaA);
      payloads.push((await json(...args, '--previsualizar')).solicitud);
    }

    expect(payloads[0]).toMatchObject({ CbteTipo: common });
    expect(payloads).toEqual([payloads[0], payloads[0], payloads[0]]);
  });

  it('B, C y la FCE A no cambian', async () => {
    issuesA('sujeta-a-retencion');

    const types = [];

    for (const args of [
      ['fb', '-m', '1210', '--cs', '--cfinal'],
      ['fc', '-m', '1210', '--cs', '--cfinal'],
      ['fcea', ...FA.slice(1), '--cbu', '2850590940090418135201', '--vto', '30/11/2026'],
    ]) {
      types.push((await json(...args, '--previsualizar')).solicitud.CbteTipo);
    }

    expect(types).toEqual([6, 11, 201]);
  });

  it('un lote de `--cargar` sale entero con el código de la config', async () => {
    const { writeFileSync } = await import('node:fs');
    const file = join(location().dataDirectory, 'lote.json');
    const item = {
      concepto: 'servicios',
      ivaReceptor: 'responsable-inscripto',
      montoTotal: 1210,
      numeroDocumento: 30_709_965_812,
      tipoDocumento: 'cuit',
    };

    writeFileSync(file, JSON.stringify([item, { ...item, montoTotal: 2420 }]));
    issuesA('sujeta-a-retencion');
    await emit('fa', '--cargar', file);

    expect(authorizedTypes()).toEqual([
      [51, NEXT],
      [51, NEXT + 1],
    ]);
  });
});

describe('el PDF', () => {
  it.each([
    ['sujeta-a-retencion', 51, 'OPERACIÓN SUJETA A RETENCIÓN'],
    ['cbu-informada', 1, 'PAGO EN CBU INFORMADA'],
    ['comun', 1, undefined],
  ] as const)(
    'con `%s`: letra A, código %i y su leyenda, también rehecho con otra config',
    async (as, type, legend) => {
      await issued(as, '--exportar-pdf');
      issuesA(as === 'sujeta-a-retencion' ? 'cbu-informada' : 'sujeta-a-retencion');
      await json('pdf', 'generar', 'fa', String(NEXT));

      expect(drawn.map(({ cbteLetra, cbteTipo, leyendaLetra }) => [cbteLetra, cbteTipo, leyendaLetra])).toEqual([
        ['A', type, legend],
        ['A', type, legend],
      ]);
    },
  );
});

describe('una nota sobre una factura A', () => {
  const NCA = ['nca', ...FA.slice(1), '--ac', 'fa', '--ar', String(NEXT)] as const;

  it.each([
    ['sujeta-a-retencion', 51],
    ['comun', 1],
  ] as const)('sobre una `%s` la asocia como %i, con cualquier config', async (as, type) => {
    await issued(as);

    for (const today of ['sujeta-a-retencion', 'cbu-informada', 'comun', undefined] as const) {
      issuesA(today);

      const { solicitud } = await json(...NCA, '--previsualizar');

      expect(solicitud.CbtesAsoc?.[0]?.Tipo, today).toBe(type);
      expect(solicitud.CbteTipo).toBe(today === 'sujeta-a-retencion' ? 53 : 3);
    }
  });

  it('con las dos en ese número no adivina: pide el código, y con él sale', async () => {
    await issued('comun');
    await issued('sujeta-a-retencion');

    const error = await failure(...NCA, '--previsualizar');

    expect(error).toContain('factura A sujeta a retención');
    expect(error).toMatch(/`--at 1` o `--at 51`/);

    for (const type of [1, 51]) {
      const { solicitud } = await json(
        'nca',
        ...FA.slice(1),
        '--at',
        String(type),
        '--ar',
        String(NEXT),
        '--previsualizar',
      );

      expect(solicitud.CbtesAsoc?.[0]?.Tipo).toBe(type);
    }
  });

  it('sin poder consultar la otra, tampoco adivina', async () => {
    await issued('sujeta-a-retencion');
    arca().respond((operation, _call, body) =>
      operation === 'FECompConsultar' && /CbteTipo>1</.test(body) ? { estado: 503 } : undefined,
    );

    expect(await failure(...NCA, '--previsualizar')).toMatch(/`--at 1` o `--at 51`/);
  });
});

describe('uno ya emitido', () => {
  it('se consulta por el código con que salió, con cualquier config', async () => {
    const { cae } = await issued('sujeta-a-retencion');

    for (const today of ['sujeta-a-retencion', 'comun', undefined] as const) {
      issuesA(today);
      expect(await json('consultar', 'fa', String(NEXT))).toMatchObject({ atajo: 'fa', cae, tipoArca: 51 });
    }
  });

  it('con los dos en ese número lo dice, con la fecha y el total de cada uno', async () => {
    await issued('comun');
    await issued('sujeta-a-retencion');

    const error = await failure('consultar', 'fa', String(NEXT));

    expect(error).toContain('la factura A 00003-00000042');
    expect(error).toContain('la factura A sujeta a retención 00003-00000042');
    expect(error).toContain('18/11/2026');
    expect(error).toContain('1.210');
  });

  it('se lista con los últimos de su código y con los A del período, y queda guardado', async () => {
    const { cae } = await issued('sujeta-a-retencion');

    await issued('comun');
    issuesA('sujeta-a-retencion');

    expect(await savedVoucher(cae)).toMatchObject({ numero: NEXT, tipo: 51 });
    expect(await json('ultimos', 'fa', '--cantidad', '1')).toMatchObject({
      comprobantes: [expect.objectContaining({ cae })],
      tipoArca: 51,
    });

    const { comprobantes } = (await json('comprobantes', 'fa', '--periodo', '11/2026')) as unknown as {
      readonly comprobantes: ReadonlyArray<Record<string, unknown>>;
    };

    expect(
      comprobantes.map(({ atajo, comprobante, letra, tipoArca }) => [tipoArca, atajo, letra, comprobante]),
    ).toEqual([
      [1, 'fa', 'A', 'Factura A'],
      [51, 'fa', 'A', 'Factura A sujeta a retención'],
    ]);
  });
});

describe('un pendiente se reintenta con el código con que se intentó', () => {
  it.each([
    ['sin-confirmar', unconfirmed, 'sujeta-a-retencion', 'comun', 51],
    ['sin-enviar', unsent, 'sujeta-a-retencion', 'comun', 51],
    ['sin-confirmar', unconfirmed, 'comun', 'sujeta-a-retencion', 1],
    ['sin-enviar', unsent, 'comun', 'sujeta-a-retencion', 1],
  ] as const)('%s', async (_state, leave, before, today, type) => {
    issuesA(before);

    const { id } = await leave(FA);

    expect(rowOf(id)).toMatchObject({ tipo_arca: type });
    issuesA(today);

    expect(outcomesOf(jsonOf(await reintentar(id, '--emitir', '--json')))).toEqual(['emitido']);
    expect(authorizedTypes()).toEqual([[type, NEXT]]);
  });

  it('también rearmado con la fecha de hoy', async () => {
    issuesA('sujeta-a-retencion');

    const { id } = await unconfirmed(FA, { ago: DAY });

    issuesA('comun');
    await reintentar(id, '--fecha', 'hoy', '--emitir', '--json');

    expect(authorizedTypes()).toEqual([[51, NEXT]]);
  });

  it('el que nunca se mandó porque ARCA no contestaba queda con su código', async () => {
    issuesA('sujeta-a-retencion');
    arca().respond((operation) => (operation === 'FECompUltimoAutorizado' ? { corta: () => undefined } : undefined));
    await backThen(0, () => run(...FA, '--emitir', '--dejar-pendiente', '--json'));

    const [pending] = await queue().list();

    expect(pending).toMatchObject({ atajo: 'fa', estado: 'sin-enviar', tipo: 51 });
  });
});

describe('la clave', () => {
  it('un valor que no existe da error y dice los tres que hay', async () => {
    const error = await failure('config', 'establecer', 'emisor.facturaA', 'm');

    for (const value of ['comun', 'cbu-informada', 'sujeta-a-retencion']) {
      expect(error).toContain(value);
    }
  });

  it('se guarda y se muestra con su nombre', async () => {
    expect((await run('config', 'establecer', 'emisor.facturaA', 'sujeta-a-retencion')).code).toBe(0);
    expect(plain((await run('config')).stdout)).toContain('Sujeta a retención');
    expect((await json(...FA, '--previsualizar')).solicitud.CbteTipo).toBe(51);
  });
});
