import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dataPanel, noticePanel } from '../../../ui/components';
import { stripAnsi } from '../../../ui/primitives';
import { UI_THEME } from '../../../ui/theme';
import { savedConditionDoesNotFit } from '../../billing/billing.saved-client';
import { formatArcaMessages } from '../../catalog/labels';
import type { VoucherCheckReport } from '../../voucher-check/voucher-check';
import { formatVoucherCheckAsText } from '../../voucher-check/voucher-check.presenter';
import { clientCommandRef } from '../client-rules';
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
  // 256 colores, como la terminal que simula TERM: en 16, `code` va con otro color.
  vi.stubEnv('FORCE_COLOR', '2');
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

  it('los eventos de ARCA, tal cual aunque parezcan de ARCLI (el panel de datos no se pinta)', () => {
    const panel = dataPanel('Eventos', formatArcaMessages([{ Code: 10016, Msg: 'Usá `--x` o `arcli algo`' }]));

    expect(stripAnsi(panel)).toContain('10016: Usá `--x` o `arcli algo`');
    expect(panel).not.toContain(CODE);
  });

  it('la constatación: la ficha tal cual aunque un dato parezca de ARCLI', () => {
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
        authorizationCode: '`arcli algo`',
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

    const sheet = text.split('\n\n')[0] ?? '';

    expect(stripAnsi(sheet)).toContain('`arcli algo`');
    expect(sheet).not.toContain(CODE);
    expect(stripAnsi(text)).toContain('El `CAE` informado no existe.');
  });

  it('un alias con backtick no va en un comando sugerido: va el documento, o el id', () => {
    const client = { ...stored('ACME'), alias: 'ac`me', condicionIva: 5 };

    expect(clientCommandRef(client)).toBe('30711111111');
    expect(clientCommandRef({ ...client, numeroDocumento: undefined })).toBe('c1');
    expect(clientCommandRef({ ...client, alias: 'acme' })).toBe('acme');
    expect(savedConditionDoesNotFit(client, 'fa').suggestion).toContain('`arcli fb --cliente 30711111111`');
  });
});
