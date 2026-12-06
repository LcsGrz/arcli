import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { CLOCK_CONFIG, rejectWsfe, sdk } from '../../__tests__/clock.fixture';
import { runInteractiveMode } from '../interactive-mode';

import { FC_STEPS, FE_STEPS, useOnePathFixture } from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { type Answers, type Asked, pointOfSaleQuestions, startAnswers } from './point-of-sale.prompts';
import { rejecting } from './script';

/**
 * TUI-38, lugar 1: sin punto de venta en la config, el asistente lo pide de la lista de ARCA (WSFE para A, B, C, FCE y
 * recibos; WSFEX para la E), con "Usar lo escrito" para otro. Todo por el asistente entero (`runInteractiveMode`), con
 * la config en una carpeta temporal y el SDK de ARCA falso (`clock.fixture`): así no importa dónde viva la lista
 * consultada, mientras dure lo que dura el asistente.
 *
 * Se supone que:
 * - la pregunta empieza con "Punto de venta" y es `chooseOrTypeStep` (la lista donde también se escribe, TUI-35);
 * - cada fila empieza con el número del punto de venta (`3   CAE - RECE · bloqueado`, como el diseño);
 * - WSFE se consulta con `FEParamGetPtosVenta` (`electronicBillingService.getSalesPoints`) y WSFEX con
 *   `FEXGetPARAM_PtoVenta` (`wsfexService.getParamPtoVenta`), sin que el asistente toque otra cosa del SDK.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../prompts', async (original) =>
  (await import('./point-of-sale.prompts')).answeringPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));

const profile = useOnePathFixture();

/** WSFE: dos habilitados, uno bloqueado y uno de baja. */
const WSFE_POINTS = {
  resultGet: {
    ptoVenta: [
      { bloqueado: 'N', emisionTipo: 'CAE - RECE', fechaBaja: 'NULL', nro: 2 },
      { bloqueado: 'N', emisionTipo: 'CAE - RECE', fechaBaja: 'NULL', nro: 3 },
      { bloqueado: 'S', emisionTipo: 'CAE - RECE', fechaBaja: 'NULL', nro: 5 },
      { bloqueado: 'N', emisionTipo: 'CAE - RECE', fechaBaja: '20250301', nro: 6 },
    ],
  },
};
/** WSFEX: uno habilitado y uno bloqueado, ninguno en común con WSFE. */
const WSFEX_POINTS = {
  FEXGetPARAM_PtoVentaResult: {
    FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
    FEXEvents: { EventCode: 0, EventMsg: 'OK' },
    FEXResultGet: {
      ClsFEXResponse_PtoVenta: [
        { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 4 },
        { Pve_Bloqueado: 'S', Pve_FchBaja: 'NULL', Pve_Nro: 8 },
      ],
    },
  },
};
/** "Sin Resultados": lo que contesta testing a un CUIT sin puntos de web service. */
const WSFE_NO_RESULTS = { errors: { err: [{ code: 602, msg: 'Sin Resultados' }] } };

/** El del flujo (lugar 1), no "Punto de venta de la factura E" de la nota E (lugar 4). */
const POINT_OF_SALE = /^Punto de venta(?! de)/;
const SAVE_OFFER = /^¿Guardamos el punto de venta/;
const FETCH_FAILED = 'No se pudo traer la lista de ARCA';
const OLD_NOTICE = 'No hay un punto de venta en la configuración';

/** Una respuesta por paso, en el orden en que llegue cada pregunta. */
const once = (steps: Steps): Answers => steps.map(([question, answer]) => [question, [answer]] as const);

/** El asistente entero: la guía de la primera vez se deja para después, y después del flujo, "Salir". */
async function assistant(answers: Answers, options: { readonly onAsk?: (message: string) => void } = {}) {
  const script = startAnswers(
    [
      // Después de las del test: la primera que coincide responde, y un test puede contestar la oferta con "Sí".
      ...answers,
      [SAVE_OFFER, ['No']],
      [/^Falta completar la configuración/, ['Después']],
    ],
    { onAsk: options.onAsk, stdout: () => profile.stdout },
  );
  const error: unknown = await runInteractiveMode({}).then(
    () => undefined,
    (reason: unknown) => reason,
  );

  return { error, failures: script.failures, output: stripAnsi(profile.stdout) };
}

/** El número de cada fila de la lista, por cómo empieza su texto. */
function listedNumbers(asked: Asked | undefined): number[] {
  return (asked?.rows ?? []).map((row) => Number(/^\s*(\d+)/.exec(stripAnsi(row.label))?.[1]));
}

/** La única pregunta del punto de venta: que sea la lista y no el texto de hoy. */
function onlyPointOfSaleList(): Asked {
  const questions = pointOfSaleQuestions(POINT_OF_SALE);

  expect(questions.map((asked) => asked.kind)).toEqual(['chooseOrTypeStep']);

  return questions[0] as Asked;
}

function savedConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(profile.configDirectory, 'config.json'), 'utf8')) as Record<string, unknown>;
}

const EMIT_FC = [
  [/^¿Qué querés hacer\?/, ['Emitir factura', 'Salir']],
  ...once(FC_STEPS),
  [/Emitimos/, ['Sí, emitir ahora']],
] as const satisfies Answers;

describe('sin punto de venta en la config (TUI-38)', () => {
  beforeEach(() => {
    profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, puntoVentaPorDefecto: undefined }));
    sdk.wsfe.getSalesPoints.mockResolvedValue(WSFE_POINTS);
    sdk.wsfex.getParamPtoVenta.mockResolvedValue(WSFEX_POINTS);
  });

  it('criterio 1: la factura C muestra la lista de WSFE con solo los habilitados, y elegir 3 emite en el 3', async () => {
    const run = await assistant([[POINT_OF_SALE, ['3']], ...EMIT_FC]);

    expect(run.failures).toEqual([]);
    expect(run.error).toBeUndefined();

    const list = onlyPointOfSaleList();

    // Ni el bloqueado (5) ni el de baja (6): con esos ARCA rechaza.
    expect(listedNumbers(list).sort()).toEqual([2, 3]);
    expect(sdk.wsfex.getParamPtoVenta).not.toHaveBeenCalled();
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect(sdk.wsfe.createVoucher.mock.calls[0]?.[0]).toMatchObject({ PtoVta: 3 });
  });

  it('criterio 1: "Usar lo escrito" acepta otro número, validado como hoy, y emite en ese', async () => {
    const run = await assistant([
      [POINT_OF_SALE, [rejecting('7', ['0', /El punto de venta tiene que ser un número entero positivo/])]],
      ...EMIT_FC,
    ]);

    expect(run.failures).toEqual([]);
    expect(listedNumbers(onlyPointOfSaleList())).not.toContain(7);
    expect(sdk.wsfe.createVoucher.mock.calls[0]?.[0]).toMatchObject({ PtoVta: 7 });
  });

  it('criterio 2: la factura E muestra la lista de WSFEX (solo habilitados) y emite en el elegido', async () => {
    const run = await assistant([
      [POINT_OF_SALE, ['4']],
      [/^¿Qué querés hacer\?/, ['Emitir factura', 'Salir']],
      ...once(FE_STEPS),
      [/Emitimos/, ['Sí, emitir ahora']],
      // El cliente del exterior escrito: se ofrece guardarlo (CLIENTES-1 PR 5).
      [/como cliente para la próxima\?/, ['No']],
    ]);

    expect(run.failures).toEqual([]);
    expect(run.error).toBeUndefined();
    // Una sola pregunta, con la lista de la E: ni la de WSFE (2, 3) ni el bloqueado de WSFEX (8).
    expect(listedNumbers(onlyPointOfSaleList())).toEqual([4]);
    expect(sdk.wsfex.getParamPtoVenta).toHaveBeenCalled();
    expect(sdk.wsfex.authorize).toHaveBeenCalledTimes(1);
    expect(sdk.wsfex.authorize.mock.calls[0]?.[0]).toMatchObject({ Cmp: { Punto_vta: 4 } });
  });

  it('criterio 2: la nota de crédito E también pide el punto de venta de la lista de WSFEX', async () => {
    const run = await assistant([
      // Volver desde la primera pregunta de la nota E vuelve a esta lista, con el elegido marcado (revisión de #369).
      [POINT_OF_SALE, ['4', BACK]],
      [/^¿Qué querés hacer\?/, ['Emitir nota de crédito', 'Salir']],
      [/Sobre qué comprobante/, ['Facturas', BACK]],
      [/Qué factura\?/, ['Factura de exportación E', BACK]],
      // El de la factura que ajusta (lugar 4) no es este: se vuelve desde ahí.
      [/^Punto de venta de la factura E/, [BACK]],
    ]);
    const questions = pointOfSaleQuestions(POINT_OF_SALE);

    expect(run.failures).toEqual([]);
    expect(questions.map((asked) => asked.kind)).toEqual(['chooseOrTypeStep', 'chooseOrTypeStep']);
    expect(questions.map((asked) => listedNumbers(asked))).toEqual([[4], [4]]);
    expect(questions[1]?.options?.previous).toBe(4);
    expect(sdk.wsfex.getParamPtoVenta).toHaveBeenCalledTimes(1);
  });

  /** Las preguntas del punto de venta de la E: la segunda, después de Esc en la primera pregunta, arranca en el 4. */
  const expectBackToTheList = (run: Awaited<ReturnType<typeof assistant>>) => {
    const questions = pointOfSaleQuestions(POINT_OF_SALE);

    expect(run.failures).toEqual([]);
    expect(questions.map((asked) => listedNumbers(asked))).toEqual([[4], [4]]);
    expect(questions[0]?.options?.previous).toBeUndefined();
    expect(questions[1]?.options?.previous).toBe(4);
    expect(sdk.wsfex.getParamPtoVenta).toHaveBeenCalledTimes(1);
  };

  it('Esc en la primera pregunta de la factura E vuelve a la lista, con el 4 marcado (revisión de #369)', async () => {
    expectBackToTheList(
      await assistant([
        [POINT_OF_SALE, ['4', BACK]],
        [/^¿Qué querés hacer\?/, ['Emitir factura', 'Salir']],
        [/comprobante/, ['Factura de exportación E', BACK]],
        [/cliente del exterior/, [BACK]],
      ]),
    );
  });

  it('Esc en la primera pregunta de Repetir E vuelve a la lista, con el 4 marcado (revisión de #369)', async () => {
    expectBackToTheList(
      await assistant([
        [POINT_OF_SALE, ['4', BACK]],
        [/^¿Qué querés hacer\?/, ['Repetir un comprobante anterior', 'Salir']],
        [/comprobante querés repetir/, ['Factura de exportación E', BACK]],
        [/Cuál repetimos/, [BACK]],
      ]),
    );
  });

  it('criterio 3: con la lista vacía (602) se consulta y se pide como texto, sin aviso', async () => {
    sdk.wsfe.getSalesPoints.mockResolvedValue(WSFE_NO_RESULTS);

    const run = await assistant([[POINT_OF_SALE, ['3']], ...EMIT_FC]);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).toHaveBeenCalledTimes(1);
    // Texto: la pregunta de hoy o la lista sin filas, que es lo mismo (`chooseOrTypeStep` sin filas).
    expect(pointOfSaleQuestions(POINT_OF_SALE).flatMap((asked) => asked.rows ?? [])).toEqual([]);
    expect(run.output).not.toContain(FETCH_FAILED);
    expect(sdk.wsfe.createVoucher.mock.calls[0]?.[0]).toMatchObject({ PtoVta: 3 });
  });

  it('criterio 3: si ARCA falla, avisa antes de preguntar, se escribe el número y el flujo sigue', async () => {
    sdk.wsfe.getSalesPoints.mockRejectedValue(new Error('ECONNRESET'));

    const run = await assistant([[POINT_OF_SALE, ['3']], ...EMIT_FC]);
    const [question] = pointOfSaleQuestions(POINT_OF_SALE);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).toHaveBeenCalled();
    expect(stripAnsi(question?.stdoutBefore ?? '')).toContain(`${FETCH_FAILED}: escribí el número.`);
    expect(question?.rows ?? []).toEqual([]);
    expect(sdk.wsfe.createVoucher.mock.calls[0]?.[0]).toMatchObject({ PtoVta: 3 });
  });

  it('criterio 4: dos flujos en la misma sesión del asistente consultan la lista una sola vez', async () => {
    const run = await assistant([
      [POINT_OF_SALE, [BACK, BACK]],
      [/^¿Qué querés hacer\?/, ['Emitir factura', 'Emitir recibo', 'Salir']],
      // Si el punto de venta se pregunta después del comprobante: volver desde el punto de venta y desde el comprobante.
      [/comprobante/, ['Factura C', BACK]],
      [/Qué recibo/, ['Recibo C', BACK]],
    ]);

    expect(run.failures).toEqual([]);
    expect(pointOfSaleQuestions(POINT_OF_SALE).map((asked) => listedNumbers(asked))).toEqual([
      [2, 3],
      [2, 3],
    ]);
    expect(sdk.wsfe.getSalesPoints).toHaveBeenCalledTimes(1);
  });

  it('criterio 4: un error no queda guardado: el flujo siguiente vuelve a consultar y muestra la lista', async () => {
    sdk.wsfe.getSalesPoints.mockRejectedValueOnce(new Error('ECONNRESET'));

    const run = await assistant([
      [POINT_OF_SALE, [BACK, BACK]],
      [/^¿Qué querés hacer\?/, ['Emitir factura', 'Emitir factura', 'Salir']],
      [/comprobante/, ['Factura C', BACK, 'Factura C', BACK]],
    ]);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).toHaveBeenCalledTimes(2);
    expect(pointOfSaleQuestions(POINT_OF_SALE).map((asked) => listedNumbers(asked))).toEqual([[], [2, 3]]);
  });

  it('criterio 9: elegido en el flujo y emitido con CAE, ofrece guardarlo; "Sí" lo guarda', async () => {
    const run = await assistant([
      [/^¿Guardamos el punto de venta 3 en la configuración\?$/, ['Sí']],
      [POINT_OF_SALE, ['3']],
      ...EMIT_FC,
    ]);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect(savedConfig().puntoVentaPorDefecto).toBe(3);
  });

  it('criterio 9: la oferta reemplaza el aviso de hoy, y "No" no guarda nada', async () => {
    const run = await assistant([
      [/^¿Guardamos el punto de venta 3 en la configuración\?$/, ['No']],
      [POINT_OF_SALE, ['3']],
      ...EMIT_FC,
    ]);

    expect(run.failures).toEqual([]);
    expect(pointOfSaleQuestions(/^¿Guardamos el punto de venta 3 en la configuración\?$/)).toHaveLength(1);
    expect(run.output).not.toContain(OLD_NOTICE);
    expect(savedConfig().puntoVentaPorDefecto).toBeUndefined();
  });

  it('criterio 9: Ctrl+C en la oferta es "No": no guarda y no dice que no se emitió', async () => {
    const run = await assistant([[POINT_OF_SALE, ['3']], ...EMIT_FC], {
      onAsk: (message) => {
        if (SAVE_OFFER.test(message)) {
          throw ctrlC();
        }
      },
    });

    expect(run.failures).toEqual([]);
    expect(pointOfSaleQuestions(SAVE_OFFER)).toHaveLength(1);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect(run.output).not.toContain('No se emitió nada');
    expect(savedConfig().puntoVentaPorDefecto).toBeUndefined();
  });

  it('criterio 9: después de una E emitida con CAE no ofrece guardar el punto de venta de WSFEX (revisión de #369)', async () => {
    const run = await assistant([
      [POINT_OF_SALE, ['4']],
      [/^¿Qué querés hacer\?/, ['Emitir factura', 'Salir']],
      ...once(FE_STEPS),
      [/Emitimos/, ['Sí, emitir ahora']],
      // El cliente del exterior escrito: se ofrece guardarlo (CLIENTES-1 PR 5).
      [/como cliente para la próxima\?/, ['No']],
    ]);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfex.authorize).toHaveBeenCalledTimes(1);
    // Con CAE: la oferta faltaría por la E, no porque ARCA no lo autorizó.
    expect(run.output).toMatch(/CAE/);
    expect(pointOfSaleQuestions(SAVE_OFFER)).toEqual([]);
    expect(savedConfig().puntoVentaPorDefecto).toBeUndefined();
  });

  it('Mis comprobantes lista todos, también los bloqueados y los de baja: sirve para buscar viejos (revisión de #369)', async () => {
    const run = await assistant([
      [/^¿Qué querés hacer\?/, ['Consultas', 'Salir']],
      [/^¿Qué querés consultar\?/, ['Mis comprobantes', BACK]],
      [/Qué comprobantes querés consultar/, ['Factura C', BACK]],
      [POINT_OF_SALE, [BACK]],
    ]);

    expect(run.failures).toEqual([]);
    expect(listedNumbers(onlyPointOfSaleList()).sort()).toEqual([2, 3, 5, 6]);
  });

  it('criterio 4: la lista se consulta de nuevo después de Configuración (puede cambiar el entorno)', async () => {
    const run = await assistant([
      [/^¿Qué querés hacer\?/, ['Emitir factura', 'Configuración', 'Emitir factura', 'Salir']],
      [/comprobante/, ['Factura C', BACK, 'Factura C', BACK]],
      [POINT_OF_SALE, [BACK, BACK]],
      [/^Configuración/, [BACK]],
    ]);

    expect(run.failures).toEqual([]);
    expect(pointOfSaleQuestions(POINT_OF_SALE)).toHaveLength(2);
    expect(sdk.wsfe.getSalesPoints).toHaveBeenCalledTimes(2);
  });

  it('criterio 9: sin CAE (rechazado) no ofrece guardarlo', async () => {
    sdk.wsfe.createVoucher.mockImplementation(rejectWsfe);

    const run = await assistant([[POINT_OF_SALE, ['3']], ...EMIT_FC]);

    expect(run.failures).toEqual([]);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    expect(pointOfSaleQuestions(SAVE_OFFER)).toEqual([]);
    expect(savedConfig().puntoVentaPorDefecto).toBeUndefined();
  });
});

describe('con punto de venta en la config (TUI-38)', () => {
  it('criterio 5: no pregunta el punto de venta ni consulta la lista, y emite en el de la config', async () => {
    const run = await assistant(EMIT_FC);

    expect(run.failures).toEqual([]);
    expect(run.error).toBeUndefined();
    expect(pointOfSaleQuestions(POINT_OF_SALE)).toEqual([]);
    expect(pointOfSaleQuestions(SAVE_OFFER)).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).not.toHaveBeenCalled();
    expect(sdk.wsfex.getParamPtoVenta).not.toHaveBeenCalled();
    expect(sdk.wsfe.createVoucher.mock.calls[0]?.[0]).toMatchObject({ PtoVta: 3 });
  });

  /** Ni pregunta ni consulta: lo mismo que la factura C, en el resto de los flujos que lo usan (revisión de #369). */
  const expectNoPointOfSale = (run: Awaited<ReturnType<typeof assistant>>) => {
    expect(run.failures).toEqual([]);
    expect(run.error).toBeUndefined();
    expect(pointOfSaleQuestions(POINT_OF_SALE)).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).not.toHaveBeenCalled();
    expect(sdk.wsfex.getParamPtoVenta).not.toHaveBeenCalled();
  };

  it('criterio 5 en la E: va directo a su primera pregunta', async () => {
    expectNoPointOfSale(
      await assistant([
        [/^¿Qué querés hacer\?/, ['Emitir factura', 'Salir']],
        [/comprobante/, ['Factura de exportación E', BACK]],
        [/cliente del exterior/, [BACK]],
      ]),
    );
  });

  it('criterio 5 en las notas A, B y C', async () => {
    expectNoPointOfSale(
      await assistant([
        [/^¿Qué querés hacer\?/, ['Emitir nota de crédito', 'Salir']],
        [/Sobre qué comprobante/, ['Facturas', BACK]],
        [/Qué factura\?/, ['Factura C']],
        [/A qué la asociamos/, [BACK]],
      ]),
    );
  });

  it('criterio 5 en la nota E: el de la nota no se pregunta; solo la lista de su factura (lugar 4)', async () => {
    const run = await assistant([
      [/^¿Qué querés hacer\?/, ['Emitir nota de crédito', 'Salir']],
      [/Sobre qué comprobante/, ['Facturas', BACK]],
      [/Qué factura\?/, ['Factura de exportación E', BACK]],
      [/^Punto de venta de la factura E/, [BACK]],
    ]);

    expect(run.failures).toEqual([]);
    expect(pointOfSaleQuestions(POINT_OF_SALE)).toEqual([]);
    expect(sdk.wsfe.getSalesPoints).not.toHaveBeenCalled();
    expect(sdk.wsfex.getParamPtoVenta).toHaveBeenCalledTimes(1);
  });

  it('criterio 5 en Repetir: busca en el de la config', async () => {
    expectNoPointOfSale(
      await assistant([
        [/^¿Qué querés hacer\?/, ['Repetir un comprobante anterior', 'Salir']],
        [/comprobante querés repetir/, ['Factura C', BACK]],
        [/Cuál repetimos/, [BACK]],
      ]),
    );
  });

  it('criterio 5 en Mis comprobantes: lista los del de la config', async () => {
    expectNoPointOfSale(
      await assistant([
        [/^¿Qué querés hacer\?/, ['Consultas', 'Salir']],
        [/^¿Qué querés consultar\?/, ['Mis comprobantes', BACK]],
        [/Qué comprobantes querés consultar/, ['Factura C', BACK]],
        [/Qué factura C querés ver/, [BACK]],
      ]),
    );
  });
});
