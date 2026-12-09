import { isAbsolute, relative } from 'node:path';

import { formatCuit } from '../lib/identity/format-cuit';
import { formatBytes } from '../lib/numbers/format-bytes';
import { formatMoneyLabel } from '../modules/billing/billing.labels';
import { formatEnvironmentLabel } from '../modules/config/config.schemas';
import {
  formatPeriod,
  leftoverNotices,
  noMovementNotice,
  ORIGINAL_CURRENCY_OPTION,
  reviewedNotice,
  TESTING_NOTICE,
  vatBookKindLabel,
  type VatBookOutput,
  vatBookWarnings,
} from '../modules/vat-book/vat-book.presenter';
import {
  attentionNoticesPanel,
  type KeyValueRow,
  noticePanel,
  renderKeyValueSections,
  sheetPanel,
  uiSymbol,
  withLegend,
} from '../ui';

/*
 * Lo que ve quien corre `arcli libro-iva`: el libro escrito en una ficha con los archivos,
 * los comprobantes por tipo y los totales en pesos, y debajo la opción que hay que elegir al importar y lo que se
 * revisó; lo que hay que mirar antes de presentar, en un panel de avisos. Sin movimiento, un aviso solo. En testing,
 * arriba de todo, que son de prueba.
 */

const pesos = (centavos: number) => formatMoneyLabel(centavos / 100);

/** Adentro de la carpeta actual (lo de siempre, sin `--carpeta`), desde ahí: `./libro-iva-…`; si no, la ruta entera. */
function displayFolder(folder: string): string {
  const fromHere = relative(process.cwd(), folder);

  return fromHere && !fromHere.startsWith('..') && !isAbsolute(fromHere) ? `./${fromHere}` : folder;
}

function plural(count: number, singular: string, many: string): string {
  return `${count} ${count === 1 ? singular : many}`;
}

/** El libro escrito, o el aviso de que no hubo movimiento. */
export function formatVatBookAsText(output: VatBookOutput): string {
  const { summary } = output;
  const separator = ` ${uiSymbol('separator')} `;
  const testing = output.entorno === 'testing' ? [noticePanel(TESTING_NOTICE, 'warning', 'warning')] : [];
  const reviewed = reviewedNotice(summary.revisado);
  const warnings = [...vatBookWarnings(summary), ...leftoverNotices(output.restos)];
  const warningsPanel =
    warnings.length === 0
      ? []
      : [
          attentionNoticesPanel(
            'Avisos',
            warnings.map((text) => ({ text })),
          ),
        ];

  if (summary.cantidad === 0) {
    return [...testing, withLegend(noticePanel(noMovementNotice(summary)), [reviewed]), ...warningsPanel].join('\n\n');
  }

  const [cbte, alicuotas] = output.archivos;
  const header: KeyValueRow[] = [
    ['Período', `${formatPeriod(summary.periodo)}${separator}${formatEnvironmentLabel(output.entorno)}`],
    ['CUIT', formatCuit(output.cuit)],
    ['Carpeta', displayFolder(output.carpeta)],
  ];
  const files: KeyValueRow[] = [
    [
      'Comprobantes',
      cbte && `${plural(cbte.registros, 'registro', 'registros')}${separator}${formatBytes(cbte.bytes)}`,
    ],
    [
      'Alícuotas',
      alicuotas && `${plural(alicuotas.registros, 'registro', 'registros')}${separator}${formatBytes(alicuotas.bytes)}`,
    ],
  ];
  const vouchers: KeyValueRow[] = summary.porTipo.map(({ cantidad, desde, hasta, puntoVenta, tipo }) => [
    vatBookKindLabel(tipo),
    [`pv ${puntoVenta}`, desde === hasta ? String(desde) : `${desde} a ${hasta}`, String(cantidad)].join(separator),
  ]);
  const { totales } = summary;
  // Lo que nadie cargó, en cero, no se muestra; el neto, el IVA y el total, siempre.
  const totals: KeyValueRow[] = [
    ['Neto gravado', pesos(totales.neto)],
    ['IVA', pesos(totales.iva)],
    ['Exento', totales.exento === 0 ? undefined : pesos(totales.exento)],
    ['No gravado', totales.noGravado === 0 ? undefined : pesos(totales.noGravado)],
    ['Total', pesos(totales.total)],
  ];
  const sheet = sheetPanel(
    `Libro IVA ${uiSymbol('separator')} ventas`,
    renderKeyValueSections(
      [
        header,
        { rows: files, title: 'Archivos' },
        { rows: vouchers, title: plural(summary.cantidad, 'comprobante', 'comprobantes') },
        { rows: totals, title: 'Totales en pesos' },
      ],
      { labelTone: 'muted', preset: 'standard' },
    ),
    { footer: 'Listo para importar', tone: 'success' },
  );
  const legend = [`En el Portal IVA, al importar, elegí "${ORIGINAL_CURRENCY_OPTION}".`, reviewed];

  return [...testing, withLegend(sheet, legend), ...warningsPanel].join('\n\n');
}
