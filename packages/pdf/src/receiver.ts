import { BOLD, box, type Ctx, FONT, line, measureSegments, PX, type Segment, writeSegments } from './context.js';
import { associatedTitle, formatDate, formatDocument, formatPeriod, isFce } from './format.js';
import type { InvoicePdfData } from './types.js';

const GAP = '    ';

function receiverRows(ctx: Ctx, data: InvoicePdfData): Segment[][] {
  const { texts } = ctx.theme;
  const { receptor } = data;
  const document: Segment[] = [
    [BOLD, `${receptor.documentoTipo}: `],
    [FONT, `${formatDocument(receptor.documentoNro)}${GAP}`],
    [BOLD, `${texts.ivaCondition} `],
    [FONT, receptor.condicionIva],
  ];

  if (data.condicionVenta) {
    const due = data.fechaVtoPago ? ` (Vencimiento: ${formatDate(data.fechaVtoPago)})` : '';

    document.push([FONT, GAP], [BOLD, `${texts.saleCondition} `], [FONT, `${data.condicionVenta}${due}`]);
  } else if (data.fechaVtoPago) {
    document.push([FONT, GAP], [BOLD, `${texts.paymentDue} `], [FONT, formatDate(data.fechaVtoPago)]);
  }

  const rows: Segment[][] = [
    [
      [BOLD, `${texts.receiverName} `],
      [FONT, receptor.razonSocial],
    ],
    [
      [BOLD, `${texts.address} `],
      [FONT, receptor.domicilio || '- -'],
    ],
    document,
  ];

  if (data.concepto >= 2 && data.fechaServicioDesde && data.fechaServicioHasta) {
    rows.push([
      [BOLD, `${texts.servicePeriod} `],
      [FONT, formatPeriod(data.fechaServicioDesde, data.fechaServicioHasta)],
    ]);
  }

  return rows;
}

/** Los datos del receptor, con una línea debajo. */
export function drawReceiver(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  let cursor = y + 6 * PX;

  for (const segments of receiverRows(ctx, data)) {
    cursor += writeSegments(ctx, segments, x, cursor, { size: theme.sizes.receiver, width }) + 3 * PX;
  }

  cursor += PX;
  line(ctx, x, cursor, x + width, cursor);

  return cursor + 8 * PX;
}

/** El cliente del exterior de la E: nombre, domicilio, CUIT del país, ID impositivo, divisa y destino. */
export function drawExportReceiver(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const { export: texts } = theme.texts;
  const { receptor } = data;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  const optional = (label: string, value: string | undefined): Segment[][] =>
    value
      ? [
          [
            [BOLD, `${label} `],
            [FONT, value],
          ],
        ]
      : [];
  const rows: Segment[][] = [
    [
      [BOLD, `${texts.receiver} `],
      [FONT, `${receptor.razonSocial}${GAP}`],
      [BOLD, `${theme.texts.address} `],
      [FONT, receptor.domicilio || '- -'],
    ],
    ...optional(texts.countryCuit, receptor.cuitPais),
    ...optional(texts.taxId, receptor.idImpositivo),
    ...optional(texts.currency, data.divisa),
    ...optional(texts.destination, data.destinoComprobante),
  ];
  let cursor = y + 6 * PX;

  for (const segments of rows) {
    cursor += writeSegments(ctx, segments, x, cursor, { size: theme.sizes.receiver, width }) + 3 * PX;
  }

  cursor += PX;
  line(ctx, x, cursor, x + width, cursor);
  cursor += 8 * PX;

  return data.formaPago || data.fechaPago || data.incoterms ? drawExportPayment(ctx, data, cursor) : cursor;
}

/** Forma de pago, fecha de pago e incoterms de la E, en una fila de tres celdas. */
function drawExportPayment(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const { export: texts } = theme.texts;
  const size = theme.sizes.small;
  const cells: Segment[][] = [
    [
      [BOLD, `${texts.paymentMethod} `],
      [FONT, data.formaPago ?? ''],
    ],
    [
      [BOLD, `${texts.paymentDate} `],
      [FONT, data.fechaPago ? formatDate(data.fechaPago) : ''],
    ],
    [
      [BOLD, `${texts.incoterms} `],
      [FONT, data.incoterms ?? ''],
    ],
  ];
  const cellWidth = page.inner / cells.length;
  const inner = cellWidth - 16 * PX;
  const height = Math.max(...cells.map((segments) => measureSegments(ctx, segments, size, inner))) + 10 * PX;

  box(ctx, page.left, y, page.inner, height);
  cells.forEach((segments, index) => {
    const cellX = page.left + index * cellWidth;

    writeSegments(ctx, segments, cellX + 8 * PX, y + 5 * PX, { size, width: inner });

    if (index > 0) {
      line(ctx, cellX, y, cellX, y + height);
    }
  });

  return y + height + 6 * PX;
}

/** Los datos de la Factura de Crédito Electrónica MiPyME: CBU, alias y transferencia, o la anulación en las notas. */
export function drawFce(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { fce } = data;

  if (!fce || !isFce(data.cbteTipo)) {
    return y;
  }

  const { page, theme } = ctx;
  const { fce: texts } = theme.texts;
  const size = theme.sizes.small;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  const account: Segment[] = [];

  if (fce.cbu) {
    account.push([BOLD, `${texts.cbu} `], [FONT, fce.cbu]);
  }

  if (fce.cbuAlias) {
    account.push([FONT, account.length > 0 ? GAP : ''], [BOLD, `${texts.alias} `], [FONT, fce.cbuAlias]);
  }

  const rows: Segment[][] = [
    [[BOLD, texts.title]],
    ...(account.length > 0 ? [account] : []),
    ...(fce.transferencia
      ? [
          [
            [BOLD, `${texts.transfer} `],
            [FONT, fce.transferencia],
          ] as Segment[],
        ]
      : []),
    ...(fce.anulacion === undefined
      ? []
      : [
          [
            [BOLD, `${texts.cancellation} `],
            [FONT, fce.anulacion ? 'Sí' : 'No'],
          ] as Segment[],
        ]),
  ];
  let cursor = y + 2 * PX;

  for (const segments of rows) {
    cursor += writeSegments(ctx, segments, x, cursor, { size, width }) + 2 * PX;
  }

  cursor += PX;
  line(ctx, x, cursor, x + width, cursor);

  return cursor + 6 * PX;
}

/** A dónde transferir el pago, en su recuadro: arriba del detalle, lejos del QR y del CAE. */
export function drawPaymentAccount(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { cuentaPago: account } = data;

  if (!account) {
    return y;
  }

  const { page, theme } = ctx;
  const { paymentAccount: texts } = theme.texts;
  const size = theme.sizes.receiver;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  const top = y + 2 * PX;
  const fields = [
    [texts.alias, account.alias],
    [texts.cbu, account.cbu],
    [texts.account, account.nombre],
  ] as const;
  const row = fields
    .filter(([, value]) => value)
    .flatMap(([label, value], index): Segment[] => [
      [BOLD, `${index > 0 ? GAP : ''}${label} `],
      [FONT, value ?? ''],
    ]);
  let cursor = top + 5 * PX;

  cursor += writeSegments(ctx, [[BOLD, texts.title]], x, cursor, { size, width }) + 2 * PX;
  cursor += writeSegments(ctx, row, x, cursor, { size, width }) + 5 * PX;
  box(ctx, page.left, top, page.inner, cursor - top);

  return cursor + 8 * PX;
}

/**
 * Lo que ajusta una nota: "Comprobantes asociados: FACTURA 00003-00000118 (08/11/2026), …" o "Período asociado:
 * 01/10/2026 al 31/10/2026".
 */
export function drawAssociated(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const { cbtesAsociados = [], periodoAsociado: period } = data;
  const vouchers = cbtesAsociados
    .map((voucher) => {
      const number = `${String(voucher.puntoVenta).padStart(5, '0')}-${String(voucher.numero).padStart(8, '0')}`;
      const date = voucher.fecha ? ` (${formatDate(voucher.fecha)})` : '';

      return `${associatedTitle(voucher.tipo)} ${number}${date}`;
    })
    .join(', ');
  const rows = [
    [theme.texts.associated, vouchers],
    [theme.texts.associatedPeriod, period ? formatPeriod(period.desde, period.hasta) : ''],
  ] as const;
  let cursor = y;

  for (const [label, value] of rows) {
    if (value) {
      const segments: Segment[] = [
        [BOLD, `${label} `],
        [FONT, value],
      ];
      const style = { size: theme.sizes.small, width: page.inner - 16 * PX };

      cursor += writeSegments(ctx, segments, page.left + 8 * PX, cursor, style) + 4 * PX;
    }
  }

  return cursor;
}
