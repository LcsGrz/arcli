import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { toSingleLine } from '../../lib/text/single-line';
import { describeSummaryGap } from '../billed-summary/billed-summary.presenter';
import { voucherRangeLabel } from '../catalog/voucher-types';
import type { EmailDraft } from '../email/email-draft';
import { listCommand } from '../pending/pending-commands';
import { orNull, serializeTotals } from '../period-vouchers/period-vouchers.export';
import { formatVatBookMonth } from '../vat-book/vat-book.period';
import {
  formatPeriod,
  leftoverNotices,
  noMovementNotice,
  ORIGINAL_CURRENCY_OPTION,
  vatBookWarnings,
} from '../vat-book/vat-book.presenter';

import { buildClosingCommand } from './month-closing';
import type { ClosingVatBook, FailedClosingPdf, MonthClosing } from './month-closing.types';

/*
 * Lo que dice `arcli cierre`, sin pantalla: qué falta (lo mismo en el texto y en el `--json`), los avisos y el email para
 * el contador. Los paneles los arma `src/cli/month-closing-output.ts`.
 */

type ClosingStep = 'libroIva' | 'lista' | 'numeracion' | 'pdf' | 'pendientes';

/** Algo que falta para dar el mes por cerrado, con el comando que lo resuelve. */
export interface ClosingGap {
  readonly comando: string;
  /** Con el comando adentro. */
  readonly mensaje: string;
  readonly paso: ClosingStep;
}

/** Cuántos comprobantes se nombran de los que quedaron sin PDF por lo mismo; el resto se cuenta. */
const MAX_NAMED = 5;

/** Los que fallaron por lo mismo van juntos: sin los datos del emisor, por ejemplo, fallan todos. */
function pdfGaps(failed: readonly FailedClosingPdf[], again: string): ClosingGap[] {
  const messages = [...new Set(failed.map(({ error }) => error.message))];

  return messages.map((message) => {
    const group = failed.filter(({ error }) => error.message === message);
    const names = group
      .slice(0, MAX_NAMED)
      .map(({ numero, puntoVenta, tipo }) => voucherRangeLabel(tipo, puntoVenta, numero));
    const more = group.length - names.length;
    const which = joinWithAnd([...names, ...(more > 0 ? [`${more} más`] : [])]);
    const comando = group.length === 1 ? (group[0]?.comando ?? again) : again;
    const suggestion = group[0]?.error.suggestion;

    return {
      comando,
      mensaje: `${group.length === 1 ? 'Falta 1 PDF' : `Faltan ${group.length} PDF`}: ${which}. ${message}${suggestion ? `\n${suggestion}` : ''}\nPara volver a probar: \`${comando}\``,
      paso: 'pdf',
    };
  });
}

function vatBookGaps(book: ClosingVatBook, closing: MonthClosing, commands: { again: string; replace: string }) {
  const { commandEnvironment, periodo } = closing;

  if (book.estado === 'distinto') {
    return [
      {
        comando: commands.replace,
        mensaje: `En la carpeta ya hay un Libro IVA que dice otra cosa: no se tocó. Para actualizarlo: \`${commands.replace}\``,
        paso: 'libroIva',
      },
    ] as const;
  }

  if (book.estado !== 'incompleto') {
    return [];
  }

  if (book.esperaHasta !== undefined) {
    return [
      {
        comando: commands.again,
        mensaje: `El Libro IVA no se armó: hasta el ${formatArgentineDate(book.esperaHasta)} todavía se puede emitir con fecha de ${formatVatBookMonth(periodo.periodo)}. Después de ese día: \`${commands.again}\``,
        paso: 'libroIva',
      },
    ] as const;
  }

  const comando = `arcli libro-iva --periodo ${formatPeriod(periodo.periodo)}${commandEnvironment === undefined ? '' : ` --${commandEnvironment}`}`;

  return [
    {
      comando,
      mensaje: `El Libro IVA no se armó, porque le faltan datos. Este comando dice cuáles y cómo se completan: \`${comando}\``,
      paso: 'libroIva',
    },
  ] as const;
}

/** Todo lo que falta, en el orden de los pasos. Sin nada, el mes está completo. */
export function closingGaps(closing: MonthClosing, platform: NodeJS.Platform): ClosingGap[] {
  const { entorno, libroIva, lista, numeracion, pdf, pendientes } = closing;
  const again = buildClosingCommand(closing, { platform });
  const replace = buildClosingCommand(closing, { platform, reemplazar: true });
  const checkConfig = 'arcli config revisar';
  const pendingsCommand = listCommand(entorno);

  return [
    ...(numeracion.sinArca === undefined
      ? []
      : [
          {
            comando: checkConfig,
            mensaje: `No se le pudo preguntar a ARCA si falta algún comprobante (${numeracion.sinArca}): se miró solo lo guardado en esta computadora. Revisá la configuración: \`${checkConfig}\``,
            paso: 'numeracion',
          } as const,
        ]),
    ...numeracion.faltantes.map((gap) => ({
      comando: gap.comando,
      mensaje: `No está en ARCLI: ${describeSummaryGap(gap)}`,
      paso: 'numeracion' as const,
    })),
    ...(pendientes.error === undefined && pendientes.cantidad === 0
      ? []
      : [
          {
            comando: pendingsCommand.replaceAll('`', ''),
            mensaje:
              pendientes.error === undefined
                ? `${pendientes.cantidad === 1 ? 'Hay 1 comprobante pendiente' : `Hay ${pendientes.cantidad} comprobantes pendientes`} que puede ser de este mes. Para verlos: ${pendingsCommand}`
                : `No se pudieron leer los comprobantes pendientes: ${pendientes.error} Para verlos: ${pendingsCommand}`,
            paso: 'pendientes',
          } as const,
        ]),
    ...(lista.estado === 'distinto'
      ? [
          {
            comando: replace,
            mensaje: `En la carpeta ya hay una lista que dice otra cosa: no se tocó. Para actualizarla: \`${replace}\``,
            paso: 'lista',
          } as const,
        ]
      : []),
    ...pdfGaps(pdf.fallidos, again),
    ...vatBookGaps(libroIva, closing, { again, replace }),
  ];
}

const OUTSIDE_NOTICE =
  'ARCLI no puede comprobar lo que hiciste en la web de ARCA o con un controlador fiscal. Si usás alguno, bajá los emitidos de Mis Comprobantes e importalos antes: `arcli comprobantes importar <archivo>`.';

/** Lo que hay que saber aunque no falte nada. */
export function closingNotices(closing: MonthClosing): string[] {
  const { entorno, fechableHasta, libroIva, periodo, restos } = closing;

  return [
    ...(entorno === 'testing' ? ['Son comprobantes de prueba (testing): no tienen validez fiscal.'] : []),
    ...(fechableHasta === undefined
      ? []
      : [
          `Hasta el ${formatArgentineDate(fechableHasta)} todavía se puede emitir con fecha de ${formatVatBookMonth(periodo.periodo)}. Si hacés otro, repetí el cierre.`,
        ]),
    ...('summary' in libroIva ? vatBookWarnings(libroIva.summary) : []),
    ...(libroIva.estado === 'sin-movimiento' ? [noMovementNotice(libroIva.summary)] : []),
    ...('archivos' in libroIva
      ? [`Al importar el Libro IVA en el Portal IVA, hay que elegir "${ORIGINAL_CURRENCY_OPTION}".`]
      : []),
    ...leftoverNotices(restos),
    ...(entorno === 'testing' ? [] : [OUTSIDE_NOTICE]),
  ];
}

// --- JSON -------------------------------------------------------------------------------------------------------------

function serializeClosingVatBook(book: ClosingVatBook) {
  return {
    archivos: 'archivos' in book ? book.archivos : [],
    carpeta: 'carpeta' in book ? book.carpeta : null,
    estado: book.estado,
    motivo: 'motivo' in book ? book.motivo : null,
  };
}

/** El `--json` de `arcli cierre`: el resultado de cada paso y todo lo que falta. */
export function serializeClosing(closing: MonthClosing, platform: NodeJS.Platform): object {
  const { carpeta, cuit, entorno, libroIva, lista, numeracion, pdf, pendientes, periodo } = closing;
  const faltantes = closingGaps(closing, platform);

  return {
    avisos: closingNotices(closing),
    carpeta,
    completo: faltantes.length === 0,
    cuit,
    entorno,
    faltantes,
    pasos: {
      libroIva: serializeClosingVatBook(libroIva),
      lista: {
        archivo: lista.estado === 'sin-comprobantes' ? null : lista.archivo,
        cantidad: lista.cantidad,
        estado: lista.estado,
        totales: serializeTotals(lista.totales),
      },
      numeracion: {
        estado:
          numeracion.sinArca !== undefined
            ? 'sin-comprobar'
            : numeracion.faltantes.length > 0
              ? 'incompleta'
              : 'completa',
        faltantes: numeracion.faltantes.map(({ comando, desde, detalle, hasta, motivo, puntoVenta, tipo }) => ({
          comando,
          desde: orNull(desde),
          detalle: orNull(detalle),
          hasta: orNull(hasta),
          motivo,
          puntoVenta: orNull(puntoVenta),
          tipoArca: orNull(tipo),
        })),
      },
      pdf: {
        carpeta: pdf.carpeta,
        fallidos: pdf.fallidos.map(({ comando, error, numero, puntoVenta, tipo }) => ({
          codigo: error.code,
          comando,
          mensaje: error.message,
          numero,
          puntoVenta,
          tipoArca: tipo,
        })),
        nuevos: pdf.nuevos,
        yaEstaban: pdf.yaEstaban,
      },
      pendientes: { cantidad: pendientes.cantidad, error: orNull(pendientes.error) },
    },
    periodo: periodo.periodo,
  };
}

// --- Email ------------------------------------------------------------------------------------------------------------

/** El asunto y el texto del borrador, con lo que ya hay. `tooHeavy`: van sin adjuntar. */
export function closingEmail(
  closing: MonthClosing,
  { issuerName, isComplete, tooHeavy }: { isComplete: boolean; issuerName?: string; tooHeavy: boolean },
): Pick<EmailDraft, 'subject' | 'text'> {
  const { cuit, entorno, libroIva, lista, pdf, periodo } = closing;
  const name = toSingleLine(issuerName ?? '');
  const issuer = name ? `${name} (CUIT ${formatCuit(cuit)})` : `el CUIT ${formatCuit(cuit)}`;
  const month = formatVatBookMonth(periodo.periodo);
  const pdfs = pdf.nuevos.length + pdf.yaEstaban.length;
  const contents = [
    ...(lista.estado === 'escrito' || lista.estado === 'ya-estaba'
      ? [`- La lista de comprobantes, para abrir con Excel (${lista.cantidad})`]
      : []),
    ...(pdfs > 0 ? [`- Los PDF (${pdfs})`] : []),
    ...(libroIva.estado === 'escrito' || libroIva.estado === 'ya-estaba'
      ? ['- Los dos archivos del Libro IVA Digital de ventas']
      : []),
  ];

  return {
    subject: `${entorno === 'testing' ? '[PRUEBA] ' : ''}Comprobantes de ${month} de ${name || formatCuit(cuit)}`,
    text: [
      'Hola:',
      '',
      `Te paso los comprobantes emitidos en ${month} por ${issuer}.`,
      '',
      ...contents,
      ...(tooHeavy ? ['', 'Pesan mucho para mandarlos por email: te los comparto aparte.'] : []),
      ...(isComplete ? [] : ['', 'Todavía puede faltar algo del mes: te aviso cuando esté completo.']),
    ].join('\n'),
  };
}

/** El borrador abierto: qué falta hacer con él. `bytes`, lo que pesan los archivos si no se adjuntaron por eso. */
export function closingDraftText({
  attached,
  bytes,
  folder,
  textLeftOut = false,
  to,
}: {
  readonly attached: boolean;
  readonly bytes?: number;
  readonly folder: string;
  readonly textLeftOut?: boolean;
  readonly to: readonly string[];
}): string {
  const files =
    bytes !== undefined
      ? `Los archivos pesan ${formatBytes(bytes)}, demasiado para un email, y no se adjuntaron. Compartilos de otra forma, por ejemplo con Google Drive. Están en ${folder}`
      : attached
        ? 'Lleva los archivos adjuntos. Falta enviarlo: revisalo y apretá enviar.'
        : `Falta adjuntar los archivos a mano y enviarlo. Están en ${folder}`;

  return [
    `ARCLI abrió el borrador en tu programa de correo para ${to.join(', ')}.`,
    files,
    ...(textLeftOut ? ['El texto era muy largo para abrirlo así: escribilo en el borrador.'] : []),
    'Si no se abrió nada, escribí el email desde tu correo.',
  ].join('\n\n');
}
