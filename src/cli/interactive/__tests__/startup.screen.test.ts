import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CertificateExpiredError, type CertificateExpiryNotice } from '../../../modules/config/certificate-expiry';
import { listMissingSetupKeys } from '../../../modules/interactive/config-fields';
import { type ArcaHealth, checkArcaHealth } from '../../../modules/parameters/health';
import { checkForUpdate, type UpdateCheckResult } from '../../../modules/update-check/update-check.service';
import { ResentSignalError } from '../../interruption';
import { runConfigMenu, runGuidedSetup } from '../config.flow';
import { runInvoiceFlow } from '../invoice.flow';
import { createAssistantSalesPoints } from '../point-of-sale';
import { runQueriesMenu } from '../queries.flow';
import { createInteractiveSession } from '../session';
import { runStatusFlow } from '../status.flow';
import { runUpdateFlow } from '../update.flow';

import {
  BACKSPACE,
  closeScreen,
  count,
  CTRL_C,
  type Deferred,
  deferred,
  DOWN,
  ended,
  ENTER,
  ESCAPE,
  history,
  lines as screenLines,
  marked,
  openScreen,
  pause,
  press,
  resize,
  running,
  screen,
  start,
  text,
  UP,
  writes,
} from './assistant-screen';

/**
 * El arranque del asistente (TUI-49) en la pantalla de verdad: las preguntas reales sobre una terminal que interpreta
 * lo que se escribe. ARCA y npm responden cuando el test lo dice.
 */

vi.mock('../../../modules/interactive/config-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/interactive/config-fields')>()),
  listMissingSetupKeys: vi.fn(() => []),
}));
vi.mock('../../../modules/config/config.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/config/config.service')>()),
  ConfigService: class {
    public getConfig(): object {
      return {};
    }
  },
}));
vi.mock('../config.flow', () => ({ runConfigMenu: vi.fn(), runGuidedSetup: vi.fn() }));
// La de verdad, para contar cuántas veces se arman los puntos de venta.
vi.mock('../point-of-sale', async (importOriginal) => {
  const original = await importOriginal<typeof import('../point-of-sale')>();

  return { ...original, createAssistantSalesPoints: vi.fn(original.createAssistantSalesPoints) };
});
vi.mock('../repeat.flow', () => ({ runRepeatFlow: vi.fn() }));
vi.mock('../status.flow', () => ({ runStatusFlow: vi.fn() }));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn() }));
vi.mock('../note.flow', () => ({ runNoteFlow: vi.fn() }));
vi.mock('../queries.flow', () => ({ runQueriesMenu: vi.fn() }));
vi.mock('../update.flow', () => ({ runUpdateFlow: vi.fn() }));
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn() }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));
vi.mock('../session', () => ({ createInteractiveSession: vi.fn() }));
vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));

const UPDATE: UpdateCheckResult = { currentVersion: '2.6.0', latestVersion: '2.7.0' };
const UPDATE_ROW = 'Actualizar a la versión 2.7.0';
const PENDING = 'COMPROBANDO ARCA';

const runtime = {
  certificateNotices: [] as readonly CertificateExpiryNotice[],
  config: {},
  context: { cuit: 20333333334 },
  cuit: 20333333334,
  environment: 'testing',
  pointOfSale: 3,
};
const expiring: CertificateExpiryNotice = {
  daysRemaining: 10,
  environment: 'produccion',
  expired: false,
  expiresOn: '20/11/2026',
  message: 'El certificado de producción vence el 20/11/2026 (en 10 días).',
  summary: 'El certificado de producción vence el 20/11/2026 (en 10 días).',
};

const salesPointsActual = await vi.importActual<typeof import('../point-of-sale')>('../point-of-sale');
const unhandled = vi.fn();

let health: Array<Deferred<ArcaHealth>>;
let update: Deferred<null | UpdateCheckResult>;

/** Baja `rows` filas en el menú: es de acciones, escribir no filtra. */
const down = (rows: number) => Array.from({ length: rows }, () => DOWN);
/** "Consultas" y "Configuración", contando desde "Emitir factura". */
const QUERIES_ROW = 6;
const CONFIG_ROW = 8;

const seen = (value: string) => vi.waitFor(() => expect(screen()).toContain(value), { interval: 5, timeout: 700 });

/** Una sola barra y un solo menu, sin lineas que hayan quedado de otro dibujo. */
function expectOneMenu(): void {
  expect(count(/ TESTING /g)).toBe(1);
  expect(count(/¿Qué querés hacer\?/g)).toBe(1);
  expect(count(/Emitir nota de crédito/g)).toBe(1);
  expect(count(/ Salir$/gm)).toBe(1);
}

beforeEach(() => {
  health = [];
  update = deferred();
  unhandled.mockClear();
  process.on('unhandledRejection', unhandled);
  openScreen();
  vi.mocked(runUpdateFlow).mockImplementation(async () => false);
  // Consultas abre "Estado de ARCA", que ahora está adentro: como la de verdad, avisa que ya se vio.
  vi.mocked(runQueriesMenu).mockImplementation(async (session, onStatusShown) => {
    await runStatusFlow(session);
    onStatusShown?.();
  });
  vi.mocked(createInteractiveSession).mockImplementation(() => ({ arca: {}, runtime }) as never);
  vi.mocked(createAssistantSalesPoints).mockImplementation(salesPointsActual.createAssistantSalesPoints);
  vi.mocked(listMissingSetupKeys).mockImplementation(() => []);
  vi.mocked(checkForUpdate).mockImplementation(() => update.promise);
  vi.mocked(checkArcaHealth).mockImplementation(() => {
    const query = deferred<ArcaHealth>();

    health.push(query);

    return query.promise;
  });
});

afterEach(async () => {
  update.resolve(null);

  await closeScreen(() => health.forEach((query) => query.resolve('funcionando')));
  process.off('unhandledRejection', unhandled);
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('el asistente abre sin esperar (TUI-49)', () => {
  it('con ARCA y npm pendientes el menú ya está y responde a flechas y Enter; escribir no filtra', async () => {
    start();
    await seen('¿Qué querés hacer?');
    expect(screen()).toMatch(/━━ 20-33333333-4 · PV 3 ━+ COMPROBANDO ARCA ━ TESTING ━━/);
    expect(marked()).toEqual(['Emitir factura']);

    await press(DOWN);
    expect(marked()).toEqual(['Emitir recibo (nuevo)']);
    await press('c', 'o', 'n', 's', 'u', 'l');
    expect(screen()).not.toContain('Filtrar:');
    expect(screen()).not.toContain('escribí');
    expect(marked()).toEqual(['Emitir recibo (nuevo)']);
    await press(...down(QUERIES_ROW - 1));
    expect(marked()).toEqual(['Consultas (nuevo)']);
    expect(count(/ TESTING /g)).toBe(1);
    await press(ENTER);

    expect(runStatusFlow).toHaveBeenCalledTimes(1);
  });

  it('antes de que llegue la versión no hay líneas reservadas a la vista', async () => {
    start();
    await seen(PENDING);

    const lines = screenLines();
    const bar = lines.findIndex((line) => line.includes(PENDING));

    expect(lines.slice(bar + 1, bar + 6)).toEqual(['', '', '? ¿Qué querés hacer?', '', '❯ Emitir factura']);
  });

  it.each<[ArcaHealth, string]>([
    ['funcionando', 'ARCA FUNCIONANDO'],
    ['con-demoras', 'ARCA CON DEMORAS'],
    ['con-problemas', 'ARCA CON PROBLEMAS'],
    ['sin-respuesta', 'ARCA SIN RESPUESTA'],
  ])('%s: la barra cambia en su lugar y queda en el historial', async (result, label) => {
    start();
    await seen(PENDING);

    const bar = history().findIndex((line) => line.includes(PENDING));

    health[0]?.resolve(result);
    await seen(label);
    expect(history()[bar]).toContain(label);
    expect(text()).not.toContain(PENDING);
    expectOneMenu();

    await press(ESCAPE);
    await running();
    expect(text()).toContain(label);
    expect(count(/ TESTING /g)).toBe(1);
    expect(text()).not.toContain('¿Qué querés hacer?');
    expect(text()).not.toContain('SIN VERIFICAR');
  });

  it('si la consulta falla, es sin respuesta', async () => {
    start();
    await seen(PENDING);
    health[0]?.reject(new Error('falló'));
    await seen('ARCA SIN RESPUESTA');
    expectOneMenu();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('el historial queda como siempre: logo, barra y respuesta, con las mismas líneas en blanco', async () => {
    const flow = deferred<void>();

    vi.mocked(runInvoiceFlow).mockImplementationOnce(() => flow.promise as never);
    start();
    await seen(PENDING);
    health[0]?.resolve('funcionando');
    await seen('ARCA FUNCIONANDO');
    await press(ENTER);
    await seen('✔ ¿Qué querés hacer? Emitir factura');

    const lines = history();
    const answer = lines.findIndex((line) => line.startsWith('✔'));

    expect(lines[answer - 2]).toMatch(/ARCA FUNCIONANDO ━ TESTING ━━$/);
    expect(lines[answer - 1]).toBe('');
    expect(lines.slice(answer - 5, answer - 2)).toEqual([expect.stringContaining('v2.6.0'), '', '']);
    flow.resolve();
  });
});

describe('se elige antes de saber cómo está ARCA (TUI-49)', () => {
  /** "Emitir factura" queda abierto hasta que el test lo cierra. */
  function openInvoice(): Deferred<void> {
    const flow = deferred<void>();

    vi.mocked(runInvoiceFlow).mockImplementationOnce(() => flow.promise as never);

    return flow;
  }

  it.each<[ArcaHealth, RegExp]>([
    ['con-demoras', /ARCA con demoras/g],
    ['con-problemas', /ARCA con problemas/g],
    ['sin-respuesta', /ARCA sin respuesta/g],
  ])('%s: la barra dice SIN VERIFICAR y al volver al menú avisa una vez', async (result, warning) => {
    const flow = openInvoice();

    start();
    await seen(PENDING);
    await press(ENTER);
    expect(runInvoiceFlow).toHaveBeenCalledTimes(1);
    expect(text()).toMatch(/ARCA SIN VERIFICAR ━ TESTING/);
    expect(text()).not.toContain(PENDING);

    const before = writes();

    health[0]?.resolve(result);
    await pause();
    // En medio del flujo no se escribe nada.
    expect(writes()).toBe(before);

    flow.resolve();
    await seen('Emitir nota de crédito');
    expect(count(warning)).toBe(1);
    await press(ENTER);
    expect(count(warning)).toBe(1);
    expect(count(/ TESTING /g)).toBe(1);
  });

  it('si está bien, no avisa nada', async () => {
    const flow = openInvoice();

    start();
    await seen(PENDING);
    await press(ENTER);
    health[0]?.resolve('funcionando');
    flow.resolve();
    await seen('Emitir nota de crédito');
    expect(text()).toContain('ARCA SIN VERIFICAR');
    expect(text()).not.toMatch(/ARCA funcionando/i);
  });

  it.each([true, false])(
    '"Estado de ARCA" (en Consultas) ya lo muestra: no avisa (antes de volver: %s)',
    async (early) => {
      const flow = deferred<void>();

      vi.mocked(runStatusFlow).mockImplementationOnce(() => flow.promise);
      start();
      await seen(PENDING);
      await press(...down(QUERIES_ROW), ENTER);
      expect(text()).toContain('ARCA SIN VERIFICAR');

      if (early) {
        health[0]?.resolve('con-problemas');
      }

      flow.resolve();
      await seen('Emitir nota de crédito');
      health[0]?.resolve('con-problemas');
      await pause(50);
      await press(ENTER);
      expect(text()).not.toMatch(/ARCA con problemas/i);
    },
  );

  it.each(['falla', 'cancela'])('si "Estado de ARCA" se %s sin mostrarse, avisa', async (how) => {
    const name = how === 'cancela' ? 'ExitPromptError' : 'Error';

    vi.mocked(runStatusFlow).mockRejectedValueOnce(Object.assign(new Error('x'), { name }));
    start();
    await seen(PENDING);
    await press(...down(QUERIES_ROW), ENTER);
    health[0]?.resolve('con-problemas');
    await seen('ARCA con problemas');
    expect(count(/ARCA con problemas/g)).toBe(1);
  });

  it('si "Estado de ARCA" no abre porque la sesión falla, avisa', async () => {
    start();
    await seen(PENDING);
    vi.mocked(createInteractiveSession).mockImplementation(() => {
      throw new Error('Falta el CUIT');
    });
    await press(...down(QUERIES_ROW), ENTER);
    expect(runStatusFlow).not.toHaveBeenCalled();
    health[0]?.resolve('con-problemas');
    await seen('ARCA con problemas');
  });

  it('si el resultado llega con el menú ya abierto otra vez, avisa ahí, sin duplicar nada', async () => {
    start();
    await seen(PENDING);
    await press(ENTER);
    await seen('Emitir nota de crédito');
    await press(DOWN);
    health[0]?.resolve('sin-respuesta');
    await seen('ARCA sin respuesta');
    expect(marked()).toEqual(['Emitir recibo (nuevo)']);
    expect(count(/Emitir nota de crédito/g)).toBe(1);

    await press(ESCAPE);
    await running();
    expect(count(/ARCA sin respuesta/g)).toBe(1);
  });

  it('la versión que llega con un flujo abierto aparece en el próximo menú', async () => {
    const flow = openInvoice();

    start();
    await seen(PENDING);
    await press(ENTER);

    const before = writes();

    update.resolve(UPDATE);
    await pause();
    expect(writes()).toBe(before);

    flow.resolve();
    await seen(UPDATE_ROW);
  });
});

describe('la versión nueva llega con el menú abierto (TUI-49)', () => {
  async function arrive(): Promise<void> {
    update.resolve(UPDATE);
    await pause();
  }

  it('aparece arriba de todo y la marcada no cambia', async () => {
    start();
    await seen(PENDING);
    await arrive();
    await seen(UPDATE_ROW);
    expectOneMenu();
    expect(marked()).toEqual(['Emitir factura']);

    const lines = screenLines();

    expect(lines[lines.findIndex((line) => line.includes('Emitir factura')) - 2]).toContain(UPDATE_ROW);
    await press(ENTER);
    expect(runInvoiceFlow).toHaveBeenCalledTimes(1);
    expect(runUpdateFlow).not.toHaveBeenCalled();
  });

  it('se llega con las flechas y Enter la elige', async () => {
    start();
    await seen(PENDING);
    await arrive();
    await press(UP);
    expect(marked()).toEqual([UPDATE_ROW]);
    await press(ENTER);
    expect(runUpdateFlow).toHaveBeenCalledWith(UPDATE);
    expect(text()).toContain(`✔ ¿Qué querés hacer? ${UPDATE_ROW}`);
  });

  it('lo escrito antes no filtra: aparece entera, con la de siempre marcada', async () => {
    start();
    await seen(PENDING);
    await press('a', 'c', 't', 'u', 'a');
    expect(screen()).not.toContain('Filtrar:');
    await arrive();
    await seen(UPDATE_ROW);
    expect(screen()).not.toContain('Filtrar:');
    expect(marked()).toEqual(['Emitir factura']);
    await press(ENTER);
    expect(runInvoiceFlow).toHaveBeenCalledTimes(1);
    expect(runUpdateFlow).not.toHaveBeenCalled();
  });

  it('con "Salir" marcada, Enter sale', async () => {
    start();
    await seen(PENDING);
    await press(...Array.from({ length: 9 }, () => DOWN));
    expect(marked()).toEqual(['Salir']);
    await arrive();
    await seen(UPDATE_ROW);
    expect(marked()).toEqual(['Salir']);
    await press(ENTER);
    await running();
    expect(runUpdateFlow).not.toHaveBeenCalled();
    expect(text()).toContain('¡Hasta la próxima!');
  });
});

describe('volver de Configuración (TUI-49)', () => {
  const openConfig = () => press(...down(CONFIG_ROW), ENTER);

  it('la barra se rearma sin esperar', async () => {
    start();
    await seen(PENDING);
    await openConfig();
    await vi.waitFor(() => expect(health).toHaveLength(2));
    await seen(PENDING);
    await seen('Emitir nota de crédito');
    health[1]?.resolve('funcionando');
    await seen('ARCA FUNCIONANDO');
    expect(count(/ TESTING /g)).toBe(2);
    expect(text()).not.toContain(PENDING);
  });

  it('con otro entorno, la respuesta vieja no se muestra', async () => {
    vi.mocked(runConfigMenu).mockImplementationOnce(async () => {
      vi.mocked(createInteractiveSession).mockImplementation(
        () => ({ arca: {}, runtime: { ...runtime, environment: 'produccion' } }) as never,
      );
    });
    start();
    await seen(PENDING);
    await openConfig();
    await seen('PRODUCCIÓN');
    health[0]?.resolve('sin-respuesta');
    await pause();
    expect(text()).not.toMatch(/ARCA sin respuesta/i);
    expect(screen()).toMatch(/COMPROBANDO ARCA ━ PRODUCCIÓN/);
    await press(ENTER);
    expect(text()).not.toMatch(/ARCA sin respuesta/i);
  });

  it('la que llega después de cancelar Configuración, tampoco: pudo cambiar el entorno', async () => {
    vi.mocked(runConfigMenu).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ExitPromptError' }));
    start();
    await seen(PENDING);
    await openConfig();
    await seen('Cancelado');
    health[0]?.resolve('sin-respuesta');
    await pause();
    expect(text()).not.toMatch(/ARCA sin respuesta/i);
  });

  it('con Ctrl+C adentro, la barra y los puntos de venta se rearman como al volver', async () => {
    vi.mocked(runConfigMenu).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ExitPromptError' }));
    start();
    await seen(PENDING);
    expect(createAssistantSalesPoints).toHaveBeenCalledTimes(1);
    await openConfig();
    await seen('Cancelado');
    await vi.waitFor(() => expect(health).toHaveLength(2));
    expect(createAssistantSalesPoints).toHaveBeenCalledTimes(2);
    health[1]?.resolve('funcionando');
    await seen('ARCA FUNCIONANDO');
    expect(count(/ TESTING /g)).toBe(2);
  });
});

describe('volver de Configuración con la segunda señal', () => {
  it('no rearma la barra ni los puntos de venta: el proceso está por terminar', async () => {
    vi.mocked(runConfigMenu).mockRejectedValueOnce(new ResentSignalError('SIGINT'));
    start();
    await seen(PENDING);
    await press(...down(CONFIG_ROW), ENTER);
    await expect(running()).rejects.toBeInstanceOf(ResentSignalError);
    expect(health).toHaveLength(1);
    expect(createAssistantSalesPoints).toHaveBeenCalledOnce();
  });
});

describe('primera configuración y certificados (TUI-49)', () => {
  it('si falta algo y hay sesión, la guía se ofrece sin esperar y la barra se completa', async () => {
    vi.mocked(listMissingSetupKeys).mockImplementationOnce(() => ['puntoVenta']);
    start();
    await seen('Falta completar la configuración');
    expect(screen()).toContain(PENDING);
    health[0]?.resolve('funcionando');
    await seen('ARCA FUNCIONANDO');
    expect(count(/ TESTING /g)).toBe(1);
    expect(count(/Falta completar la configuración/g)).toBe(1);
    await press(DOWN, ENTER);
    await seen('¿Qué querés hacer?');
    expect(runGuidedSetup).not.toHaveBeenCalled();
    expect(count(/ARCA FUNCIONANDO/g)).toBe(1);
  });

  it('sin configuración no consulta ARCA', async () => {
    vi.mocked(createInteractiveSession).mockImplementation(() => {
      throw new Error('Falta el CUIT');
    });
    update.resolve(null);
    start();
    await seen('¿Qué querés hacer?');
    expect(screen()).toMatch(/falta completar la configuración ━+ ARCA SIN VERIFICAR/);
    expect(checkArcaHealth).not.toHaveBeenCalled();
  });

  it('con el certificado vencido no consulta ARCA', async () => {
    vi.mocked(createInteractiveSession).mockImplementation(() => {
      throw new CertificateExpiredError({ ...expiring, expired: true });
    });
    update.resolve(null);
    start();
    await seen('¿Qué querés hacer?');
    expect(screen()).toMatch(/certificado vencido ━+ ARCA SIN VERIFICAR ━ PRODUCCIÓN/);
    expect(checkArcaHealth).not.toHaveBeenCalled();
  });

  it('el recuadro de certificados por vencer queda bajo la barra', async () => {
    vi.mocked(createInteractiveSession).mockImplementation(
      () => ({ arca: {}, runtime: { ...runtime, certificateNotices: [expiring] } }) as never,
    );
    start();
    await seen(PENDING);
    health[0]?.resolve('con-demoras');
    await seen('ARCA CON DEMORAS');

    const lines = history();
    const bar = lines.findIndex((line) => line.includes('ARCA CON DEMORAS'));
    const box = lines.findIndex((line) => line.includes('vence el 20/11/2026'));

    expect(box).toBeGreaterThan(bar);
    expect(count(/vence el 20\/11\/2026/g)).toBe(1);
    expectOneMenu();
    await press(ESCAPE);
    await running();
    expect(count(/vence el 20\/11\/2026/g)).toBe(1);
  });
});

describe('terminal angosta, baja o ASCII (TUI-49)', () => {
  it('si la barra y el menú no entran en el alto, espera como siempre', async () => {
    resize(100, 18);
    start();
    await pause(50);
    expect(text()).not.toContain('¿Qué querés hacer?');
    health[0]?.resolve('funcionando');
    update.resolve(UPDATE);
    await seen('Emitir factura');
    expect(count(/ARCA FUNCIONANDO/g)).toBe(1);
    expect(text()).not.toContain(PENDING);
    expect(marked()).toEqual([UPDATE_ROW]);
  });

  it('en 80x24 con el recuadro de certificados no entra: espera como siempre', async () => {
    vi.mocked(createInteractiveSession).mockImplementation(
      () => ({ arca: {}, runtime: { ...runtime, certificateNotices: [expiring] } }) as never,
    );
    resize(80, 24);
    start();
    await pause(50);
    expect(text()).not.toContain('¿Qué querés hacer?');
    health[0]?.resolve('funcionando');
    update.resolve(null);
    await seen('Emitir factura');
    expect(count(/ARCA FUNCIONANDO/g)).toBe(1);
    expect(count(/vence el 20\/11\/2026/g)).toBe(1);
  });

  it('en 80x24 no espera y nada se duplica, tampoco al escribir y con la versión', async () => {
    resize(80, 24);
    start();
    await seen(PENDING);
    await press('i');
    health[0]?.resolve('con-problemas');
    update.resolve(UPDATE);
    await seen('ARCA CON PROBLEMAS');
    await press(BACKSPACE, DOWN, DOWN, DOWN, UP);
    expectOneMenu();
    await press(ESCAPE);
    await running();
    expect(text()).not.toContain('Emitir nota');
    expect(count(/ARCA CON PROBLEMAS/g)).toBe(1);
  });

  it('angosta: la barra de dos líneas y las filas cortadas no se duplican', async () => {
    resize(40, 60);
    start();
    await seen(PENDING);
    health[0]?.resolve('con-problemas');
    await seen('ARCA CON PROBLEMAS');
    update.resolve(UPDATE);
    await seen(UPDATE_ROW);
    await press(DOWN, UP, 'n', BACKSPACE);
    expect(count(/ PV 3 /g)).toBe(1);
    expect(count(/¿Qué querés hacer\?/g)).toBe(1);
    expect(count(/Emitir nota de crédito/g)).toBe(1);
    await press(ESCAPE);
    await running();
    expect(text()).not.toContain('Emitir nota');
    expect(count(/ PV 3 /g)).toBe(1);
  });

  it('sin Unicode, "COMPROBANDO ARCA"', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    try {
      start();
      await seen('COMPROBANDO ARCA');
      expect(text()).not.toContain('…');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('salir con consultas pendientes (TUI-49)', () => {
  it.each<[string, readonly string[]]>([
    ['Salir', [...Array.from({ length: 9 }, () => DOWN), ENTER]],
    ['Esc', [ESCAPE]],
    ['Ctrl+C', [CTRL_C]],
  ])('%s: termina, cancela las consultas y después no escribe', async (_name, keys) => {
    start();
    await seen(PENDING);
    await press(...keys);
    await vi.waitFor(() => expect(ended()).toBe(true), { timeout: 700 });
    expect(text()).toMatch(/ARCA SIN VERIFICAR ━ TESTING/);
    expect(text()).toContain('¡Hasta la próxima!');

    const signal = (vi.mocked(checkForUpdate).mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined)?.signal;

    expect(signal?.aborted).toBe(true);

    const before = writes();

    health[0]?.reject(new Error('tarde'));
    update.reject(new Error('tarde'));
    await pause();
    expect(writes()).toBe(before);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
