import * as files from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

import type { UnnumberedVoucherRequest } from '../../../modules/billing/voucher-request';
import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { soapAnswer } from '../../../testing/arca-server';
import { readTag } from '../../../testing/arca-soap';
import { commandData } from '../../mcp/mcp-answer';
import { emissionSummary } from '../../mcp/mcp-summary';
import type { ConfirmedTool, ReadArcli } from '../../mcp/mcp-tool';
import { MCP_TOOLS } from '../../mcp/mcp-tools';

import {
  ACCEPT,
  ask,
  CLAUDE_CODE,
  connect,
  dollarAt,
  ERAS,
  onRun,
  ranCommands,
  rawCall,
  type Reply,
  shownForms,
  shownHeads,
  shownMessages,
  useMcpClient,
  YES,
} from './mcp.fixture';
import { arca, MINUTE, rows, run, savedVoucher, writeConfig } from './pendientes.fixture';
import { rejected, unconfirmed, unsent } from './pendientes.reintentar.fixture';
import { CLIENT_CUIT } from './pending-unsent.fixture';
import { authorizedNumbers, caeOf, cutSale, NEXT, useRepeatedSales } from './repeated-sale.fixture';
import { INSCRIPTO } from './resumen.fixture';

/**
 * Emitir desde un programa de IA, con un cliente de MCP de verdad en memoria y el ARCA falso, que numera como el de verdad.
 * Lo que importa es cuántas solicitudes de CAE recibió ARCA (`sentToArca`). El corte del programa a mitad de una emisión,
 * con procesos de verdad, en mcp.e2e.ts. Datos ficticios.
 */
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();

  return { ...actual, rm: vi.fn(actual.rm) };
});
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

useRepeatedSales();
useMcpClient();

const CBU = '0110599520000012345678';
const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
/** La misma venta, por flags. */
const SALE_ARGS = ['fc', '-m', '1000', '--cs', '--cfinal'];
const DOLLARS = { ...SALE, codigoMoneda: 'USD', montoTotal: 100 };

const sentToArca = () => arca().count('FECAESolicitar');
const emit = (comprobante: object = SALE, tipo = 'fc', entorno = 'testing') =>
  ask('emitir_comprobante', { comprobante, entorno, tipo });
const tomorrow = () => void vi.setSystemTime(Date.now() + 24 * 60 * MINUTE);
/** La última solicitud de CAE que recibió ARCA. */
const lastSent = () => arca().requests.findLast(({ operation }) => operation === 'FECAESolicitar')?.body ?? '';
const emissions = () => ranCommands().filter((args) => args.includes('--emitir'));

/** Desde ahora, lo que contesta el padrón: `undefined`, no anda. */
const padronAnswers = (person: string | undefined) =>
  arca().respond((operation) =>
    operation !== 'getPersona_v2'
      ? undefined
      : person === undefined
        ? { estado: 500 }
        : { cuerpo: soapAnswer(operation, `<personaReturn>${person}</personaReturn>`), estado: 200 },
  );

/** Desde que se corre el comando que emite, pasa `change`. */
const whileEmitting = (change: () => void) =>
  onRun((args) => {
    if (args.includes('--emitir')) {
      change();
    }
  });

describe.each(ERAS)('emitir desde la IA (%s)', (era) => {
  it('con el sí de la persona emite uno, el que mostró', async () => {
    await connect(YES, era);

    const { data, isError } = await emit({ ...SALE, descripcion: 'Clases de noviembre' });

    expect(isError).toBe(false);
    expect(data).toMatchObject({
      cae: caeOf(),
      emitido: 'si',
      entorno: 'testing',
      estado: 'aprobado',
      guardadoLocal: { guardado: true },
      numero: NEXT,
      puntoVenta: 3,
      solicitud: { CbteFch: '20261118', ImpTotal: 1000 },
    });
    expect(shownMessages()).toEqual([
      [
        '¿Emitimos en testing la factura C por $ 1.000?',
        'Para Consumidor final · punto de venta 3 · Servicios',
        'Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026',
        '',
        'Entorno: testing. Es de prueba, sin validez fiscal',
        'Comprobante: Factura C',
        'Concepto: Servicios',
        'Punto de venta: 3',
        'Fecha del comprobante: 18/11/2026',
        'Receptor: Consumidor final',
        'Moneda: Pesos argentinos (ARS)',
        'Importe neto: $ 1.000',
        'Importe total: $ 1.000',
        'Servicio desde: 18/11/2026',
        'Servicio hasta: 18/11/2026',
        'Vencimiento del pago: 18/11/2026',
        'Descripción: Clases de noviembre',
      ].join('\n'),
    ]);
    expect(sentToArca()).toBe(1);
    expect(await savedVoucher(caeOf())).toMatchObject({ numero: NEXT });
  });

  const REPLIES: ReadonlyArray<{ motivo: string; reply?: Reply; when: string }> = [
    { motivo: 'rechazado', reply: () => ({ action: 'decline' }), when: 'dice que no' },
    { motivo: 'cancelado', reply: () => ({ action: 'cancel' }), when: 'cierra el cuadro' },
    {
      motivo: 'rechazado',
      reply: () => ({ action: 'accept', content: { confirmar: false } }),
      when: 'acepta sin marcar el sí',
    },
    { motivo: 'sin-cuadro', when: 'el programa no muestra cuadros' },
  ];

  it.each(REPLIES.flatMap((each) => (['testing', 'produccion'] as const).map((entorno) => ({ ...each, entorno }))))(
    '$when, en $entorno: no emite y da el comando, aunque la config emita sin preguntar',
    async ({ entorno, motivo, reply }) => {
      writeConfig({ output: { emitirPorDefecto: true, json: true } });
      await run('config', 'establecer', 'emitir', 'true');
      await run('config', 'establecer', 'json', 'true');
      await connect(reply, era);

      const { data, isError } = await emit(SALE, 'fc', entorno);

      expect(isError).toBe(false);
      expect(data).toEqual({
        comando: `arcli fc --consumidor-final --concepto servicios --monto 1000 --${entorno}`,
        emitido: 'no',
        entorno,
        mensaje: expect.stringMatching(/No lo corras vos\. .*`emitir true`.*sin preguntar/),
        motivo,
      });
      expect(shownMessages().map((message) => message.split('\n')[0])).toEqual(
        reply ? [`¿Emitimos en ${entorno === 'produccion' ? 'PRODUCCIÓN' : 'testing'} la factura C por $ 1.000?`] : [],
      );
      expect(emissions()).toEqual([]);
      expect(sentToArca()).toBe(0);
      expect(rows(entorno)).toEqual([]);
    },
  );

  it('en Claude Code alcanza con aceptar', async () => {
    await connect(ACCEPT, era, { name: CLAUDE_CODE });

    expect((await emit()).data).toMatchObject({ emitido: 'si' });
    expect(shownForms()).toMatchObject([{ accept: undefined }]);
    expect(sentToArca()).toBe(1);
  });

  // Codex, con acceso total, acepta solo un formulario sin campos, y contesta así.
  it.each(['codex-mcp-client', 'Claude-Code', ''])(
    'en %j va la casilla, y aceptar sin marcarla no emite',
    async (name) => {
      await connect(() => ({ action: 'accept', content: {} }), era, { name });

      const answer = await emit().catch(() => undefined);

      expect(answer?.data.emitido ?? 'no').toBe('no');
      expect(shownForms()).toMatchObject([{ accept: 'Sí, emitir' }]);
      expect(sentToArca()).toBe(0);
      expect(rows()).toEqual([]);
    },
  );

  it('si el cuadro falla, no emite', async () => {
    await connect(() => {
      throw new Error('no se pudo dibujar');
    }, era);

    const answer = await emit().catch(() => undefined);

    // Desde la revisión 2026-07-28, el programa no repite el pedido y no hay respuesta.
    expect(answer?.data).toEqual(
      era === 'legacy' ? expect.objectContaining({ emitido: 'no', motivo: 'fallo' }) : undefined,
    );
    expect(sentToArca()).toBe(0);
  });

  it('dos pedidos iguales a la vez, los dos confirmados: emite uno', async () => {
    await connect(YES, era);

    const answers = await Promise.all([emit(), emit()]);

    expect(answers.map(({ data }) => data.emitido).sort()).toEqual(['no', 'si']);
    expect(answers.find(({ data }) => data.emitido === 'no')?.data).toMatchObject({ motivo: 'cambio' });
    expect(sentToArca()).toBe(1);
  });

  it('pedido de nuevo después de emitirse: el cuadro dice que ya está, y sin otro sí no emite', async () => {
    const replies = [YES, () => ({ action: 'decline' }) as const, YES, () => ({ action: 'decline' }) as const];

    await connect(() => replies.shift()!(), era);
    await emit();

    expect((await emit()).data).toMatchObject({ emitido: 'no', motivo: 'rechazado' });
    expect(sentToArca()).toBe(1);
    expect(shownForms()[1]?.accept).toBe('Sí, emitir otra');
    expect(shownHeads()[1]).toEqual([
      '¿Es otra venta? ¿Emitimos en testing la factura C por $ 1.000?',
      'Ya emitiste una igual, N° 00003-00000042. Aceptá solo si es otra venta.',
      'Para Consumidor final · Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026',
    ]);
    expect(shownMessages()[1]).toContain(
      `\n\nEntorno: testing. Es de prueba, sin validez fiscal\nYa emitida, con esta fecha: Factura C 00003-00000042 (CAE ${caeOf()})`,
    );

    // La persona dice que es otra.
    expect((await emit()).data).toMatchObject({ emitido: 'si', numero: NEXT + 1 });
    expect(sentToArca()).toBe(2);

    await emit();
    expect(shownHeads()[3]?.[1]).toBe(
      'Ya emitiste 2 iguales, la última N° 00003-00000043. Aceptá solo si es otra venta.',
    );
  });

  describe('entre el cuadro y el sí', () => {
    it.each([
      ['la fecha', SALE, tomorrow],
      ['la cotización', DOLLARS, () => dollarAt(1500)],
      ['la config', SALE, () => writeConfig({ puntoVentaPorDefecto: 9 })],
    ])('cambia %s: no emite y se confirma de nuevo', async (_what, comprobante, change) => {
      dollarAt(1450);
      await connect(async () => {
        if (shownForms().length === 1) {
          change();
        }

        return YES();
      }, era);

      const { data } = await emit(comprobante);

      expect(data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
      // Correrlo a mano emitiría otra cosa que la que se mostró.
      expect(data).not.toHaveProperty('comando');
      expect(sentToArca()).toBe(0);

      expect((await emit(comprobante)).data).toMatchObject({ emitido: 'si' });
      expect(shownForms()).toHaveLength(2);
      expect(shownMessages()[1]).not.toBe(shownMessages()[0]);
      expect(sentToArca()).toBe(1);
    });

    it('cambia `emisor.facturaA`: no emite la que no se mostró', async () => {
      writeConfig({ consultarPadron: false, emisor: { facturaA: 'sujeta-a-retencion' } });
      await connect(async () => {
        writeConfig({ consultarPadron: false, emisor: { facturaA: 'comun' } });

        return YES();
      }, era);

      const { data } = await emit(
        {
          concepto: 'servicios',
          ivaReceptor: 'responsable-inscripto',
          montoTotal: 1210,
          numeroDocumento: 30_709_965_812,
          tipoDocumento: 'cuit',
        },
        'fa',
      );

      expect(shownMessages()[0]).toContain('la factura A sujeta a retención');
      expect(data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
      expect(sentToArca()).toBe(0);
    });

    it('cambia el cliente guardado: no emite', async () => {
      await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Acme SA', '--alias', 'acme', '--ir-ri');
      await connect(async () => {
        await run('clientes', 'editar', 'acme', '--ir-se');

        return YES();
      }, era);

      const { data } = await emit({ cliente: 'acme', concepto: 'servicios', montoTotal: 1000 });

      expect(shownMessages()[0]).toContain(
        'Tipo de documento: CUIT\nNúmero de documento: 30-70996581-2\nReceptor: Acme SA\nIVA receptor: Responsable inscripto',
      );
      expect(data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
      expect(sentToArca()).toBe(0);
    });
  });

  it.each([
    ['la fecha', SALE, tomorrow, 'CbteFch', '20261118'],
    ['la cotización', DOLLARS, () => dollarAt(1500), 'MonCotiz', '1450'],
  ])('si %s cambia cuando ya se está emitiendo, sale lo confirmado', async (_what, comprobante, change, tag, value) => {
    dollarAt(1450);
    await connect(YES, era);
    whileEmitting(change);

    expect((await emit(comprobante)).data).toMatchObject({ emitido: 'si' });
    expect(readTag(lastSent(), tag)).toBe(value);
  });

  it('ARCA lo recibe y no contesta: no se sabe, y no se vuelve a emitir', async () => {
    await connect(YES, era);
    arca().respond((operation) =>
      operation === 'FECAESolicitar'
        ? { corta: (voucher) => voucher }
        : operation === 'FECompConsultar' && sentToArca() > 0
          ? { corta: () => undefined }
          : undefined,
    );

    const uncertain = await emit();
    const [pending] = rows();
    const command = `arcli pendientes reintentar ${pending!.id.slice(0, 8)} --testing`;

    expect(uncertain).toMatchObject({
      data: { codigo: 'EMISSION_UNCERTAIN', comando: command, emitido: 'no-se-sabe', entorno: 'testing' },
      isError: false,
    });
    expect(uncertain.data.mensaje).toMatch(/no lo pidas de nuevo.*en unos minutos.*`reintentar_pendiente`/i);
    expect(uncertain.data.pendiente).toBe(pending!.id);
    expect(uncertain.text).not.toContain('--emitir');

    // Aunque la IA insista: sin cuadro que confirmar y sin mandar nada.
    expect((await emit()).data).toMatchObject({ comando: command, emitido: 'no-se-sabe' });
    expect(shownForms()).toHaveLength(1);
    expect(sentToArca()).toBe(1);
  });

  it('una venta igual que había quedado sin confirmar: primero los pendientes, y después la persona dice si es otra', async () => {
    const pending = await cutSale(SALE_ARGS);

    await connect(YES, era);

    expect((await emit()).data).toMatchObject({
      comando: `arcli pendientes reintentar ${pending.id.slice(0, 8)} --testing`,
      emitido: 'no-se-sabe',
    });
    expect(shownForms()).toEqual([]);
    expect(authorizedNumbers()).toEqual([NEXT]);

    // Se sigue con la otra herramienta: ya estaba emitida.
    expect((await ask('reintentar_pendiente', { entorno: 'testing', id: pending.id })).data).toMatchObject({
      cae: caeOf(),
      emitido: 'si',
    });

    expect((await emit()).data).toMatchObject({ emitido: 'si', numero: NEXT + 1 });
    expect(shownMessages()).toEqual([expect.stringContaining(`(CAE ${caeOf()})`)]);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('si el freno de ventas repetidas la para, dice cuál es y no emite otra', async () => {
    await connect(YES, era);
    // Otro ARCLI la manda y se corta, con el sí ya dado.
    onRun(async (args) => {
      if (args.includes('--emitir')) {
        onRun(undefined);
        await cutSale(SALE_ARGS);
      }
    });

    const { data } = await emit();

    expect(data).toMatchObject({ codigo: 'EMISSION_UNCERTAIN', emitido: 'no' });
    expect(data.mensaje).toContain(`ya está emitida una venta igual`);
    expect(data.mensaje).toContain(caeOf());
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('ARCA lo rechaza: no se emitió', async () => {
    await connect(YES, era);
    arca().respond((operation) => (operation === 'FECAESolicitar' ? { rechaza: 10_015 } : undefined));

    expect((await emit()).data).toMatchObject({ cae: null, emitido: 'no', estado: 'rechazado' });
    expect(sentToArca()).toBe(1);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('ARCA no contesta antes de mandarlo: no se emitió', async () => {
    await connect(YES, era);
    onRun((args) => {
      if (args.includes('--emitir')) {
        arca().respond((operation) =>
          operation === 'FECompUltimoAutorizado' ? { corta: () => undefined } : undefined,
        );
      }
    });

    expect(await emit()).toMatchObject({ data: { emitido: 'no', entorno: 'testing' }, isError: true });
    expect(sentToArca()).toBe(0);
  });
});

describe('lo que sale del padrón, del cliente o de la config queda como en el cuadro', () => {
  const PERSON = `<datosGenerales><domicilioFiscal><direccion>LARREA 1</direccion></domicilioFiscal><estadoClave>ACTIVO</estadoClave><razonSocial>PRUEBA SA</razonSocial></datosGenerales>${INSCRIPTO}`;
  const CUIT_SALE = {
    concepto: 'servicios',
    montoTotal: 1000,
    numeroDocumento: Number(CLIENT_CUIT),
    tipoDocumento: 'cuit',
  };

  it.each([
    ['un CUIT', CUIT_SALE, [], 'PRUEBA SA', 'LARREA 1'],
    ['un cliente guardado sin condición', undefined, ['--nombre', 'Acme'], 'Acme', 'LARREA 1'],
    [
      'un cliente guardado sin condición, con domicilio',
      undefined,
      ['--nombre', 'Acme', '--domicilio', 'Calle 2'],
      'Acme',
      'Calle 2',
    ],
  ])('%s, y el padrón no anda al emitir', async (_what, sale, client, name, address) => {
    writeConfig({ consultarPadron: false, ivaReceptorPorDefecto: 'consumidor-final' });

    if (!sale) {
      await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--alias', 'acme', ...client);
    }

    writeConfig({ consultarPadron: true });
    padronAnswers(PERSON);
    await connect(YES);
    whileEmitting(() => padronAnswers(undefined));

    const { data } = await emit(
      sale ?? { cliente: 'acme', concepto: 'servicios', montoTotal: 1000 },
      'fc',
      'produccion',
    );

    expect(data).toMatchObject({ emitido: 'si' });
    expect(shownMessages()[0]).toContain(`Receptor: ${name}\nIVA receptor: Responsable inscripto`);
    expect(readTag(lastSent(), 'CondicionIVAReceptorId')).toBe('1');
    expect(shownMessages()[0]).toContain(`Domicilio: ${address}`);
    expect(await savedVoucher(caeOf(), 'produccion')).toMatchObject({
      receptorDomicilio: address,
      receptorNombre: name,
    });
  });

  it('la alícuota, el concepto y la moneda de la config', async () => {
    writeConfig({ alicuotaPorDefecto: '10.5', conceptoPorDefecto: 'servicios' });
    await connect(YES);
    whileEmitting(() =>
      writeConfig({ alicuotaPorDefecto: '27', conceptoPorDefecto: 'productos', monedaPorDefecto: 'USD' }),
    );

    const { data } = await emit({ montoTotal: 1105, tipoDocumento: 'consumidor-final' }, 'fb');

    expect(data).toMatchObject({ emitido: 'si', solicitud: { Concepto: 2, ImpIVA: 105, MonId: 'PES' } });
  });
});

describe('qué cuenta como la misma venta', () => {
  const DNI = '30123456';
  const TO_DNI = { ...SALE, ivaReceptor: 'consumidor-final', numeroDocumento: Number(DNI), tipoDocumento: 'dni' };
  const argsWith = ({ dni = DNI, monto = '1000', tipo = 'fc' } = {}) => [
    ...[tipo, '-m', monto, '--cs', '--ir-cf', '--dni', dni],
  ];

  it.each([
    { alike: true, args: argsWith(), what: 'la misma' },
    { alike: false, args: argsWith({ dni: '30123457' }), what: 'a otro receptor' },
    { alike: false, args: argsWith({ monto: '1001' }), what: 'por otro total' },
    { alike: false, args: argsWith({ tipo: 'fb' }), what: 'de otro tipo' },
    { alike: false, args: argsWith(), later: tomorrow, what: 'de otra fecha' },
  ])('ya emitida $what: ¿es otra venta? $alike', async ({ alike, args, later }) => {
    expect(await run(...args, '--emitir', '--json')).toMatchObject({ code: 0 });
    later?.();
    await connect(() => ({ action: 'decline' }));
    await emit(TO_DNI);

    expect(shownForms()).toMatchObject([{ accept: alike ? 'Sí, emitir otra' : 'Sí, emitir' }]);
    expect(shownMessages()[0]?.includes('Ya emitida, con esta fecha')).toBe(alike);
  });

  it.each([
    { inDoubt: true, leave: () => unconfirmed(argsWith()), what: 'sin confirmar' },
    { inDoubt: false, leave: () => unsent(argsWith()), what: 'sin enviar' },
    { inDoubt: false, leave: () => rejected(argsWith()), what: 'rechazada' },
    { inDoubt: false, leave: () => unconfirmed(argsWith({ tipo: 'fb' })), what: 'sin confirmar de otro tipo' },
  ])('pendiente $what: en duda, $inDoubt', async ({ inDoubt, leave }) => {
    const { id } = await leave();

    await connect(() => ({ action: 'decline' }));

    const { data } = await emit(TO_DNI);

    expect(data).toMatchObject(
      inDoubt ? { emitido: 'no-se-sabe', pendiente: id } : { emitido: 'no', motivo: 'rechazado' },
    );
    expect(shownForms()).toHaveLength(inDoubt ? 0 : 1);
  });
});

describe('con `emisor.facturaA` en `sujeta-a-retencion`', () => {
  const FACTURA = {
    concepto: 'servicios',
    ivaReceptor: 'responsable-inscripto',
    montoTotal: 1210,
    numeroDocumento: 30_709_965_812,
    tipoDocumento: 'cuit',
  };

  it('muestra la que sale, avisa si ya hay una igual, y la nota va sobre ese código', async () => {
    writeConfig({ consultarPadron: false, emisor: { facturaA: 'sujeta-a-retencion' } });
    await connect(YES);

    expect((await emit(FACTURA, 'fa')).data).toMatchObject({ emitido: 'si', solicitud: { CbteTipo: 51 } });
    await emit(FACTURA, 'fa');
    await emit({ ...FACTURA, comprobanteAsociado: { atajo: 'fa', numero: NEXT } }, 'nca');

    expect(shownMessages().map((message) => message.split('\n')[0])).toEqual([
      '¿Emitimos en testing la factura A sujeta a retención por $ 1.210?',
      '¿Es otra venta? ¿Emitimos en testing la factura A sujeta a retención por $ 1.210?',
      '¿Emitimos en testing la nota de crédito A sujeta a retención por $ 1.210?',
    ]);
    expect(lastSent()).toMatch(/CbteTipo>53</);
    expect(lastSent()).toMatch(/Tipo>51</);
  });
});

describe('lo que contesta el comando que emite', () => {
  const tool = MCP_TOOLS.find(({ name }) => name === 'emitir_comprobante') as ConfirmedTool;
  /** La vista previa de verdad, sin el servidor. */
  const readCommand: ReadArcli = async (call) =>
    commandData(
      call,
      call.file === undefined
        ? await run(...call.args)
        : await run('fc', '-m', '1000', '--cs', '--cfinal', '--previsualizar', '--json'),
    );
  const outcome = async (result: { code: number | null; stderr?: string; stdout?: string }) => {
    const review = await tool.review({ comprobante: SALE, entorno: 'testing', tipo: 'fc' }, readCommand);

    return JSON.parse(
      ('answerOf' in review && review.answerOf?.({ stderr: '', stdout: '', ...result }).content[0]?.text) || '{}',
    ) as Record<string, unknown>;
  };

  it('si no se puede borrar el archivo temporal, llega el CAE igual', async () => {
    await connect(YES);
    whileEmitting(() => void vi.mocked(files.rm).mockRejectedValueOnce(new Error('EBUSY')));

    expect((await emit()).data).toMatchObject({ cae: caeOf(), emitido: 'si' });
    expect(sentToArca()).toBe(1);
  });

  it.each([
    ['se cortó sin decir nada', { code: null }, 'no-se-sabe'],
    [
      'un error inesperado',
      { code: 1, stderr: '{"codigo":"UNEXPECTED_ERROR","error":"x","sugerencia":null}' },
      'no-se-sabe',
    ],
    ['no se pudo escribir la salida', { code: 1, stderr: '{"codigo":"OUTPUT_WRITE_ERROR","error":"x"}' }, 'no-se-sabe'],
    ['algo que no se entiende', { code: 0, stdout: '{"cae": 1}' }, 'no-se-sabe'],
    [
      'los datos mal, con la lista de campos',
      { code: 1, stderr: '{"codigo":"INPUT_VALIDATION_ERROR","detalles":[{"mensaje":"m","ruta":["x"]}],"error":"x"}' },
      'no',
    ],
    [
      'un CAE, aunque después haya fallado algo',
      { code: 143, stdout: '{"cae":"75","estado":"aprobado","solicitud":{}}' },
      'si',
    ],
  ])('%s', async (_what, result, emitido) => {
    expect(await outcome(result)).toMatchObject({ emitido, entorno: 'testing' });
  });
});

describe('una confirmación sirve una vez', () => {
  it('el mismo sí reenviado, a la vez y después, no emite de nuevo', async () => {
    await connect(YES);

    const input = { comprobante: SALE, entorno: 'testing', tipo: 'fc' };
    const inputResponses = { confirmacion: YES() };
    const { requestState } = await rawCall('emitir_comprobante', input);
    const resend = () => rawCall('emitir_comprobante', input, { inputResponses, requestState });
    const answers = [...(await Promise.all([resend(), resend()])), await resend()];

    expect(answers.filter(({ text }) => text.includes('"emitido":"si"'))).toHaveLength(1);
    expect(answers.filter(({ text }) => text.includes('ya se usó'))).toHaveLength(2);
    expect(sentToArca()).toBe(1);
  });

  it('no vale para otro comprobante, ni sin haber mostrado el cuadro', async () => {
    await connect(YES);

    const input = { comprobante: SALE, entorno: 'testing', tipo: 'fc' };
    const inputResponses = { confirmacion: YES() };
    const { requestState } = await rawCall('emitir_comprobante', input);
    const other = { ...input, comprobante: { ...SALE, montoTotal: 9000 } };

    expect((await rawCall('emitir_comprobante', other, { inputResponses, requestState })).text).toContain('"cambio"');
    // Se lee según el cuadro que se mandó: con casilla, aceptar solo no alcanza aunque después diga otro nombre.
    const boxed = await rawCall('emitir_comprobante', input);
    const accepted = await rawCall('emitir_comprobante', input, {
      _meta: { 'io.modelcontextprotocol/clientInfo': { name: CLAUDE_CODE, version: '1' } },
      inputResponses: { confirmacion: { action: 'accept', content: {} } },
      requestState: boxed.requestState,
    });

    expect(accepted.text).toContain('"motivo":"rechazado"');
    expect((await rawCall('emitir_comprobante', input, { inputResponses })).resultType).toBe('input_required');
    expect((await rawCall('emitir_comprobante', input, { inputResponses, requestState: 'x' })).text).toContain(
      'no existe',
    );
    expect(sentToArca()).toBe(0);
  });
});

describe('lo que se puede emitir', () => {
  const KINDS = Object.values(VOUCHER_KIND_MAP);
  const voucherOf = ({ letter, shortcut }: (typeof KINDS)[number]) => ({
    concepto: 'servicios',
    montoTotal: 1210,
    ...(letter === 'a'
      ? { ivaReceptor: 'responsable-inscripto', numeroDocumento: Number(CLIENT_CUIT), tipoDocumento: 'cuit' }
      : { tipoDocumento: 'consumidor-final' }),
    ...(/^n/.test(shortcut) ? { periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } } : {}),
  });

  it.each(KINDS.filter(({ isElectronicCredit }) => !isElectronicCredit))('$shortcut: $displayName', async (kind) => {
    await connect(YES);

    expect((await emit(voucherOf(kind), kind.shortcut)).data).toMatchObject({
      atajo: kind.shortcut,
      emitido: 'si',
      solicitud: { ImpTotal: 1210 },
    });
    expect(shownMessages()[0]).toContain(`Comprobante: ${kind.displayName}\n`);
    expect(sentToArca()).toBe(1);
  });

  it.each([
    ...KINDS.filter(({ isElectronicCredit }) => isElectronicCredit).map(({ shortcut }) => [shortcut, SALE] as const),
    ['fe', SALE] as const,
    ['fc', [SALE, SALE]] as const,
    ['fc', { ...SALE, emitir: true }] as const,
    ['fc', { ...SALE, cbu: CBU }] as const,
    ['fc', { ...SALE, descripcion: 'Clases\u202Eoirad' }] as const,
    ['fc', { ...SALE, cliente: '--emitir' }] as const,
  ])('no acepta %s con %j', async (tipo, comprobante) => {
    await connect(YES);

    expect(await emit(comprobante, tipo)).toMatchObject({ data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true });
    expect(ranCommands()).toEqual([]);
  });

  it('lo que falta se pide: no llega al cuadro', async () => {
    await connect(YES);

    expect(await emit({ concepto: 'servicios', tipoDocumento: 'consumidor-final' })).toMatchObject({
      data: { codigo: 'INPUT_VALIDATION_ERROR' },
      isError: true,
    });
    expect(shownForms()).toEqual([]);
  });
});

describe('el cuadro', () => {
  it('trae el nombre del padrón, la cotización, lo que va al PDF y los avisos enteros', async () => {
    dollarAt(1450);
    await connect(YES);
    await emit(
      {
        codigoMoneda: 'USD',
        concepto: 'servicios',
        condicionVenta: null,
        montoTotal: 1210,
        numeroDocumento: Number(CLIENT_CUIT),
        receptorDomicilio: 'Calle Falsa 123',
        tipoDocumento: 'cuit',
        ivaReceptor: 'responsable-inscripto',
      },
      'fa',
    );

    const [message = ''] = shownMessages();

    expect(shownHeads()[0]).toEqual([
      '¿Emitimos en testing la factura A por 1.210 USD (cotización 1.450)?',
      expect.stringMatching(
        /^Hay 1 aviso · Para \S.* \(CUIT 30-70996581-2\) · IVA 21% · punto de venta 3 · Servicios$/,
      ),
      'Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026',
    ]);
    expect(message).toMatch(/^Receptor: \S+/m);
    expect(message).toContain('Cotización: 1.450');
    expect(message).toContain('Domicilio: Calle Falsa 123\nCondición de venta: ninguna');
    expect(message).toMatch(/^Aviso: .*cotización oficial.*`--cotizacion-moneda`\.$/m);
  });

  it('con un nombre largo se ven igual el documento y el punto de venta, y abajo va entero', async () => {
    const receptorNombre = 'Cooperativa de Trabajo y Consumo del Litoral Argentino Limitada';

    await connect(YES);
    await emit({
      concepto: 'productos',
      ivaReceptor: 'consumidor-final',
      montoTotal: 1000,
      numeroDocumento: 12_345_678,
      receptorNombre,
      tipoDocumento: 'dni',
    });

    expect(shownHeads()[0]?.slice(1)).toEqual([
      'Para Cooperativa de Trabajo y Co… (DNI 12.345.678) · punto de venta 3 · Productos',
      'Fecha 18/11/2026',
    ]);
    expect(shownMessages()[0]).toContain(`Receptor: ${receptorNombre}\n`);
  });

  it('sin el padrón, sin nombre', async () => {
    arca().respond((operation) => (operation === 'getPersona_v2' ? { estado: 500 } : undefined));
    await connect(YES);
    await emit({
      ...SALE,
      ivaReceptor: 'responsable-inscripto',
      numeroDocumento: Number(CLIENT_CUIT),
      tipoDocumento: 'cuit',
    });

    expect(shownHeads()[0]?.[1]).toBe('Para CUIT 30-70996581-2 · punto de venta 3 · Servicios');
    expect(shownMessages()[0]).toContain('Número de documento: 30-70996581-2\nIVA receptor:');
    expect(sentToArca()).toBe(1);
  });

  it('a la IA no le llegan cuentas bancarias ni rutas', async () => {
    writeConfig({ aliasCbu: 'mi.alias.mp', cbu: CBU });
    await connect(YES);

    const { text } = await emit();

    expect(text).toContain('"emitido":"si"');
    expect(text).not.toMatch(/0110599|mi\.alias|cert\.pem|key\.pem|arcli-pendientes/);
  });
});

describe('los tres renglones de una nota y del IVA', () => {
  const DATES = 'Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026';
  const ASSOCIATED = { atajo: 'fc', numero: NEXT, puntoVenta: 3 };

  it.each([
    ['un comprobante', { comprobanteAsociado: ASSOCIATED }, 'Sobre Factura C 00003-00000042'],
    [
      'un período',
      { periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } },
      'Sobre el período 01/11/2026 al 15/11/2026',
    ],
  ])('una nota sobre %s lo dice adelante, también repetida', async (_what, associated, text) => {
    await run(...SALE_ARGS, '--emitir', '--json');
    await connect(YES);
    await emit({ ...SALE, ...associated }, 'ncc');
    await emit({ ...SALE, ...associated }, 'ncc');

    expect(shownHeads()).toEqual([
      [
        '¿Emitimos en testing la nota de crédito C por $ 1.000?',
        `${text} · Para Consumidor final · Servicios`,
        `${DATES} · punto de venta 3`,
      ],
      [
        '¿Es otra venta? ¿Emitimos en testing la nota de crédito C por $ 1.000?',
        'Ya emitiste una igual, N° 00003-00000042. Aceptá solo si es otra venta.',
        `${text} · Para Consumidor final · ${DATES}`,
      ],
    ]);
  });

  it('sobre varios comprobantes, el primero y cuántos más', async () => {
    await run(...SALE_ARGS, '--emitir', '--json');

    await connect(undefined);

    const { file: solicitud } = await previewOf({ ...SALE, comprobanteAsociado: ASSOCIATED }, 'ncc');
    const [first] = solicitud.CbtesAsoc!;

    expect(
      emissionSummary(
        { ...solicitud, CbtesAsoc: [first!, first!, first!] },
        { avisos: 0, issued: [], items: 0, name: undefined },
      )[0],
    ).toMatch(/^Sobre Factura C 00003-00000042 y 2 más · /);
  });

  it('varias alícuotas, exento y no gravado', async () => {
    await connect(YES);
    await emit(
      {
        alicuotas: [
          { monto: 1210, tasa: 'general' },
          { monto: 552.5, tasa: 10.5 },
        ],
        concepto: 'productos',
        importeExento: 100.5,
        importeNoGravado: 50,
        montoTotal: 1913,
        tipoDocumento: 'consumidor-final',
      },
      'fb',
    );

    expect(shownHeads()[0]?.[1]).toBe(
      'Para Consumidor final · IVA 21% y 10,5% · punto de venta 3 · exento $ 100,50 · no gravado $ 50 · Productos',
    );
  });
});

describe('con ítems', () => {
  const ITEMS = [
    { cantidad: 2, descripcion: 'Remera', precioUnitario: 150 },
    { cantidad: 1, descripcion: 'Envío', precioUnitario: 100 },
  ];
  const WITH_ITEMS = { concepto: 'productos', items: ITEMS, tipoDocumento: 'consumidor-final' };

  it('la vista previa y la emisión usan la suma, y el cuadro muestra cada ítem', async () => {
    await connect(YES);

    expect((await previewOf(WITH_ITEMS, 'fc')).file).toMatchObject({ ImpTotal: 400 });
    expect((await emit(WITH_ITEMS)).data).toMatchObject({ emitido: 'si', solicitud: { ImpTotal: 400 } });
    expect(shownHeads()[0]?.[1]).toBe('Para Consumidor final · punto de venta 3 · Productos · 2 ítems');
    expect(shownMessages()[0]).toContain('Ítem 1: Remera, 2 x $ 150 = $ 300\nÍtem 2: Envío, 1 x $ 100 = $ 100');
    expect(shownMessages()[0]).toContain('Importe total: $ 400');
    expect(lastSent()).toContain('<ImpTotal>400</ImpTotal>');
    expect(await savedVoucher(caeOf())).toMatchObject({ items: [{ descripcion: 'Remera' }, { descripcion: 'Envío' }] });
  });

  it('el sí de unos ítems no vale para otros', async () => {
    await connect(YES);

    const input = { comprobante: WITH_ITEMS, entorno: 'testing', tipo: 'fc' };
    const { requestState } = await rawCall('emitir_comprobante', input);
    // Los mismos importes, con otra descripción.
    const items = [{ ...ITEMS[0]!, descripcion: 'Buzo' }, ITEMS[1]!];
    const other = { ...input, comprobante: { ...WITH_ITEMS, items } };
    const inputResponses = { confirmacion: YES() };

    expect((await rawCall('emitir_comprobante', other, { inputResponses, requestState })).text).toContain('"cambio"');
    expect(sentToArca()).toBe(0);
  });

  it.each([
    ['ítems y monto juntos', { ...WITH_ITEMS, montoTotal: 400 }],
    ['una descripción con "|"', { ...WITH_ITEMS, items: [{ ...ITEMS[0]!, descripcion: 'a|b' }] }],
    ['una descripción con dos renglones', { ...WITH_ITEMS, items: [{ ...ITEMS[0]!, descripcion: 'a\nb' }] }],
  ])('no acepta %s: no hay cuadro ni ningún pedido a ARCA', async (_what, comprobante) => {
    await connect(YES);

    expect(await emit(comprobante)).toMatchObject({ data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true });
    expect(shownForms()).toEqual([]);
    expect(arca().requests).toEqual([]);
  });
});

describe('el comando para correrlo a mano', () => {
  it.each([
    ['fc', { ...SALE, condicionVenta: 'A 30 días', descripcion: "Clases de O'Higgins", dia: 20 }],
    ['fc', { ...DOLLARS, cotizacionMoneda: 1452.5 }],
    ['fc', { ...DOLLARS, mismaMoneda: true }],
    ['fb', { ...SALE, importeExento: 0, importeNoGravado: 0 }],
    [
      'fa',
      {
        alicuotas: [
          { monto: 1210, tasa: 'general' },
          { monto: 552.5, tasa: 10.5 },
        ],
        concepto: 'productos-servicios',
        fechaComprobante: '17/11/2026',
        importeExento: 100.5,
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1863,
        numeroDocumento: Number(CLIENT_CUIT),
        puntoVenta: 5,
        servicioDesde: '01/11/2026',
        servicioHasta: '10/11/2026',
        tipoDocumento: 'cuit',
        vencimientoPago: '30/11/2026',
      },
    ],
    [
      'fb',
      {
        alicuotaIva: 'reducida',
        concepto: 'productos',
        montoTotal: 1105,
        numeroDocumento: 12345678,
        tipoDocumento: 'dni',
        ivaReceptor: 'consumidor-final',
      },
    ],
    ['ncc', { ...SALE, periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } }],
    [
      'fc',
      {
        concepto: 'productos',
        items: [
          { cantidad: 2, descripcion: "Remera O'Higgins", precioUnitario: 150.5 },
          { cantidad: 1, codigo: 'ENV', descripcion: 'Envío', precioUnitario: 99, unidad: 'servicio' },
        ],
        tipoDocumento: 'consumidor-final',
      },
    ],
    [
      'ncc',
      { ...SALE, comprobanteAsociado: { atajo: 'fc', fecha: '01/11/2026', numero: 41, puntoVenta: 3 }, montoTotal: 1 },
    ],
  ])('%s: arma el mismo comprobante que se mostró (%j)', async (tipo, comprobante) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    await connect(undefined);

    const { data } = await emit(comprobante, tipo);
    const { command, file } = await previewOf(comprobante, tipo);

    expect(data).toMatchObject({ motivo: 'sin-cuadro' });
    // La vista previa da el mismo, para quien pide el detalle.
    expect(command).toBe(data.comando);
    expect(sentToArca()).toBe(0);

    const args = splitCommand(String(data.comando));
    const byHand = await run(...args.slice(1), '--previsualizar', '--json');

    expect(args[0]).toBe('arcli');
    expect(JSON.parse(byHand.stdout), byHand.stderr).toMatchObject({ solicitud: file });
  });

  it('en Windows, para PowerShell', async () => {
    await connect(undefined);
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');

    const { data } = await emit({ ...SALE, descripcion: "O'Higgins & calc", montoTotal: 1000.5 });

    expect(data.comando).toContain(`--descripcion 'O''Higgins & calc'`);
    expect(data.comando).toContain('--monto "1000,50"');
    expect(data.mensaje).toContain('en PowerShell (no en cmd)');
  });
});

describe('la vista previa trae los datos ya escritos', () => {
  const SAVED = { alias: 'acme', cuit: CLIENT_CUIT, nombre: 'Acme SA' };

  it.each([
    ['a consumidor final', { ...SALE, condicionVenta: 'A 30 días', descripcion: 'Clases de noviembre' }, 'fc'],
    [
      'a un cliente guardado, con ítems',
      { cliente: 'acme', concepto: 'productos', items: [{ cantidad: 2, descripcion: 'Remera', precioUnitario: 150 }] },
      'fc',
    ],
    [
      'una A con IVA',
      {
        concepto: 'productos',
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1210,
        numeroDocumento: Number(CLIENT_CUIT),
        receptorNombre: 'Acme SA',
        tipoDocumento: 'cuit',
      },
      'fa',
    ],
    ['una nota', { ...SALE, periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } }, 'ncc'],
  ])('%s: los mismos que el cuadro', async (_what, comprobante, tipo) => {
    await run(
      'clientes',
      'agregar',
      '--alias',
      SAVED.alias,
      '--cuit',
      SAVED.cuit,
      '--nombre',
      SAVED.nombre,
      '--iva-receptor',
      'consumidor-final',
      '--sin-padron',
    );
    await connect(() => ({ action: 'decline' }));

    const { data } = await ask('previsualizar_comprobante', { comprobante, entorno: 'testing', tipo });

    await emit(comprobante, tipo);

    const datos = data.datos as Array<{ dato: string; valor: string }>;
    const [, detail] = shownMessages()[0]!.split('\n\n');

    expect(datos.map(({ dato, valor }) => `${dato}: ${valor}`)).toEqual(
      detail!.split('\n').filter((line) => !line.startsWith('Aviso: ')),
    );
    expect(data).toMatchObject({ comando: expect.any(String), solicitud: { PtoVta: 3 } });
    expect(datos.find(({ dato }) => dato === 'Importe IVA')?.valor).toBe(tipo === 'fa' ? '$ 210' : undefined);
  });

  it('dice si ya hay una igual ese día', async () => {
    await run(...SALE_ARGS, '--emitir', '--json');
    await connect(undefined);

    const { data } = await ask('previsualizar_comprobante', { comprobante: SALE, entorno: 'testing', tipo: 'fc' });

    expect(data.datos).toContainEqual({
      dato: 'Ya emitida, con esta fecha',
      valor: `Factura C 00003-00000042 (CAE ${caeOf()})`,
    });
  });
});

async function previewOf(comprobante: object, tipo: string) {
  const { data } = await ask('previsualizar_comprobante', { comprobante, entorno: 'testing', tipo });

  return { command: data.comando, file: data.solicitud as UnnumberedVoucherRequest };
}

/** Los argumentos de un comando con comillas simples de POSIX. */
const splitCommand = (command: string) =>
  [...command.matchAll(/(?:\\'|'[^']*'|[^\s'])+/g)].map(([word]) =>
    word.replace(/'([^']*)'|\\'/g, (_match, quoted?: string) => quoted ?? "'"),
  );
