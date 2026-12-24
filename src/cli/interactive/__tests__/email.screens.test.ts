import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emailFailure } from '../../../modules/email/email.errors';
import { BACK } from '../../../modules/interactive/wizard';
import { issuerExtras } from '../../../modules/vouchers/voucher-record-issuer';
import type { StoredVoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { smtpSender } from '../../../services/email/smtp-sender';
import { at } from '../../../testing/indices';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runEmailMenu } from '../email.flow';
import { runHistoryFlow } from '../history.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedEmittedInvoice,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, KEEP, type ScriptedAnswer } from './script';

/* El email fuera de la emisión: desde Mis comprobantes y en Configuración → Email. */

let script = createScript([]);

vi.mock('../prompts', async () => {
  const { BACK: back } = await vi.importActual<typeof import('../../../modules/interactive/wizard')>(
    '../../../modules/interactive/wizard',
  );
  const choose = (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args);

  return {
    askSecretStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    askText: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseOne: async (...args: Parameters<typeof script.chooseStep>) => {
      const answer = await choose(...args);

      return answer === back
        ? (args as unknown as [unknown, unknown, unknown, { escapeValue: unknown }])[3].escapeValue
        : answer;
    },
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: choose,
    confirm: async (message: string, yes: string, no = 'Cancelar') => {
      const answer = await script.chooseStep(message, [
        { name: yes, value: true },
        { name: no, value: false },
      ]);

      return answer !== back && answer;
    },
    eraseLastAnswer: () => undefined,
    fitPageSize: () => 12,
    isPromptCancellation: () => false,
  };
});
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));
vi.mock('../../spinner', () => ({
  startSpinner: () => null,
  withSpinner: async (_text: unknown, run: (s: null) => unknown) => run(null),
}));
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

const send = vi.mocked(smtpSender.send);
const terminal = useTerminalCapture();
const SENDER = 'facturas@ficticia.test';
const TO = 'cliente@ficticia.test';
const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const INVOICES = [1, 2].map((number) => issuedInvoice(number));
const COMPLETE = INVOICES.map((invoice) => ({
  ...storedEmittedInvoice(invoice),
  condicionVenta: 'contado',
  descripcion: 'Servicios',
  extras: issuerExtras(ISSUER),
  receptorDomicilio: 'Calle Falsa 123',
  receptorNombre: 'Cliente de Prueba SA',
}));

const flat = () => terminal.text().replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ');

function writeConfig(email: boolean): void {
  const directory = String(process.env.ARCLI_CONFIG_DIR);
  const claveArchivo = join(directory, 'email.clave');

  writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
  writeFileSync(
    join(directory, 'config.json'),
    JSON.stringify(email ? { email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: SENDER } } : {}),
  );
}

beforeEach(() => {
  send.mockReset().mockResolvedValue({ rejected: [] });
  mockPdfRender(async () => new Uint8Array([1]));
});

async function view(
  steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
  { saved = COMPLETE as readonly StoredVoucherRecord[] } = {},
) {
  const session = createLocalFirstSession('produccion', arcaHistory(INVOICES), {
    config: { emisor: ISSUER, pdfCarpeta: join(String(process.env.ARCLI_CONFIG_DIR), 'pdf') },
  });
  const store = memoryVoucherRecordStore(saved);

  localData.store = () => store;
  script = createScript([
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000002'],
    ...steps,
    [/Qué factura C querés ver/, BACK],
  ]);

  await runHistoryFlow(session);
}

const ACTION = [/¿Qué hacemos con este comprobante/, 'Mandar por email'] as const;

describe('Mis comprobantes: mandar por email', () => {
  it('genera el PDF, pide la dirección, lo manda una vez y vuelve a la lista', async () => {
    writeConfig(true);
    await view([ACTION, [/^Email/, TO]]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(at(send.mock.calls, 0)[1]).toMatchObject({ to: [TO] });
    expect(flat()).toContain(`Enviado a ${TO}`);
    expect(flat()).not.toContain('testing');
  });

  it('con datos que faltan, muestra los avisos y pregunta antes: con "No" no manda', async () => {
    writeConfig(true);
    await view([ACTION, [/^Descripción del comprobante/, ''], [/¿Mandamos el email igual\?/, 'No, no mandarlo']], {
      saved: COMPLETE.map((record) => ({ ...record, descripcion: undefined })),
    });

    expect(send).not.toHaveBeenCalled();
    expect(flat()).toContain('No se mandó el email. El PDF quedó guardado.');
  });

  it('Esc en la dirección: no manda', async () => {
    writeConfig(true);
    await view([ACTION, [/^Email/, BACK]]);

    expect(send).not.toHaveBeenCalled();
    expect(flat()).toContain('No se mandó el email. El PDF quedó guardado.');
  });

  it('una falla dice que puede haber salido y vuelve a la lista', async () => {
    writeConfig(true);
    send.mockRejectedValue(
      emailFailure('dudoso', { password: 'x', port: 587, sender: SENDER, server: 'smtp.ficticia.test', user: SENDER }),
    );
    await view([ACTION, [/^Email/, TO]]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(flat()).toMatch(/el email puede haber salido/i);
  });

  it('sin email configurado ofrece configurarlo ahí; con "Ahora no", no hace nada', async () => {
    writeConfig(false);
    await view([ACTION, [/todavía no está configurado.*¿Lo configuramos ahora\?/, 'Ahora no']]);

    expect(send).not.toHaveBeenCalled();
    expect(flat()).not.toContain('PDF guardado en');
  });

  it('configurándolo ahí, sigue y lo manda', async () => {
    writeConfig(false);
    await view([
      ACTION,
      [/¿Lo configuramos ahora\?/, 'Sí, configurarlo'],
      [/Desde qué email/, 'Gmail'],
      [/Tu email/, 'ana@gmail.com'],
      [/Ya creaste/, 'Sí, la tengo'],
      [/Contraseña de aplicación/, 'abcd efgh ijkl mnop'],
      [/email de prueba/, 'Ahora no'],
      [/^Email/, TO],
    ]);

    expect(send).toHaveBeenCalledTimes(1);
  });
});

async function menu(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>) {
  script = createScript(steps);
  await runEmailMenu();
}

describe('Configuración → Email', () => {
  it('muestra el estado y, sin configurar, no ofrece la prueba ni nombra el comando', async () => {
    writeConfig(false);
    await menu([[/¿Qué querés hacer\?/, BACK]]);

    expect(flat()).toContain('Sin configurar');
    expect(flat()).not.toContain('arcli email configurar');
  });

  it('manda el de prueba, con la casilla propia escrita', async () => {
    writeConfig(true);
    await menu([
      [/¿Qué querés hacer\?/, 'Mandar un email de prueba'],
      [/dirección mandamos la prueba/, KEEP],
      [/¿Qué querés hacer\?/, BACK],
    ]);

    expect(at(send.mock.calls, 0)[1]).toMatchObject({ to: [SENDER] });
    expect(flat()).toContain(`salió para ${SENDER}`);
  });
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});
