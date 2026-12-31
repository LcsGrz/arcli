import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { billingRequest } from '../../../modules/pending/__tests__/pending-store.fixtures';
import { wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import { smtpSender } from '../../../services/email/smtp-sender';
import { mockPdfRender } from '../../../testing/pdf-renderer';

import { arca, location, plain, queue, rowOf, run, savedVoucher, writeConfig } from './pendientes.fixture';
import {
  arcaLedger,
  backThen,
  DAY,
  FE,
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

vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));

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
  vi.mocked(smtpSender.send).mockReset().mockResolvedValue({ rejected: [] });

  const claveArchivo = join(location().dataDirectory, 'email.clave');

  writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
  writeConfig({
    email: {
      claveArchivo,
      remitente: 'ana@ficticia.test',
      servidor: 'smtp.ficticia.test',
      usuario: 'ana@ficticia.test',
    },
    pdfCarpeta: join(location().dataDirectory, 'pdf'),
  });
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

/** Una de $ 1.210 al mismo receptor, como la tendría ARCA en ese tipo y número. */
const inArcaRow = (type: number, number = 7) => ({
  ...wsfeRow({ ...billingRequest({ CbteDesde: number, CbteFch: '20261118', CbteHasta: number }), CbteTipo: type }),
  CodAutorizacion: '76000000000009',
  DocNro: 30_709_965_812,
  DocTipo: 80,
  ImpIVA: 210,
  ImpNeto: 1000,
  ImpTotal: 1210,
});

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
  ] as const)('sobre una `%s` la asocia como %i y sale con su código, con cualquier config', async (as, type) => {
    await issued(as);

    for (const today of ['sujeta-a-retencion', 'cbu-informada', 'comun', undefined] as const) {
      issuesA(today);

      const { solicitud } = await json(...NCA, '--previsualizar');

      expect(solicitud.CbtesAsoc?.[0]?.Tipo, today).toBe(type);
      expect(solicitud.CbteTipo, today).toBe(type === 51 ? 53 : 3);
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
      expect(solicitud.CbteTipo).toBe(type === 51 ? 53 : 3);
    }
  });

  it.each([
    [1, 3, 2],
    [2, 3, 2],
    [3, 3, 2],
    [4, 3, 2],
    [51, 53, 52],
    [52, 53, 52],
    [53, 53, 52],
    [54, 53, 52],
  ])('sobre una %i, la de crédito es la %i y la de débito la %i, por flags y por `--cargar`', async (over, nc, nd) => {
    // ARCA rechaza los cruces: 3 y 2 solo sobre 1 a 5; 53 y 52, solo sobre 51 a 54.
    arcaLedger().keep('wsfe', { number: 7, pointOfSale: 3, type: over }, inArcaRow(over));

    const file = join(location().dataDirectory, 'nota.json');

    writeFileSync(
      file,
      JSON.stringify({
        comprobanteAsociado: { numero: 7, tipo: over },
        concepto: 'servicios',
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1210,
        numeroDocumento: 30_709_965_812,
        tipoDocumento: 'cuit',
      }),
    );

    for (const today of ['sujeta-a-retencion', undefined] as const) {
      issuesA(today);

      const types = [];

      for (const note of ['nca', 'nda']) {
        const flags = [note, ...FA.slice(1), '--at', String(over), '--ar', '7'];

        types.push((await json(...flags, '--previsualizar')).solicitud.CbteTipo);
        types.push((await json(note, '--cargar', file, '--previsualizar')).solicitud.CbteTipo);
      }

      expect(types, today).toEqual([nc, nc, nd, nd]);
    }
  });

  it('las notas de la FCE A no cambian con `sujeta-a-retencion`', async () => {
    issuesA('sujeta-a-retencion');
    arcaLedger().keep('wsfe', { number: 7, pointOfSale: 3, type: 201 }, inArcaRow(201));

    const { solicitud } = await json('ncea', ...FA.slice(1), '--ac', 'fcea', '--ar', '7', '--previsualizar');

    expect(solicitud).toMatchObject({ CbtesAsoc: [{ Tipo: 201 }], CbteTipo: 203 });
  });

  it('la factura E y sus notas tampoco', async () => {
    const requests = [];

    for (const today of [undefined, 'sujeta-a-retencion'] as const) {
      issuesA(today);
      requests.push((await json(...FE, '--previsualizar')).solicitud);
    }

    expect(requests[0]).toMatchObject({ Cbte_Tipo: 19 });
    expect(requests[1]).toEqual(requests[0]);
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
    expect(error).toContain('`arcli consultar 1 42 --pv 3 --testing` o `arcli consultar 51 42 --pv 3 --testing`');
    expect(await failure('pdf', 'generar', 'fa', String(NEXT))).toContain('`arcli pdf generar 51 42 --pv 3 --testing`');
    expect(await failure('email', 'enviar', 'fa', String(NEXT), '--email', 'ana@dominio.com')).toContain(
      '`arcli email enviar 51 42 --pv 3 --testing`',
    );
  });

  it.each([1, 51])('con el código %i no hay duda: consultar, ultimos, pdf y email', async (type) => {
    const caes = new Map([
      [1, (await issued('comun')).cae],
      [51, (await issued('sujeta-a-retencion')).cae],
    ]);
    const cae = caes.get(type);

    for (const today of [undefined, 'comun', 'sujeta-a-retencion'] as const) {
      issuesA(today);
      expect(await json('consultar', String(type), String(NEXT))).toMatchObject({ atajo: 'fa', cae, tipoArca: type });
      expect(await json('ultimos', String(type), '--cantidad', '1')).toMatchObject({
        comprobantes: [expect.objectContaining({ cae })],
        tipoArca: type,
      });
    }

    drawn = [];
    await json('pdf', 'generar', String(type), String(NEXT));
    await json('email', 'enviar', String(type), String(NEXT), '--email', 'ana@dominio.com');
    expect(smtpSender.send).toHaveBeenCalledOnce();
    expect(drawn.map(({ cbteTipo }) => cbteTipo)).toEqual([type, type]);
  });

  it('un código que ARCLI no emite, o que no es de un comprobante, es un error que dice qué va', async () => {
    for (const code of ['81', '0', '1000']) {
      expect(await failure('consultar', code, '5')).toMatch(/no es válido\. Usá un atajo: fa.*código de ARCA/);
    }

    // El filtro de `comprobantes` muestra las dos numeraciones: ahí sigue siendo el atajo.
    expect(await failure('comprobantes', '51')).toContain('no es válido');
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

describe('en producción, con lo guardado en esta computadora', () => {
  const LOOKUP = ['consultar', 'fa', String(NEXT), '--produccion'] as const;

  async function savedOne(facturaA?: FacturaA) {
    issuesA('comun');

    const { cae } = await emit(...FA, '--produccion');

    issuesA(facturaA);

    return cae;
  }

  it('sin la clave contesta lo guardado, sin ir a ARCA', async () => {
    const cae = await savedOne();
    const before = arca().requests.length;

    expect(await json(...LOOKUP)).toMatchObject({ cae, tipoArca: 1 });
    expect(arca().requests).toHaveLength(before);
  });

  it.each(['comun', 'cbu-informada', 'sujeta-a-retencion'] as const)(
    'con `%s` mira si ARCA tiene la otra con ese número',
    async (facturaA) => {
      const cae = await savedOne(facturaA);

      expect(await json(...LOOKUP)).toMatchObject({ cae, tipoArca: 1 });

      arcaLedger().keep('wsfe', { number: NEXT, pointOfSale: 3, type: 51 }, inArcaRow(51, NEXT));
      expect(await failure(...LOOKUP)).toContain('`arcli consultar 51 42 --pv 3 --produccion`');
      expect(
        await failure('email', 'enviar', 'fa', String(NEXT), '--email', 'ana@dominio.com', '--produccion'),
      ).toContain('`arcli email enviar 1 42 --pv 3 --produccion`');
    },
  );

  it('sin la clave y con las dos guardadas no adivina: pide el código', async () => {
    issuesA('sujeta-a-retencion');
    await emit(...FA, '--produccion');
    await savedOne();

    const before = arca().requests.length;

    expect(await failure(...LOOKUP)).toContain(
      '`arcli consultar 1 42 --pv 3 --produccion` o `arcli consultar 51 42 --pv 3 --produccion`',
    );
    expect(arca().requests).toHaveLength(before);
  });

  it('si ARCA no contesta lo dice y pide el código; con el código, contesta lo guardado', async () => {
    const cae = await savedOne('comun');

    arca().respond((operation) => (operation === 'FECompConsultar' ? { corta: () => undefined } : undefined));

    const error = await failure(...LOOKUP);

    expect(error).toContain('No se pudo consultar en ARCA');
    expect(error).toContain('`arcli consultar 1 42 --pv 3 --produccion`');
    expect(await json('consultar', '1', String(NEXT), '--produccion')).toMatchObject({ cae });
  });
});

describe('los comandos que se sugieren', () => {
  const doubtful = async (facturaA?: FacturaA) => {
    issuesA(facturaA);
    arca().respond((operation) =>
      operation === 'FECAESolicitar' || operation === 'FECompConsultar' ? { corta: () => undefined } : undefined,
    );

    const { stderr } = await run(...FA, '--emitir', '--json');

    arca().respond(() => undefined);

    return plain(stderr);
  };

  it('el PDF de uno reintentado se pide con su código si el atajo no alcanza', async () => {
    issuesA('sujeta-a-retencion');

    const { id } = await unconfirmed(FA);

    expect(plain((await reintentar(id, '--emitir')).stdout)).toContain('arcli pdf generar 51 42');
    issuesA();

    const { id: common } = await unconfirmed(FA);

    expect(plain((await reintentar(common, '--emitir')).stdout)).toContain('arcli pdf generar fa 42');
  });

  it('el detalle desde `ultimos` también', async () => {
    await issued('sujeta-a-retencion');
    expect(plain((await run('ultimos', 'fa')).stdout)).toContain('arcli consultar 51 <número>');
    await issued('comun');
    expect(plain((await run('ultimos', 'fa')).stdout)).toContain('arcli consultar 1 <número>');
    issuesA();
    expect(plain((await run('ultimos', 'fa')).stdout)).toContain('arcli consultar fa <número>');
  });

  it('los números que faltan se piden con el código de su serie, no con la config de hoy', async () => {
    const missingIn = async () => {
      const { faltantes } = (await json('comprobantes', 'fa', '--periodo', '11/2026')) as unknown as {
        readonly faltantes: ReadonlyArray<{ readonly comando: string; readonly tipoArca: number }>;
      };

      return faltantes.map(({ comando, tipoArca }) => [tipoArca, comando.split(' ')[2]]);
    };

    await issued('comun');
    issuesA();
    expect(await missingIn()).toContainEqual([1, 'fa']);
    await issued('sujeta-a-retencion');

    for (const today of ['comun', 'sujeta-a-retencion'] as const) {
      issuesA(today);
      expect(await missingIn()).toEqual([
        [1, '1'],
        [51, '51'],
      ]);
    }

    issuesA();
    expect(await missingIn()).toEqual([
      [1, 'fa'],
      [51, '51'],
    ]);
  });

  it('una emisión en duda queda pendiente con su código', async () => {
    expect(await doubtful('sujeta-a-retencion')).toMatch(/"tipoArca": ?51/);
  });
});

describe('una nota pendiente', () => {
  const NCA = ['nca', ...FA.slice(1), '--ac', 'fa', '--ar', String(NEXT)] as const;

  it.each([
    ['sujeta-a-retencion', 'comun', 53, 51],
    ['comun', 'sujeta-a-retencion', 3, 1],
  ] as const)('sobre una `%s`, con otra fecha y `%s` hoy, sale igual', async (as, today, note, over) => {
    await backThen(2 * DAY, () => issued(as));

    // ARCA contesta hasta que le llega la nota: el asociado se encontró, y lo escrito sigue sin decir cuál es.
    let sent = false;

    arca().respond((operation) => {
      sent ||= operation === 'FECAESolicitar';

      return sent ? { corta: () => undefined } : undefined;
    });
    await backThen(DAY, () => run(...NCA, '--emitir', '--json'));
    arca().respond(() => undefined);

    const [pending] = await queue().list();

    expect(pending).toMatchObject({ estado: 'sin-confirmar', tipo: note });
    issuesA(today);
    expect(outcomesOf(jsonOf(await reintentar(pending!.id, '--fecha', 'hoy', '--emitir', '--json')))).toEqual([
      'emitido',
    ]);
    expect(authorizedTypes().at(-1)).toEqual([note, NEXT]);
    expect(sentRequests().at(-1)).toContain(`Tipo>${over}</`);
  });

  it('la que nunca se mandó y no sabía sobre cuál iba toma el código del asociado', async () => {
    await issued('sujeta-a-retencion');
    issuesA();
    arca().respond(() => ({ corta: () => undefined }));
    await run(...NCA, '--emitir', '--dejar-pendiente', '--json');
    arca().respond(() => undefined);

    const [pending] = await queue().list();

    expect(outcomesOf(jsonOf(await reintentar(pending!.id, '--emitir', '--json')))).toEqual(['emitido']);
    expect(authorizedTypes().at(-1)).toEqual([53, NEXT]);
    expect(rowOf(pending!.id)).toMatchObject({ estado: 'emitido', tipo_arca: 53 });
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
