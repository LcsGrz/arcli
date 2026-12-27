import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { toSingleLine } from '../../lib/text/single-line';
import { upperFirst } from '../../lib/text/title-case';
import { describeSummaryGap } from '../billed-summary/billed-summary.presenter';
import type { SummaryGap } from '../billed-summary/billed-summary.types';
import { voucherRangeLabel } from '../catalog/voucher-types';
import type { EmailDraft } from '../email/email-draft';
import { CHECK_AND_SEND, draftClosing, draftOpenedText } from '../email/email-outcome.presenter';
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
import { IMPORT_COMMAND } from '../vouchers/voucher-series';

import { buildClosingCommand } from './month-closing';
import type {
  ClosingVatBook,
  ClosingVoucher,
  FailedClosingPdf,
  MonthClosing,
  NumberingCheck,
} from './month-closing.types';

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

/** Cuántos comprobantes se nombran de los que tienen lo mismo; el resto se cuenta. */
const MAX_NAMED = 5;

function namesOf(vouchers: readonly ClosingVoucher[]): string {
  const more = vouchers.length - MAX_NAMED;

  return joinWithAnd([
    ...vouchers.slice(0, MAX_NAMED).map(({ numero, puntoVenta, tipo }) => voucherRangeLabel(tipo, puntoVenta, numero)),
    ...(more > 0 ? [`${more} más`] : []),
  ]);
}

/** Por qué falló: el código, y en el que sirve para todo, también el mensaje sin los números del comprobante. */
const causeOf = ({ error: { code, message } }: FailedClosingPdf): string =>
  code === 'PDF_GENERATION_ERROR' ? message.replace(/\d+/g, '') : code;

/** Los que fallaron por lo mismo van juntos: sin los datos del emisor, por ejemplo, fallan todos. */
function pdfGaps(failed: readonly FailedClosingPdf[], again: string): ClosingGap[] {
  const firsts = failed.filter((one, index) => failed.findIndex((other) => causeOf(other) === causeOf(one)) === index);

  return firsts.map((first) => {
    const group = failed.filter((one) => causeOf(one) === causeOf(first));
    const { code, message, suggestion } = first.error;
    const missing = `${group.length === 1 ? 'Falta 1 PDF' : `Faltan ${group.length} PDF`}: ${namesOf(group)}.`;
    const reason = `${group.every(({ error }) => error.message === message) ? '' : 'El primero: '}${message}${suggestion ? `\n${suggestion}` : ''}`;

    // Lo que falta es un dato, no volver a probar.
    if (code === 'PDF_ISSUER_INCOMPLETE') {
      return { comando: first.comando, mensaje: `${missing} ${reason}`, paso: 'pdf' };
    }

    const comando = group.length === 1 ? first.comando : again;

    return { comando, mensaje: `${missing} ${reason}\nPara volver a probar: \`${comando}\``, paso: 'pdf' };
  });
}

/** Con "No está en ARCLI" solo si se sabe que ese número existe. */
function describeNumberingGap(gap: SummaryGap): string {
  const described = describeSummaryGap(gap);

  return isMissingNumber(gap) ? `No está en ARCLI: ${described}` : upperFirst(described);
}

const isMissingNumber = ({ desde, hasta, motivo }: SummaryGap): boolean =>
  motivo === 'numeracion' && desde !== undefined && hasta !== undefined;

/** Una lista o un libro que el sistema no dejó escribir. */
const unwrittenGap = (
  paso: 'libroIva' | 'lista',
  what: string,
  error: string | undefined,
  comando: string,
): ClosingGap => ({
  comando,
  mensaje: `No se pudo guardar ${what}. ${error} Para volver a probar: \`${comando}\``,
  paso,
});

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

  if (book.estado === 'no-escrito') {
    return [unwrittenGap('libroIva', 'el Libro IVA', book.error, commands.again)];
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
  const scheduledCommand = `arcli programadas --${entorno}`;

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
      mensaje: describeNumberingGap(gap),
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
    ...(pendientes.programados === 0
      ? []
      : [
          {
            comando: scheduledCommand,
            mensaje: `${pendientes.programados === 1 ? 'Hay 1 comprobante programado para este mes que no salió' : `Hay ${pendientes.programados} comprobantes programados para este mes que no salieron`}. Para verlos: \`${scheduledCommand}\``,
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
    ...(lista.estado === 'no-escrito' ? [unwrittenGap('lista', 'la lista de comprobantes', lista.error, again)] : []),
    ...pdfGaps(pdf.fallidos, again),
    ...vatBookGaps(libroIva, closing, { again, replace }),
  ];
}

/** Cuántos faltantes de la numeración se listan en el texto: pueden ser decenas, y taparían lo de los otros pasos. */
const MAX_NUMBERING_GAPS = 4;

/** Lo que falta, para leer: la numeración resumida y lo de cada paso siempre a la vista. El `--json` los trae todos. */
export function closingGapLines(closing: MonthClosing, platform: NodeJS.Platform): string[] {
  const gaps = closingGaps(closing, platform);
  const { commandEnvironment, entorno, numeracion } = closing;
  const extra = numeracion.faltantes.filter(({ motivo }) => motivo !== 'sin-confirmar').slice(MAX_NUMBERING_GAPS);

  if (extra.length === 0) {
    return gaps.map(({ mensaje }) => mensaje);
  }

  const hidden = new Set(extra.map(describeNumberingGap));
  const shown = gaps.filter(({ mensaje }) => !hidden.has(mensaje));
  const importAll = `${IMPORT_COMMAND}${commandEnvironment === undefined ? '' : ` --${commandEnvironment}`}`;
  const more = `Y ${extra.length} más de la numeración. ${
    entorno === 'testing'
      ? 'Los que sigan faltando salen al repetir el cierre.'
      : `Para traer muchos juntos, bajá los emitidos de Mis Comprobantes e importalos: \`${importAll}\``
  }`;
  const position = shown.findLastIndex(({ paso }) => paso === 'numeracion') + 1;

  return shown.map(({ mensaje }) => mensaje).toSpliced(position, 0, more);
}

/** Lo que hay que mirar en los PDF que se hicieron ahora, junto, y cómo se rehace uno. */
function pdfNotices({ pdf: { avisos, enLaWeb }, ...closing }: MonthClosing, platform: NodeJS.Platform): string[] {
  const [first] = avisos;
  // A los mismos PDF les suele faltar más de una cosa: va en un solo aviso.
  const texts = Map.groupBy(avisos, ({ comprobantes }) => namesOf(comprobantes));

  return [
    ...(enLaWeb.length > 0
      ? [
          `El PDF de ${enLaWeb.length === 1 ? 'este comprobante se baja' : 'estos comprobantes se baja'} de la web de ARCA, porque ahí se ${enLaWeb.length === 1 ? 'hizo' : 'hicieron'}: ${namesOf(enLaWeb)}.`,
        ]
      : []),
    ...[...texts].map(([names, group]) => [`PDF de ${names}:`, ...group.map(({ texto }) => texto)].join('\n')),
    ...(first
      ? [
          `Para rehacer uno de esos PDF: \`${first.comando}\`, con la opción que nombre su aviso. Para llevarlo al cierre: \`${buildClosingCommand(closing, { platform, reemplazar: true })}\`, que también vuelve a escribir la lista.`,
        ]
      : []),
  ];
}

/** Lo que hay que saber aunque no falte nada. */
export function closingNotices(closing: MonthClosing, platform: NodeJS.Platform): string[] {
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
    ...pdfNotices(closing, platform),
    ...leftoverNotices(restos, 'archivo'),
  ];
}

// --- JSON -------------------------------------------------------------------------------------------------------------

/** `sin-comprobar`: ARCA no contestó algo, o nadie confirmó lo hecho por fuera, y puede faltar más de lo que se ve. */
function numberingState({ faltantes, sinArca }: NumberingCheck): 'completa' | 'incompleta' | 'sin-comprobar' {
  const has = (reason: SummaryGap['motivo']) => faltantes.some(({ motivo }) => motivo === reason);

  if (sinArca !== undefined || has('consulta-fallida')) {
    return 'sin-comprobar';
  }

  return has('numeracion') ? 'incompleta' : has('sin-confirmar') ? 'sin-comprobar' : 'completa';
}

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
    avisos: closingNotices(closing, platform),
    carpeta,
    completo: faltantes.length === 0,
    cuit,
    // Solo con más de un CUIT configurado.
    ...issuerJson(),
    entorno,
    faltantes,
    pasos: {
      libroIva: serializeClosingVatBook(libroIva),
      lista: {
        archivo: lista.estado === 'sin-comprobantes' || lista.estado === 'no-escrito' ? null : lista.archivo,
        cantidad: lista.cantidad,
        estado: lista.estado,
        totales: serializeTotals(lista.totales),
      },
      numeracion: {
        estado: numberingState(numeracion),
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
        enLaWeb: pdf.enLaWeb.map(({ numero, puntoVenta, tipo }) => ({ numero, puntoVenta, tipoArca: tipo })),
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
      pendientes: {
        cantidad: pendientes.cantidad,
        error: orNull(pendientes.error),
        programados: pendientes.programados,
      },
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
        ? `Lleva los archivos adjuntos. ${CHECK_AND_SEND}`
        : `Falta adjuntar los archivos a mano y enviarlo. Están en ${folder}`;

  return [`${draftOpenedText(to, attached)}.`, files, ...draftClosing(textLeftOut)].join('\n\n');
}
