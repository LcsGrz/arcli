import { formatShellCommand } from '../lib/shell/shell-argument';
import { commandPanel, renderKeyValueRows, sheetPanel } from '../ui';

import { displayPath } from './output-texts';

/** La planilla creada, qué hacer con ella y con qué comando se factura. */
export function formatSpreadsheetCreated(path: string): string {
  const file = displayPath(path);

  return [
    sheetPanel(
      'Planilla',
      [
        ...renderKeyValueRows([['Archivo', file]]),
        '',
        '1. Abrila y borrá la fila de ejemplo.',
        '2. Completá una fila por factura y guardala en CSV.',
        '3. Cargala: ves cada factura antes de emitir.',
      ],
      { footer: 'CREADA', tone: 'success' },
    ),
    commandPanel(
      'Para cargarla (con fa o fb en lugar de fc, facturas A o B):',
      formatShellCommand(['arcli', 'fc', '--cargar', file], process.platform),
    ),
  ].join('\n\n');
}
