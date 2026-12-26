import { formatCuit } from '../lib/identity/format-cuit';
import { formatCurrencyLabel, formatMoneyLabel } from '../modules/catalog/labels';
import { formatEnvironmentLabel } from '../modules/config/config.schemas';
import { buildClosingCommand } from '../modules/month-closing/month-closing';
import { closingGaps, closingNotices } from '../modules/month-closing/month-closing.presenter';
import type {
  ClosingFileState,
  ClosingList,
  ClosingVatBook,
  MonthClosing,
} from '../modules/month-closing/month-closing.types';
import { formatVatBookMonth } from '../modules/vat-book/vat-book.period';
import { fromCents } from '../modules/vouchers/voucher-record.values';
import { attentionNoticesPanel, type KeyValueRow, renderKeyValueSections, sheetPanel, uiSymbol } from '../ui';

import { displayPath, plural } from './output-texts';

/*
 * Lo que ve quien corre `arcli cierre`: arriba de todo, lo que falta con su comando; después, una ficha con lo que quedó
 * en la carpeta, y los avisos.
 */

/** Cuántos faltantes se listan; el resto se cuenta. */
const MAX_LISTED_GAPS = 10;

const FILE_STATES: Readonly<Record<ClosingList['estado'], string>> = {
  distinto: 'Hay uno anterior, que no se tocó',
  escrito: 'Listo',
  'sin-comprobantes': 'Sin comprobantes',
  'ya-estaba': 'Ya estaba',
};

const VAT_BOOK_STATES: Readonly<Record<Exclude<ClosingVatBook['estado'], ClosingFileState>, string>> = {
  incompleto: 'No se armó',
  'no-corresponde': 'No te corresponde',
  'sin-movimiento': 'Sin comprobantes',
};

function pdfText({ lista, pdf: { fallidos, nuevos, yaEstaban } }: MonthClosing): string {
  if (lista.cantidad === 0) {
    return 'Sin comprobantes';
  }

  const parts = [
    ...(nuevos.length > 0 ? [plural(nuevos.length, 'listo', 'listos')] : []),
    ...(yaEstaban.length > 0 ? [plural(yaEstaban.length, 'ya estaba', 'ya estaban')] : []),
    ...(fallidos.length > 0 ? [plural(fallidos.length, 'falta', 'faltan')] : []),
  ];

  return parts.join(` ${uiSymbol('separator')} `);
}

function vatBookText({ estado }: ClosingVatBook): string {
  return estado === 'escrito' || estado === 'ya-estaba' || estado === 'distinto'
    ? FILE_STATES[estado]
    : VAT_BOOK_STATES[estado];
}

export function formatClosingAsText(closing: MonthClosing): string {
  const { carpeta, cuit, entorno, libroIva, lista, periodo } = closing;
  const separator = ` ${uiSymbol('separator')} `;
  const gaps = closingGaps(closing, process.platform);
  const more = gaps.length - MAX_LISTED_GAPS;
  const month = formatVatBookMonth(periodo.periodo);
  const isEmpty = lista.cantidad === 0;
  const again = buildClosingCommand(closing, { platform: process.platform, reemplazar: true });
  const missing =
    gaps.length === 0
      ? []
      : [
          attentionNoticesPanel(`Falta para cerrar ${month}`, [
            {
              items: [
                ...gaps.slice(0, MAX_LISTED_GAPS).map(({ mensaje }) => mensaje),
                ...(more > 0 ? [`${more} más: están todos en \`--json\``] : []),
              ],
              text: isEmpty ? 'Esto falta:' : 'Lo que se pudo armar está en la carpeta. Esto falta:',
            },
            `Cuando esté resuelto, repetí el cierre: \`${again}\``,
          ]),
        ];
  const header: KeyValueRow[] = [
    ['Mes', `${month}${separator}${formatEnvironmentLabel(entorno)}`],
    ['CUIT', formatCuit(cuit)],
    ['Carpeta', isEmpty ? undefined : displayPath(carpeta)],
  ];
  const contents: KeyValueRow[] = [
    [
      'Lista',
      isEmpty
        ? FILE_STATES[lista.estado]
        : `${plural(lista.cantidad, 'comprobante', 'comprobantes')}${separator}${FILE_STATES[lista.estado]}`,
    ],
    ['PDF', pdfText(closing)],
    ['Libro IVA', vatBookText(libroIva)],
  ];
  const totals = lista.totales.map(({ moneda, totalCentavos }): KeyValueRow => [
    formatCurrencyLabel(moneda) ?? 'Sin la moneda guardada',
    formatMoneyLabel(fromCents(totalCentavos), moneda),
  ]);
  const sheet = sheetPanel(
    'Cierre de mes',
    renderKeyValueSections(
      [
        header,
        { rows: contents, title: 'Qué quedó' },
        ...(totals.length > 0 ? [{ rows: totals, title: 'Total facturado' }] : []),
      ],
      { preset: 'standard' },
    ),
    gaps.length === 0
      ? { footer: isEmpty ? 'No hay nada para cerrar' : 'Está todo', tone: 'success' }
      : { footer: 'Falta algo', tone: 'warning' },
  );

  return [...missing, sheet, attentionNoticesPanel('Avisos', closingNotices(closing))].join('\n\n');
}
