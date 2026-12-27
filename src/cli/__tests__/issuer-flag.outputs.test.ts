import { afterEach, describe, expect, it, vi } from 'vitest';

import { setRunIssuer } from '../../lib/identity/run-issuer';
import { EXPORT_VOUCHER_KINDS } from '../../modules/catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { copyToClipboard } from '../../services/clipboard/clipboard';
import { commandPanel, listingPanel, noticePanel, renderJson, sheetPanel, stripAnsi, ticketPanel } from '../../ui';
import { copyCommandKey } from '../interactive/copy-command-key';
import { answer } from '../mcp/mcp-answer';

/** Por dónde sale un comando para copiar: la pantalla, el portapapeles, el JSON y las respuestas de `arcli mcp`. */
vi.mock('../../services/clipboard/clipboard', () => ({ copyToClipboard: vi.fn(() => true) }));

const CUIT = '30709965812';
const KINDS = [...Object.values(VOUCHER_KIND_MAP), ...EXPORT_VOUCHER_KINDS].map(({ shortcut }) => shortcut);
const COMMANDS = [...KINDS, 'pendientes reintentar', 'pdf generar', 'email enviar', 'clientes ver'];

const flat = (panel: string) => stripAnsi(panel).replace(/\s+/g, ' ');
const OUTPUTS: ReadonlyArray<readonly [string, (command: string) => string]> = [
  ['la pantalla de "Esto equivale a:"', (command) => stripAnsi(commandPanel('Esto equivale a:', command))],
  ['un aviso', (command) => stripAnsi(noticePanel(`\`${command}\``, 'muted')).replace(/\s+/g, ' ')],
  ['una ficha', (command) => flat(sheetPanel('Ficha', [`Cargalo: \`${command}\``]))],
  ['un listado', (command) => flat(listingPanel('Lista', [`Seguí con \`${command}\``]))],
  [
    'el portapapeles',
    (command) => {
      copyCommandKey(() => command).run();

      return vi.mocked(copyToClipboard).mock.lastCall?.[0] ?? '';
    },
  ],
  ['el JSON', (command) => renderJson({ comando: command })],
  ['una sugerencia en JSON', (command) => renderJson({ sugerencia: `Corré \`${command}\`.` })],
  ['la respuesta a un programa de IA', (command) => answer({ comando: command }).content[0]?.text ?? ''],
];

afterEach(() => setRunIssuer(() => undefined));

describe.each(OUTPUTS)('%s', (_name, show) => {
  it.each(COMMANDS)('arcli %s', (name) => {
    const [command = '', ...rest] = `${name} 7`.split(' ');

    expect(show(`arcli ${name} 7`)).toContain(`arcli ${name} 7`);
    setRunIssuer(() => ({ cuit: CUIT, hasOthers: true }));
    expect(show(`arcli ${name} 7`)).toContain(['arcli', command, '--emisor', CUIT, ...rest].join(' '));
  });
});

it('en el comprobante no: ahí la descripción es la que se manda a ARCA', () => {
  setRunIssuer(() => ({ cuit: CUIT, hasOthers: true }));

  expect(flat(ticketPanel('Factura C', ['Descripción: `arcli fc`']))).toContain('Descripción: `arcli fc`');
});
