import { BOLD, type Ctx, FONT, line, PX, type Segment, writeSegments } from './context.js';
import { formatDate, formatDocument, voucherTitle } from './format.js';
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
      [FONT, `${formatDate(data.fechaServicioDesde)} al ${formatDate(data.fechaServicioHasta)}`],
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

/** "Comprobantes asociados: FACTURA 00003-00000118 (08/11/2026), …", para las notas. */
export function drawAssociated(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const vouchers = data.cbtesAsociados ?? [];

  if (vouchers.length === 0) {
    return y;
  }

  const { page, theme } = ctx;
  const list = vouchers
    .map((voucher) => {
      const number = `${String(voucher.puntoVenta).padStart(5, '0')}-${String(voucher.numero).padStart(8, '0')}`;
      const date = voucher.fecha ? ` (${formatDate(voucher.fecha)})` : '';

      return `${voucherTitle(voucher.tipo)} ${number}${date}`;
    })
    .join(', ');
  const height = writeSegments(
    ctx,
    [
      [BOLD, `${theme.texts.associated} `],
      [FONT, list],
    ],
    page.left + 8 * PX,
    y,
    { size: theme.sizes.small, width: page.inner - 16 * PX },
  );

  return y + height + 4 * PX;
}
