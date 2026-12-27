import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { askInWindow, type WindowAnswer, type WindowQuestion } from '../../../services/process/ask-in-window';
import { stripAnsi } from '../../../ui';
import { confirm } from '../../interactive/prompts';
import { isInteractiveTerminal } from '../../interactive-terminal';

import { ask, connect, ERAS, ranCommands, shownForms, useMcpClient, YES } from './mcp.fixture';
import { arca, run, writeConfig } from './pendientes.fixture';
import { caeOf, NEXT, useRepeatedSales } from './repeated-sale.fixture';

/**
 * El sí en la ventana de ARCLI, para los programas de IA que no muestran cuadros: con un cliente de MCP de verdad en memoria
 * y el ARCA falso. La ventana es simulada: cómo se abre en cada sistema, en ask-in-window.test.ts. Datos ficticios.
 */
vi.mock('../../../services/process/ask-in-window', () => ({ askInWindow: vi.fn() }));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));
vi.mock('../../interactive-terminal', () => ({ isInteractiveTerminal: vi.fn(() => false) }));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useRepeatedSales();
useMcpClient();

const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };

const emit = (comprobante: object = SALE) => ask('emitir_comprobante', { comprobante, entorno: 'testing', tipo: 'fc' });
const sentToArca = () => arca().count('FECAESolicitar');
const windows = () => vi.mocked(askInWindow).mock.calls.map(([question]) => question);
const answers = (reply: (question: WindowQuestion) => Promise<WindowAnswer> | WindowAnswer) =>
  vi.mocked(askInWindow).mockImplementation(async (question) => reply(question));

beforeEach(() => void vi.mocked(askInWindow).mockReset());
afterEach(() => void vi.mocked(isInteractiveTerminal).mockReturnValue(false));

describe.each(ERAS)('un programa que no muestra cuadros (%s)', (era) => {
  it('con el sí en la ventana emite uno, el que se vio', async () => {
    answers(() => 'si');
    await connect(undefined, era);

    expect((await emit()).data).toMatchObject({ cae: caeOf(), emitido: 'si', numero: NEXT });
    expect(sentToArca()).toBe(1);
    expect(windows()).toEqual([
      {
        accept: 'Sí, emitir',
        signal: expect.any(AbortSignal),
        text: [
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
        ].join('\n'),
        timeoutMs: 600_000,
      },
    ]);
  });

  it.each<[WindowAnswer, string]>([
    ['no', 'rechazado'],
    ['sin-respuesta', 'cancelado'],
    ['sin-ventana', 'sin-cuadro'],
  ])('con `%s` no emite y da el comando', async (reply, motivo) => {
    answers(() => reply);
    await connect(undefined, era);

    expect((await emit()).data).toMatchObject({
      comando: expect.stringMatching(/^arcli fc .* --testing$/),
      emitido: 'no',
      motivo,
    });
    expect(sentToArca()).toBe(0);
  });

  it('si algo cambió mientras estaba abierta, no hace nada', async () => {
    answers(() => {
      writeConfig({ puntoVentaPorDefecto: 9 });

      return 'si';
    });
    await connect(undefined, era);

    expect((await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: '5' })).data).toMatchObject({
      guardado: false,
      motivo: 'cambio',
    });
  });

  it('dos pedidos iguales a la vez: de a una ventana, y con dos sí sale uno solo', async () => {
    let open = 0;

    answers(async () => {
      open += 1;
      expect(open).toBe(1);
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      open -= 1;

      return 'si' as const;
    });
    await connect(undefined, era);

    const results = await Promise.all([emit(), emit()]);

    expect(windows()).toHaveLength(2);
    expect(results.map(({ data }) => data.emitido).sort()).toEqual(['no', 'si']);
    expect(sentToArca()).toBe(1);
  });

  it('si el programa cancela el pedido, la ventana se entera y no se emite', async () => {
    const controller = new AbortController();
    const closed = new Promise<void>((resolve) => {
      answers(async ({ signal }) => {
        controller.abort();
        await vi.waitFor(() => expect(signal.aborted).toBe(true));
        resolve();

        // Aunque el sí llegue igual.
        return 'si' as const;
      });
    });
    const client = await connect(undefined, era);

    await expect(
      client.callTool(
        { arguments: { comprobante: SALE, entorno: 'testing', tipo: 'fc' }, name: 'emitir_comprobante' },
        { signal: controller.signal },
      ),
    ).rejects.toThrow();
    await closed;
    // Lo que sigue en la cola ya pasó cuando contesta otro pedido.
    await ask('pendientes', { entorno: 'testing' });

    expect(ranCommands().flat()).not.toContain('--emitir');
    expect(sentToArca()).toBe(0);
  });

  it('si se cierra el programa de IA, la ventana también', async () => {
    let signal: AbortSignal | undefined;
    const client = await connect(undefined, era);

    answers(async (question) => {
      signal = question.signal;
      await client.close();
      await vi.waitFor(() => expect(question.signal.aborted).toBe(true));

      return 'si' as const;
    });

    await expect(emit()).rejects.toThrow();
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    // Lo que el servidor haría después del sí corre en el mismo proceso.
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    expect(ranCommands().flat()).not.toContain('--emitir');
    expect(sentToArca()).toBe(0);
  });

  it.each([
    ['acepta', YES],
    ['rechaza', () => ({ action: 'decline' }) as const],
    ['cierra', () => ({ action: 'cancel' }) as const],
  ])('con cuadro no se abre la ventana: la persona lo %s', async (_what, reply) => {
    await connect(reply, era);
    await emit();

    expect(shownForms()).toHaveLength(1);
    expect(askInWindow).not.toHaveBeenCalled();
  });
});

it('si el cuadro falla tampoco se abre la ventana', async () => {
  await connect(() => {
    throw new Error('no se pudo dibujar');
  }, 'legacy');

  expect((await emit()).data).toMatchObject({ emitido: 'no', motivo: 'fallo' });
  expect(askInWindow).not.toHaveBeenCalled();
});

it('con otra venta igual, el botón del sí es que es otra', async () => {
  await run('fc', '-m', '1000', '--cs', '--cfinal', '--emitir', '--json');
  answers(() => 'no');
  await connect(undefined);
  await emit();

  expect(windows()[0]?.accept).toBe('Sí, emitir otra');
  expect(windows()[0]?.text).toMatch(/^¿Es otra venta\? /);
});

it('con muchos ítems corta el detalle, dice cuánto falta y la pregunta queda entera', async () => {
  answers(() => 'no');
  await connect(undefined);
  await emit({
    concepto: 'productos',
    items: Array.from({ length: 60 }, (_, index) => ({
      cantidad: 1,
      descripcion: `Remera ${index + 1}`,
      precioUnitario: 100,
    })),
    tipoDocumento: 'consumidor-final',
  });

  const lines = windows()[0]?.text.split('\n') ?? [];

  expect(lines.length).toBeLessThan(35);
  expect(lines[0]).toBe('¿Emitimos en testing la factura C por $ 6.000?');
  expect(lines[1]).toContain('60 ítems');
  expect(lines.at(-1)).toMatch(
    /^Hay más datos que no entran acá \(\d+\)\. Para verlos, no confirmes y pedile la vista previa completa/,
  );
});

describe('cambiar precios', () => {
  const seed = async (count: number) => {
    for (let index = 1; index <= count; index += 1) {
      await run('items', 'agregar', `Remera ${index}`, '--precio', '100');
    }
  };
  const change = () => ask('cambiar_precios', { porcentaje: 10, sentido: 'aumentar' });
  const seen = () => windows()[0]?.text.split('\n') ?? [];

  it('con 12 ítems se ve cada uno, en un renglón', async () => {
    await seed(12);
    answers(() => 'no');
    await connect(undefined);
    await change();

    const [, detail] = windows()[0]!.text.split('\n\n');

    // El mismo renglón está también arriba, en el resumen.
    expect(detail!.split('\n').sort()).toEqual(
      Array.from({ length: 12 }, (_, index) => `Remera ${index + 1}: $ 100 → $ 110`).sort(),
    );
    expect(windows()[0]?.text).not.toContain('no entran');
  });

  it('con 40 no entran, y manda al comando, que muestra todos y pregunta', async () => {
    await seed(40);
    answers(() => 'no');
    await connect(undefined);

    const { data } = await change();

    expect(seen().at(-1)).toMatch(
      /^Hay más datos que no entran acá \(\d+\)\. Para verlos, no confirmes y corré en la terminal el comando /,
    );
    expect(data).toMatchObject({ comando: 'arcli items aumentar 10', guardado: false });

    vi.mocked(isInteractiveTerminal).mockReturnValue(true);
    vi.mocked(confirm).mockResolvedValue(false);

    const byHand = stripAnsi((await run('items', 'aumentar', '10')).stdout);

    for (let index = 1; index <= 40; index += 1) {
      expect(byHand).toMatch(new RegExp(`Remera ${index}\\b.*100.*110`));
    }

    expect(vi.mocked(confirm).mock.calls.at(-1)?.[0]).toBe('¿Cambiamos los precios?');
  });
});

it('la IA no puede contestarla ni elegirla: ninguna herramienta tiene un dato para eso', async () => {
  const { tools } = await (await connect(undefined)).listTools();

  expect(JSON.stringify(tools.map(({ inputSchema }) => inputSchema))).not.toMatch(/ventana|confirmar/i);
});
