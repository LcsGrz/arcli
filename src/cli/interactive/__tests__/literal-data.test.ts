import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import type { Taxpayer } from '../../../modules/padron/padron';
import { codeSpans, colorize, noticePanel, stripAnsi, UI_THEME } from '../../../ui';
import { describeTaxpayer } from '../client-add.flow';
import { fieldChoicesBySection } from '../config.flow';
import { describeInvoice } from '../export-note.flow';

/**
 * Lo que viene de la persona o de ARCA conserva sus backticks en el asistente: no se pinta como comando ni se empareja
 * con un comando del mismo texto.
 */

const CODE = UI_THEME.colors.code;
let stdoutTTY: boolean | undefined;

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

describe('datos con backticks en el asistente', () => {
  it('el padrón: nombre y domicilio tal cual', () => {
    const taxpayer = { address: 'Barrio `El Sol` 12', ivaCondition: null, name: 'ACME `SA`' } as unknown as Taxpayer;
    const panel = noticePanel(describeTaxpayer(taxpayer), 'info');

    expect(stripAnsi(panel)).toContain('ACME `SA`');
    expect(stripAnsi(panel)).toContain('Barrio `El Sol` 12');
    expect(panel).not.toContain(CODE);
  });

  it('la factura E asociada: el cliente tal cual', () => {
    const invoice = {
      arcaType: 19,
      clientName: 'Studio `Uno`',
      currencyCode: 'DOL',
      date: '20261030',
      number: 1,
      pointOfSale: 4,
      total: 1500,
    } as unknown as ExportIssuedVoucher;
    const panel = noticePanel(describeInvoice(invoice), 'info');

    expect(stripAnsi(panel)).toContain('Studio `Uno`');
    expect(panel).not.toContain(CODE);
  });

  it('la descripción de un dato de la config, tal cual', () => {
    const config = arcliConfigSchema.parse({ emisor: { domicilio: 'Av. `Siempre` Viva 742' } });
    const choice = fieldChoicesBySection(config, { pdfFolder: '/tmp/pdf', ticketPath: '/tmp/tickets' }).find(
      (item) => 'value' in item && item.value.key === 'emisor.domicilio',
    );
    const description = choice && 'description' in choice ? (choice.description ?? '') : '';
    const rendered = codeSpans(colorize(description, 'info'));

    expect(stripAnsi(rendered)).toContain('Av. `Siempre` Viva 742');
    expect(rendered).not.toContain(CODE);
  });
});
