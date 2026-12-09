import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { errorListPanel, noticePanel } from '../../../ui/components';
import { stripAnsi } from '../../../ui/primitives';
import { UI_THEME } from '../../../ui/theme';
import { formatArcaMessages } from '../../billing/billing.labels';
import type { VoucherCheckReport } from '../../voucher-check/voucher-check';
import { formatVoucherCheckAsText } from '../../voucher-check/voucher-check.presenter';
import type { StoredClient } from '../client-store';
import { describeEmittedClientSave } from '../client-warnings.presenter';
import { formatClientListAsText, formatClientRemovalAsText, formatClientRemovedText } from '../clients.presenter';

import { companyClient } from './client-store.fixtures';

/**
 * Los datos de la persona o de ARCA conservan sus backticks: no se pintan como comando y un backtick suelto no se
 * empareja con el de un comando del mismo texto.
 */

const CODE = UI_THEME.colors.code;
let stdoutTTY: boolean | undefined;

function stored(nombre: string): StoredClient {
  return {
    ...companyClient({ alias: undefined, nombre }),
    createdAt: '2026-12-01',
    id: 'c1',
    updatedAt: '2026-12-01',
  };
}

beforeEach(() => {
  stdoutTTY = process.stdout.isTTY;
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '');
  vi.stubEnv('ARCLI_ASCII', '');
  vi.stubEnv('TERM', 'xterm-256color');
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutTTY });
});

describe('datos con backticks', () => {
  it('lo buscado con un backtick suelto no desparea el comando del aviso', () => {
    const panel = formatClientListAsText([], 'o`b');

    expect(stripAnsi(panel)).toContain('"o`b"');
    expect(panel).toContain(`${CODE}arcli clientes\u001B[39m`);
    expect(stripAnsi(panel)).toContain('Mirá todos con arcli clientes.');
  });

  it('el nombre al eliminar y al terminar, tal cual', () => {
    const client = stored('El `Sol` SA');

    for (const text of [formatClientRemovalAsText(client), formatClientRemovedText(client)]) {
      expect(stripAnsi(text)).toContain('El `Sol` SA');
      expect(text).not.toContain(CODE);
    }
  });

  it('"ya es tu cliente" con un backtick en el nombre: el comando sigue pintado', () => {
    const { warnings } = describeEmittedClientSave({
      result: { client: { ...stored('Uno ` Dos'), alias: undefined }, kind: 'already-saved' },
    });
    const panel = noticePanel(warnings.join('\n'), 'warning');

    expect(stripAnsi(panel)).toContain('Uno ` Dos');
    expect(panel).toContain(`${CODE}arcli clientes editar`);
  });

  it('"ya es tu cliente" con un backtick en el alias: el comando usa el documento', () => {
    const { warnings } = describeEmittedClientSave({
      result: { client: { ...stored('ACME'), alias: 'ac`me' }, kind: 'already-saved' },
    });

    expect(warnings[0]).toContain('Ya es tu cliente ac`me');
    expect(warnings[0]).toContain('`arcli clientes editar 30711111111`');
  });

  it('los mensajes de ARCA (errores del comprobante), tal cual', () => {
    const panel = errorListPanel('Errores', formatArcaMessages([{ Code: 10016, Msg: 'Campo `CbteFch` inválido' }]));

    expect(stripAnsi(panel)).toContain('10016: Campo `CbteFch` inválido');
    expect(panel).not.toContain(CODE);
  });

  it('la constatación: el motivo de ARCA tal cual', () => {
    const report = {
      answer: {
        errors: [],
        events: [],
        observations: [{ code: 100, message: 'El `CAE` informado no existe.' }],
        processedAt: '20261117120000',
        result: 'R',
      },
      environment: 'testing',
      request: {
        authorizationCode: '76463926585341',
        currency: null,
        date: '20261110',
        issuerCuit: '30709965812',
        mode: 'CAE',
        number: 1234,
        pointOfSale: 3,
        receiver: { documentNumber: '20111111112', documentType: 80 },
        shortcut: 'fa',
        total: 12100,
        voucherType: 1,
      },
    } as VoucherCheckReport;
    const text = formatVoucherCheckAsText(report);

    expect(stripAnsi(text)).toContain('El `CAE` informado no existe.');
    expect(text).not.toContain(CODE);
  });
});
