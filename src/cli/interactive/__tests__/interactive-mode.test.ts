import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { PRODUCTION_RENEWAL_GUIDE_URL } from '../../../lib/links';
import { CertificateExpiredError, type CertificateExpiryNotice } from '../../../modules/config/certificate-expiry';
import { listMissingSetupKeys } from '../../../modules/interactive/config-fields';
import { checkArcaHealth } from '../../../modules/parameters/health';
import { checkForUpdate } from '../../../modules/update-check/update-check.service';
import { at } from '../../../testing/indices';
import { noticePanel, stripAnsi } from '../../../ui';
import { ResentSignalError } from '../../interruption';
import { CLI_VERSION } from '../../version';
import { runConfigMenu, runGuidedSetup } from '../config.flow';
import { runInteractiveMode } from '../interactive-mode';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { finishPageSaves, showUndeliveredPageSaves } from '../page-saves';
import { chooseOne, confirm } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import { runRepeatFlow } from '../repeat.flow';
import { createInteractiveSession } from '../session';
import { runStatusFlow } from '../status.flow';
import { runUpdateFlow } from '../update.flow';

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  chooseOne: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../../modules/interactive/config-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/interactive/config-fields')>()),
  listMissingSetupKeys: vi.fn(() => []),
}));
/** Con `value`, la proxima lectura de la config falla, como con un config.json roto. */
const configThrows = vi.hoisted(() => ({ value: false }));

vi.mock('../../../modules/config/config.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/config/config.service')>()),
  ConfigService: class {
    public close(): void {}
    public ensureInitialized(): void {}
    public getConfig(): object {
      if (configThrows.value) {
        configThrows.value = false;
        throw new Error('config.json ilegible');
      }

      return {};
    }
  },
}));
vi.mock('../config.flow', () => ({ runConfigMenu: vi.fn(), runGuidedSetup: vi.fn() }));
vi.mock('../repeat.flow', () => ({ runRepeatFlow: vi.fn() }));
vi.mock('../status.flow', () => ({ runStatusFlow: vi.fn() }));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn() }));
vi.mock('../note.flow', () => ({ runNoteFlow: vi.fn() }));
vi.mock('../queries.flow', () => ({ runQueriesMenu: vi.fn() }));
vi.mock('../update.flow', () => ({ runUpdateFlow: vi.fn() }));
vi.mock('../page-saves', () => ({ finishPageSaves: vi.fn(async () => undefined), showUndeliveredPageSaves: vi.fn() }));
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
const runtime = {
  certificateNotices: [],
  config: {},
  context: { cuit: 20333333334 },
  cuit: 20333333334,
  environment: 'testing',
  pointOfSale: 3,
};

vi.mock('../session', () => ({
  createInteractiveSession: vi.fn(() => ({ runtime })),
}));

const chooseOneMock = vi.mocked(chooseOne);

function certificateNotice(expired: boolean): CertificateExpiryNotice {
  const summary = expired
    ? 'El certificado de producción venció el 20/11/2026.'
    : 'El certificado de producción vence el 20/11/2026 (en 10 días).';

  return {
    daysRemaining: expired ? -1 : 10,
    environment: 'produccion',
    expired,
    expiresOn: '20/11/2026',
    message: `${summary} Renovalo: ${PRODUCTION_RENEWAL_GUIDE_URL}`,
    summary,
  };
}
const cancellation = () => Object.assign(new Error('cancelado'), { name: 'ExitPromptError' });

describe('runInteractiveMode', () => {
  let output = '';

  beforeEach(() => {
    output = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('muestra la barra de estado y sale con "Salir"', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).toContain('ARCA FUNCIONANDO');
    expect(stripAnsi(output)).toMatch(/━━ 20-33333333-4 · PV 3 ━+ ARCA FUNCIONANDO ━ TESTING ━━/);
    expect(stripAnsi(output)).toContain(`v${CLI_VERSION}`);
    expect(output).toContain('¡Hasta la próxima!');
  });

  it('con razon social configurada, la barra la muestra en lugar del CUIT', async () => {
    vi.mocked(createInteractiveSession).mockReturnValueOnce({
      runtime: { ...runtime, config: { emisor: { razonSocial: 'GZSOFT SRL' } } },
    } as never);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(stripAnsi(output)).toContain('━━ GZSOFT SRL · PV 3 ━');
  });

  it('shows a certificate box right below the status bar when the certificate is about to expire', async () => {
    vi.mocked(createInteractiveSession).mockReturnValueOnce({
      runtime: {
        ...runtime,
        certificateExpiry: certificateNotice(false),
        certificateNotices: [certificateNotice(false)],
        environment: 'produccion',
      },
    } as never);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    const plain = stripAnsi(output);
    const barIndex = plain.search(/━━ 20-33333333-4 · PV 3 ━+ ARCA FUNCIONANDO ━ PRODUCCIÓN ━━/);
    const boxIndex = plain.indexOf('El certificado de producción vence el 20/11/2026 (en 10 días).');

    expect(barIndex).toBeGreaterThanOrEqual(0);
    expect(boxIndex).toBeGreaterThan(barIndex);
    expect(plain).toContain(`Renovalo: ${PRODUCTION_RENEWAL_GUIDE_URL}`);
    expect(plain.slice(barIndex, boxIndex)).toMatch(/┌/);
  });

  it('shows the production certificate box while working in testing', async () => {
    vi.mocked(createInteractiveSession).mockReturnValueOnce({
      runtime: { ...runtime, certificateNotices: [certificateNotice(false)] },
    } as never);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    const plain = stripAnsi(output);

    expect(plain).toMatch(/━━ 20-33333333-4 · PV 3 ━+ ARCA FUNCIONANDO ━ TESTING ━━/);
    expect(plain).toContain('El certificado de producción vence el 20/11/2026 (en 10 días).');
  });

  it('shows no certificate box when the certificate is fine', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).not.toContain('El certificado');
  });

  it('with an expired certificate, skips ARCA and explains it in the header', async () => {
    vi.mocked(createInteractiveSession).mockImplementationOnce(() => {
      throw new CertificateExpiredError(certificateNotice(true));
    });
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    const plain = stripAnsi(output);

    expect(checkArcaHealth).not.toHaveBeenCalled();
    expect(plain).toMatch(/━━ certificado vencido ━+ ARCA SIN VERIFICAR ━ PRODUCCIÓN ━━/);
    expect(plain).toContain('El certificado de producción venció el 20/11/2026.');
    expect(plain).toContain(`Renovalo: ${PRODUCTION_RENEWAL_GUIDE_URL}`);
  });

  it('la barra muestra si ARCA anda con demoras', async () => {
    vi.mocked(checkArcaHealth).mockResolvedValueOnce('con-demoras');
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).toContain('ARCA CON DEMORAS');
  });

  it('sin version nueva no ofrece actualizar', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(at(chooseOneMock.mock.calls, 0)[1]).not.toContainEqual(expect.objectContaining({ value: 'actualizar' }));
  });

  it('cada opcion del menu tiene su descripcion, salvo "Salir" (TUI-14)', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    const choices = (
      at(chooseOneMock.mock.calls, 0)[1] as ReadonlyArray<{ description?: string; value?: string }>
    ).filter((choice) => choice.value !== undefined && choice.value !== 'salir');

    expect(choices.map((choice) => choice.value)).toContain('factura');

    for (const choice of choices) {
      expect(choice.description, choice.value).toBeTruthy();
    }
  });

  it('con version nueva, actualizar es la primera opcion y "Cerrar para actualizar" sale', async () => {
    vi.mocked(checkForUpdate).mockResolvedValueOnce({ currentVersion: '1.8.0', latestVersion: '1.9.0' });
    vi.mocked(runUpdateFlow).mockResolvedValueOnce(true);
    chooseOneMock.mockResolvedValueOnce('actualizar');

    await runInteractiveMode();

    expect(at(chooseOneMock.mock.calls, 0)[1][0]).toMatchObject({
      short: 'Actualizar a la versión 1.9.0',
      value: 'actualizar',
    });
    expect(runUpdateFlow).toHaveBeenCalledWith({ currentVersion: '1.8.0', latestVersion: '1.9.0' });
    expect(chooseOneMock).toHaveBeenCalledTimes(1);
    expect(output).not.toContain('¡Hasta la próxima!');
  });

  it('"Volver" en actualizar vuelve al menu', async () => {
    vi.mocked(checkForUpdate).mockResolvedValueOnce({ currentVersion: '1.8.0', latestVersion: '1.9.0' });
    vi.mocked(runUpdateFlow).mockResolvedValueOnce(false);
    chooseOneMock.mockResolvedValueOnce('actualizar').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(chooseOneMock).toHaveBeenCalledTimes(2);
  });

  it('corre el flujo elegido y vuelve al menu', async () => {
    chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('consultas').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(runInvoiceFlow).toHaveBeenCalledTimes(1);
    expect(runQueriesMenu).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+C dentro de un flujo cancela y vuelve al menu', async () => {
    vi.mocked(runInvoiceFlow).mockRejectedValueOnce(cancellation());
    chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).toContain('Cancelado. No se emitió nada.');
  });

  // Cancelar es el aviso gris de "no se hizo nada" (design system, "Un tipo, un componente"), no una línea suelta.
  it('Ctrl+C dentro de un flujo: el aviso gris en su panel', async () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    vi.mocked(runInvoiceFlow).mockRejectedValueOnce(cancellation());
    chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).toContain(noticePanel('Cancelado. No se emitió nada.', 'muted'));
  });

  // ARQ-11 PR 5, decision 2 del 26/11: en los flujos que emiten sigue el aviso de siempre.
  it.each([
    ['recibo', runInvoiceFlow],
    ['repetir', runRepeatFlow],
    ['nota-credito', runNoteFlow],
    ['nota-debito', runNoteFlow],
  ] as const)('Ctrl+C dentro de %s: "Cancelado. No se emitió nada."', async (option, flow) => {
    vi.mocked(flow).mockRejectedValueOnce(cancellation());
    chooseOneMock.mockResolvedValueOnce(option).mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(stripAnsi(output)).toContain('Cancelado. No se emitió nada.');
    expect(chooseOneMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['consultas', runQueriesMenu],
    ['config', runConfigMenu],
  ] as const)('Ctrl+C dentro de %s, que no emite: "Cancelado.", sin hablar de emitir', async (option, flow) => {
    vi.mocked(flow).mockRejectedValueOnce(cancellation());
    chooseOneMock.mockResolvedValueOnce(option).mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(stripAnsi(output)).toContain('Cancelado.');
    expect(stripAnsi(output)).not.toContain('No se emitió nada');
    expect(chooseOneMock).toHaveBeenCalledTimes(2);
  });

  it('un error en un flujo se muestra y el menu sigue', async () => {
    vi.mocked(runInvoiceFlow).mockRejectedValueOnce(new Error('ARCA no responde'));
    chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(output).toContain('ARCA no responde');
    expect(chooseOneMock).toHaveBeenCalledTimes(2);
  });

  it('Ctrl+C en el menu sale', async () => {
    chooseOneMock.mockRejectedValueOnce(cancellation());

    await runInteractiveMode();

    expect(output).toContain('¡Hasta la próxima!');
  });

  it('ofrece la configuracion guiada si falta algo obligatorio', async () => {
    vi.mocked(listMissingSetupKeys).mockReturnValueOnce(['cuit']);
    vi.mocked(confirm).mockResolvedValueOnce(true);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(runGuidedSetup).toHaveBeenCalledTimes(1);
  });

  it('con --produccion revisa y guía la configuración de producción', async () => {
    vi.mocked(listMissingSetupKeys).mockReturnValueOnce(['cert.produccion']);
    vi.mocked(confirm).mockResolvedValueOnce(true);
    chooseOneMock.mockResolvedValueOnce('config').mockResolvedValueOnce('salir');

    await runInteractiveMode({ produccion: true });

    expect(listMissingSetupKeys).toHaveBeenCalledWith(expect.anything(), 'produccion');
    expect(runGuidedSetup).toHaveBeenCalledWith({ produccion: true });
    expect(runConfigMenu).toHaveBeenCalledWith({ produccion: true });
  });

  it('no ofrece la guia si la configuracion esta completa', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(confirm).not.toHaveBeenCalled();
  });

  it('abre configuracion y repetir factura desde el menu', async () => {
    chooseOneMock.mockResolvedValueOnce('config').mockResolvedValueOnce('repetir').mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(runConfigMenu).toHaveBeenCalledTimes(1);
    expect(runRepeatFlow).toHaveBeenCalledTimes(1);
    // Al volver de Configuracion la barra se rearma: pudo cambiar el entorno o el punto de venta.
    expect(stripAnsi(output).match(/ARCA FUNCIONANDO/g)).toHaveLength(2);
  });
});

describe('runInteractiveMode: cada opcion, configuracion a medias y errores', () => {
  let output = '';

  beforeEach(() => {
    output = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  // "Estado de ARCA" está en Consultas (11/12): el menú principal ya no lo corre.
  it('recibo y notas corren su flujo con la sesion, y el menu sigue', async () => {
    chooseOneMock
      .mockResolvedValueOnce('recibo')
      .mockResolvedValueOnce('nota-credito')
      .mockResolvedValueOnce('nota-debito')
      .mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(runInvoiceFlow).toHaveBeenCalledWith(expect.objectContaining({ runtime }), true);
    expect(runNoteFlow).toHaveBeenNthCalledWith(1, expect.anything(), 'credito');
    expect(runNoteFlow).toHaveBeenNthCalledWith(2, expect.anything(), 'debito');
    expect(runStatusFlow).not.toHaveBeenCalled();
    expect(chooseOneMock).toHaveBeenCalledTimes(4);
  });

  it('si la configuracion no sirve para armar la sesion, la barra lo dice y elegir una opcion avisa sin correrla', async () => {
    vi.mocked(createInteractiveSession).mockImplementation(() => {
      throw new Error('Falta el CUIT en la configuración.');
    });
    chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('salir');

    try {
      await runInteractiveMode();
    } finally {
      vi.mocked(createInteractiveSession).mockImplementation(() => ({ runtime }) as never);
    }

    const plain = stripAnsi(output).replace(/[│┃╏\s]+/g, ' ');

    expect(plain).toMatch(/falta completar la configuración ━+ ARCA SIN VERIFICAR/);
    expect(checkArcaHealth).not.toHaveBeenCalled();
    expect(plain).toContain('Falta el CUIT en la configuración.');
    expect(plain).toContain('Revisala desde "Configuración" en el menú.');
    expect(runInvoiceFlow).not.toHaveBeenCalled();
    expect(chooseOneMock).toHaveBeenCalledTimes(2);
  });

  it('sin punto de venta la barra dice "sin configurar"; una razon social larga se corta', async () => {
    vi.mocked(createInteractiveSession).mockReturnValueOnce({
      runtime: {
        ...runtime,
        config: { emisor: { razonSocial: 'COOPERATIVA DE TRABAJO DE SERVICIOS INFORMATICOS LTDA' } },
        pointOfSale: undefined,
      },
    } as never);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(stripAnsi(output)).toContain('━━ COOPERATIVA DE TRABAJO DE SERVI… · PV sin configurar ━');
  });

  it('con el certificado vencido y la config ilegible, muestra solo el vencido', async () => {
    vi.mocked(createInteractiveSession).mockImplementationOnce(() => {
      throw new CertificateExpiredError(certificateNotice(true));
    });
    configThrows.value = true;
    chooseOneMock.mockResolvedValueOnce('salir');

    try {
      await runInteractiveMode();
    } finally {
      configThrows.value = false;
    }

    expect(stripAnsi(output)).toContain('El certificado de producción venció el 20/11/2026.');
  });

  it('"Después" en la guia deja el menu sin configurar nada', async () => {
    vi.mocked(listMissingSetupKeys).mockReturnValueOnce(['cuit']);
    vi.mocked(confirm).mockResolvedValueOnce(false);
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(runGuidedSetup).not.toHaveBeenCalled();
    // El menu ya no va pegado a la barra: entre los dos quedo la pregunta.
    expect(chooseOneMock.mock.calls[0]?.[3]).toMatchObject({ compactTop: false });
  });

  it('Ctrl+C en la guia la corta y sigue al menu', async () => {
    vi.mocked(listMissingSetupKeys).mockReturnValueOnce(['cuit']);
    vi.mocked(confirm).mockResolvedValueOnce(true);
    vi.mocked(runGuidedSetup).mockRejectedValueOnce(cancellation());
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    expect(chooseOneMock).toHaveBeenCalledTimes(1);
    expect(output).toContain('¡Hasta la próxima!');
  });

  it('un error que no es Ctrl+C en la guia no se tapa', async () => {
    vi.mocked(listMissingSetupKeys).mockReturnValueOnce(['cuit']);
    vi.mocked(confirm).mockResolvedValueOnce(true);
    vi.mocked(runGuidedSetup).mockRejectedValueOnce(new Error('disco lleno'));

    await expect(runInteractiveMode()).rejects.toThrow('disco lleno');
    expect(chooseOneMock).not.toHaveBeenCalled();
  });

  it('un error que no es Ctrl+C en el menu no se tapa', async () => {
    chooseOneMock.mockRejectedValueOnce(new Error('terminal cerrada'));

    await expect(runInteractiveMode()).rejects.toThrow('terminal cerrada');
  });
  // Lo de "Cargar más" que sigue guardándose (page-saves.ts): el aviso en el menú y la espera al cerrar.
  describe('guardados de "Cargar más" pendientes', () => {
    it('antes de cada menú avisa lo que terminó de guardarse con su lista ya cerrada', async () => {
      chooseOneMock.mockResolvedValueOnce('factura').mockResolvedValueOnce('salir');

      await runInteractiveMode();

      const shown = vi.mocked(showUndeliveredPageSaves).mock.invocationCallOrder;
      const menus = chooseOneMock.mock.invocationCallOrder;

      expect(shown).toHaveLength(2);
      expect(at(shown, 0)).toBeLessThan(at(menus, 0));
      expect(at(shown, 1)).toBeGreaterThan(at(menus, 0));
      expect(at(shown, 1)).toBeLessThan(at(menus, 1));
    });

    it('al salir espera lo que sigue guardándose y lo avisa antes de la despedida', async () => {
      vi.mocked(finishPageSaves).mockImplementationOnce(async () => {
        process.stdout.write('AVISO DEL GUARDADO\n');
      });
      chooseOneMock.mockResolvedValueOnce('salir');

      await runInteractiveMode();

      expect(finishPageSaves).toHaveBeenCalledOnce();
      expect(output.indexOf('AVISO DEL GUARDADO')).toBeGreaterThan(-1);
      expect(output.indexOf('AVISO DEL GUARDADO')).toBeLessThan(output.indexOf('¡Hasta la próxima!'));
    });

    it('con la segunda señal no espera ni escribe nada más', async () => {
      vi.mocked(runRepeatFlow).mockRejectedValueOnce(new ResentSignalError('SIGINT'));
      chooseOneMock.mockResolvedValueOnce('repetir');

      await expect(runInteractiveMode()).rejects.toBeInstanceOf(ResentSignalError);
      expect(finishPageSaves).not.toHaveBeenCalled();
    });

    it('con un error inesperado, el error sale primero: no espera el guardado antes de rechazar', async () => {
      // Un guardado que no termina: si se esperara, esto no rechazaría nunca.
      vi.mocked(finishPageSaves).mockImplementationOnce(() => new Promise(() => undefined));
      chooseOneMock.mockRejectedValueOnce(new Error('inesperado'));

      await expect(runInteractiveMode()).rejects.toThrow('inesperado');
      expect(finishPageSaves).toHaveBeenCalledOnce();
    });
  });
});
