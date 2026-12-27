import type { Command } from 'commander';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { arcaDateToIsoDate, formatDateAsArcaDate } from '../lib/dates/arca-date';
import { AppError } from '../lib/errors/app-error';
import { isPromptCancellation } from '../lib/errors/prompt-cancellation';
import { describeFileError } from '../lib/files/file-error';
import { confirmationGap } from '../modules/billed-summary/billed-summary';
import type { ImportConfirmation } from '../modules/billed-summary/billed-summary.types';
import { isExportVoucherType, voucherKindOfType } from '../modules/catalog/voucher-types';
import { resolveCuit } from '../modules/config/arca-profile';
import { openEmailDraft } from '../modules/email/email-draft';
import { exportFileName } from '../modules/export-file/export-file';
import {
  buildClosingCommand,
  closingAttachments,
  closingFolderName,
  isOnlyOnArcaWeb,
  isTooHeavyToAttach,
  onlyWaitsForDeadline,
  pendingsOfMonth,
} from '../modules/month-closing/month-closing';
import { checkMonthNumbering } from '../modules/month-closing/month-closing.numbering';
import { closingEmail, closingGaps } from '../modules/month-closing/month-closing.presenter';
import type {
  ClosingFileState,
  ClosingPdfNotice,
  ClosingPdfs,
  ClosingPendings,
  ClosingVatBook,
  ClosingVoucher,
  FailedClosingPdf,
  MonthClosing,
} from '../modules/month-closing/month-closing.types';
import { issuedVoucherCommand } from '../modules/pdf/issued-command';
import { toPdfFailure } from '../modules/pdf/pdf-failure';
import { buildPdfFileName } from '../modules/pdf/pdf-file-name';
import { issuerSetupCommands } from '../modules/pdf/pdf-issuer';
import type { PeriodVouchers } from '../modules/period-vouchers/period-vouchers';
import { periodVouchersFile, type PeriodVouchersOwner } from '../modules/period-vouchers/period-vouchers.export';
import { cutsService } from '../modules/period-vouchers/period-vouchers.fetch';
import type { VatBookPeriod } from '../modules/vat-book/vat-book.period';
import { VAT_BOOK_FILE_NAMES } from '../modules/vat-book/vat-book.presenter';
import { voucherCommandType } from '../modules/vouchers/voucher-fetch-command';
import { isArcaOnly } from '../modules/vouchers/voucher-lookup';
import type { StoredVoucherRecord } from '../modules/vouchers/voucher-record-store';
import { lastEmissionDayOf } from '../modules/vouchers/voucher-series';
import { mailDrafter } from '../services/email/mail-draft';
import { fileStateOf } from '../services/files/file-state';
import { type OwnerOnlyFile, writeOwnerOnlyFiles } from '../services/files/write-owner-only-files';
import { latestIssuedPdf } from '../services/pdf/pdf-exporter';

import { createArcaQuery, createExportQuery, withQuerySpinner } from './arca-query';
import type { CliLocalRuntime } from './arca-runtime';
import { generateIssuedPdf, issuedPdfNotices } from './commands/issued-pdf.shared';
import { readPendings } from './commands/pending.command.shared';
import { withConfigService } from './config-service';
import { completeIssuer } from './interactive/issuer';
import { isInteractiveTerminal } from './interactive-terminal';
import { savedClientsAccess } from './local-clients';
import { openLocalPendings, openLocalVoucherRecords } from './local-records';
import { readPeriodVouchers } from './period-vouchers-run';
import { withSpinner } from './spinner';
import { openSummaryPorts } from './summary-run';
import { checkVatBook, writeVatBook } from './vat-book-run';
import { waitingSpinner } from './voucher-query';

/*
 * `arcli cierre`, de punta a punta: encadena lo de `resumen` (la numeración), `pendientes`, `pdf generar`,
 * `comprobantes --exportar` y `libro-iva` en una carpeta. Los PDF van antes que la lista y el libro: el detalle que
 * traen de ARCA queda guardado, y los dos lo usan. Lo que falla en un paso se anota y se sigue: no emite ni manda nada.
 */

/** Los PDF, aparte de la lista y el libro. */
const PDF_FOLDER = 'pdf';

export interface MonthClosingRequest {
  readonly carpeta?: string;
  /** Lo que dijo la persona de lo que no emitió con ARCLI en esta computadora. */
  readonly confirmation: ImportConfirmation;
  readonly now: Date;
  readonly periodo: VatBookPeriod;
  readonly reemplazar: boolean;
}

export async function runMonthClosing(
  self: Command,
  runtime: CliLocalRuntime,
  { carpeta, confirmation, now, periodo, reemplazar }: MonthClosingRequest,
): Promise<MonthClosing> {
  const { config, environment } = runtime;
  const cuit = resolveCuit(config);
  const owner = { cuit, environment };
  const carpetaPedida = carpeta === undefined ? undefined : resolve(carpeta);
  const commandEnvironment = environment === config.entornoPorDefecto ? undefined : environment;
  const folder = join(carpetaPedida ?? process.cwd(), closingFolderName(cuit, periodo, environment));
  const { platform } = process;
  const retry = buildClosingCommand({ carpetaPedida, periodo }, { platform });
  const confirm = buildClosingCommand({ carpetaPedida, periodo }, { platform, todoImportado: true });
  const waiting = waitingSpinner(runtime);
  const clients = savedClientsAccess(config, { quiet: runtime.outputJson });
  const readMonth = () =>
    readPeriodVouchers(
      runtime,
      owner,
      { clients: clients.list, filtros: {}, now, periodo: { desde: periodo.desde, hasta: periodo.hasta } },
      waiting.onWaiting,
    ).finally(() => waiting.stop());

  // Primero lo guardado: si la base no se puede leer, no hay nada que cerrar.
  const { records } = await readMonth();
  const checked = await withQuerySpinner(
    runtime,
    (spinner) => {
      waiting.follow(spinner);

      return checkMonthNumbering({
        environment,
        facturaA: config.emisor.facturaA,
        issuerIvaCondition: config.emisor.condicionIva,
        now,
        openArca: () => openClosingArca(self, owner),
        periodo,
        retry,
        store: openLocalVoucherRecords({ ...runtime, cuit }, { onWaiting: waiting.onWaiting }),
      });
    },
    'Preguntándole a ARCA si falta algún comprobante...',
  ).finally(() => waiting.stop());
  const pendientes = await countPendings(owner, periodo);
  const pdf = await collectPdfs(self, runtime, records, {
    cuit,
    folder: join(folder, PDF_FOLDER),
    replace: reemplazar,
  });
  const month = await readMonth();
  const { restos: listLeftovers, ...lista } = writeList(folder, month, owner, reemplazar);
  const { restos: bookLeftovers, ...libroIva } = await closeVatBook(runtime, { folder, now, periodo, reemplazar });
  const lastDay = lastEmissionDayOf(periodo);

  return {
    carpeta: folder,
    ...(carpetaPedida === undefined ? {} : { carpetaPedida }),
    ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
    cuit,
    entorno: environment,
    ...(formatDateAsArcaDate(now) <= lastDay ? { fechableHasta: arcaDateToIsoDate(lastDay) } : {}),
    libroIva: libroIva,
    lista,
    numeracion: {
      ...checked,
      faltantes: [...checked.faltantes, ...confirmationGap({ confirmation, environment }, confirm)].map((gap) => ({
        ...gap,
        comando: commandEnvironment === undefined ? gap.comando : `${gap.comando} --${commandEnvironment}`,
      })),
    },
    pdf,
    pendientes,
    periodo,
    restos: [...listLeftovers, ...bookLeftovers],
  };
}

/** Lo que `arcli resumen` le pregunta a ARCA. En testing, ARCA no informa los puntos de venta: se mira lo guardado. */
function openClosingArca(self: Command, owner: Parameters<typeof openSummaryPorts>[1]) {
  const { arca } = openSummaryPorts(
    createArcaQuery(self, (client) => client).gateway,
    owner,
    () => createExportQuery(self).gateway,
  );
  const none = async () => [];

  return owner.environment === 'testing' ? { ...arca, exportPointsOfSale: none, pointsOfSale: none } : arca;
}

async function countPendings(
  { cuit, environment }: Parameters<typeof openLocalPendings>[0],
  periodo: VatBookPeriod,
): Promise<ClosingPendings> {
  const pendings = openLocalPendings({ cuit, environment });

  try {
    const [found, scheduled] = await readPendings({ environment, pendings }, async (store) => [
      await store.list(),
      (await store.listScheduled()).filter(({ estado }) => estado === 'programado'),
    ]);

    return {
      cantidad: pendingsOfMonth(found, periodo).length,
      programados: pendingsOfMonth(scheduled, periodo).length,
    };
  } catch (error) {
    if (!(error instanceof AppError)) {
      throw error;
    }

    return { cantidad: 0, error: error.message, programados: 0 };
  }
}

interface WrittenFiles {
  readonly error?: string;
  readonly estado: 'no-escrito' | ClosingFileState;
  readonly restos: readonly string[];
}

/**
 * Escribe esos archivos salvo que haya otros que dicen otra cosa y no se pidió reemplazarlos. Lo que no deja el sistema (en
 * Windows, un archivo abierto en Excel) no corta el cierre: queda dicho.
 */
function writeClosingFiles(
  folder: string,
  files: readonly OwnerOnlyFile[],
  replace: boolean,
  write: () => readonly string[] = () => {
    const written = writeOwnerOnlyFiles(folder, files, { replace: true });

    return written.kind === 'written' ? written.leftovers : [];
  },
): WrittenFiles {
  try {
    const state = fileStateOf(folder, files);

    if (state === 'igual') {
      return { estado: 'ya-estaba', restos: [] };
    }

    return state === 'distinto' && !replace
      ? { estado: 'distinto', restos: [] }
      : { estado: 'escrito', restos: write() };
  } catch (error) {
    // El `AppError` es el de `writeOwnerOnlyFiles`, si además no pudo devolver el archivo anterior a su lugar.
    const known = error instanceof AppError ? error : describeFileError(error);

    if (!known) {
      throw error;
    }

    return { error: [known.message, known.suggestion].filter(Boolean).join(' '), estado: 'no-escrito', restos: [] };
  }
}

function writeList(folder: string, month: PeriodVouchers, owner: PeriodVouchersOwner, replace: boolean) {
  const { records, totales } = month;
  const name = exportFileName('comprobantes', month.periodo, 'csv');
  const list = { archivo: join(folder, name), cantidad: records.length, totales };

  return records.length === 0
    ? { ...list, estado: 'sin-comprobantes' as const, restos: [] }
    : {
        ...list,
        ...writeClosingFiles(folder, [{ data: Buffer.from(periodVouchersFile(month, owner).csv()), name }], replace),
      };
}

/**
 * El PDF de cada comprobante del mes. Si ya hay en la carpeta de siempre se copia el último que se hizo; si no, se hace como
 * en `arcli pdf generar`, y después se copia. Los datos del emisor que faltan se piden una vez.
 */
async function collectPdfs(
  self: Command,
  runtime: CliLocalRuntime,
  records: readonly StoredVoucherRecord[],
  { cuit, folder, replace }: { readonly cuit: number; readonly folder: string; readonly replace: boolean },
): Promise<ClosingPdfs> {
  const { config, environment } = runtime;
  const pdfFolder = withConfigService((service) => service.resolvePdfFolder(config));
  const nuevos: string[] = [];
  const yaEstaban: string[] = [];
  const fallidos: FailedClosingPdf[] = [];
  const enLaWeb: ClosingVoucher[] = [];
  const avisos = new Map<string, ClosingPdfNotice>();
  /** El servicio dejó de contestar: a los que haya que traer de ahí les va a pasar lo mismo. */
  const down = new Map<boolean, unknown>();
  let asksIssuer = !runtime.outputJson && isInteractiveTerminal();

  for (const record of records) {
    const { detalleCompleto, numero, puntoVenta, tipo } = record;
    const kind = voucherKindOfType(tipo);
    const name = kind && buildPdfFileName(kind, puntoVenta, numero);

    if (name && !replace && existsSync(join(folder, name))) {
      yaEstaban.push(join(folder, name));
      continue;
    }

    const shortcut = voucherCommandType(tipo, config.emisor.facturaA);
    const needsArca = isArcaOnly({}, runtime) || detalleCompleto !== true;
    const voucher = { numero, puntoVenta, tipo };
    const command =
      issuedVoucherCommand('pdf generar', { environment, number: numero, pointOfSale: puntoVenta, shortcut }) ?? '';
    const fail = (error: unknown) => {
      if (isOnlyOnArcaWeb(record, error)) {
        enLaWeb.push(voucher);

        return;
      }

      const failure = {
        ...toPdfFailure(error).error,
        ...(error instanceof AppError && error.suggestion ? { suggestion: error.suggestion } : {}),
      };
      const [setup] = failure.code === 'PDF_ISSUER_INCOMPLETE' ? issuerSetupCommands(config) : [];

      fallidos.push({ ...voucher, comando: setup ?? command, error: failure });
    };

    try {
      let source = name && latestIssuedPdf(pdfFolder, { cuit: String(cuit), environment }, name);

      if (!source) {
        const cut = needsArca ? down.get(isExportVoucherType(tipo)) : undefined;

        if (cut !== undefined) {
          fail(cut);
          continue;
        }

        if (asksIssuer) {
          asksIssuer = false;
          await completeIssuer(config, 'seguir sin los PDF');
        }

        const issued = await generateIssuedPdf(String(tipo), String(numero), { pv: puntoVenta }, self, {
          asksIssuer: false,
        });

        source = issued.pdf.path;

        for (const texto of issuedPdfNotices(issued)) {
          const { comando = command, comprobantes = [] } = avisos.get(texto) ?? {};

          avisos.set(texto, { comando, comprobantes: [...comprobantes, voucher], texto });
        }
      }

      const target = name ?? basename(source);

      writeOwnerOnlyFiles(folder, [{ data: readFileSync(source), name: target }], { replace: true });
      nuevos.push(join(folder, target));
    } catch (error) {
      if (isPromptCancellation(error)) {
        throw error;
      }

      if (cutsService(error)) {
        down.set(isExportVoucherType(tipo), error);
      }

      fail(error);
    }
  }

  return { avisos: [...avisos.values()], carpeta: folder, enLaWeb, fallidos, nuevos, yaEstaban };
}

async function closeVatBook(
  runtime: CliLocalRuntime,
  {
    folder,
    now,
    periodo,
    reemplazar,
  }: { readonly folder: string; readonly now: Date; readonly periodo: VatBookPeriod; readonly reemplazar: boolean },
): Promise<{ readonly restos: readonly string[] } & ClosingVatBook> {
  let checked: Awaited<ReturnType<typeof checkVatBook>>;

  try {
    checked = await checkVatBook({ carpeta: folder, period: periodo, reemplazar, runtime });
  } catch (error) {
    if (error instanceof AppError && error.code === 'VAT_BOOK_NOT_APPLICABLE') {
      return { estado: 'no-corresponde', motivo: error.message, restos: [] };
    }

    throw error;
  }

  if (checked.kind === 'incomplete') {
    const esperaHasta = onlyWaitsForDeadline(checked.details, now);

    return {
      estado: 'incompleto',
      motivo: checked.error.message,
      restos: [],
      ...(esperaHasta === undefined ? {} : { esperaHasta }),
    };
  }

  const { book } = checked;

  if (!book.files) {
    return { estado: 'sin-movimiento', restos: [], summary: book.summary };
  }

  const files = [
    { data: book.files.cbte, name: VAT_BOOK_FILE_NAMES.cbte },
    { data: book.files.alicuotas, name: VAT_BOOK_FILE_NAMES.alicuotas },
  ];

  const {
    error = '',
    estado,
    restos,
  } = writeClosingFiles(book.folder, files, reemplazar, () => {
    const written = writeVatBook(book, true);

    return written.kind === 'written' ? (written.output.restos ?? []) : [];
  });

  return estado === 'no-escrito'
    ? { error, estado, restos }
    : {
        archivos: files.map(({ name }) => join(book.folder, name)),
        carpeta: book.folder,
        estado,
        restos,
        summary: book.summary,
      };
}

/** El borrador para el contador, con lo que quedó en la carpeta. Nunca lo manda. */
export async function openClosingDraft(
  closing: MonthClosing,
  to: readonly string[],
  issuerName: string | undefined,
): Promise<{ readonly attached: boolean; readonly bytes?: number; readonly textLeftOut?: boolean }> {
  const paths = closingAttachments(closing);
  const bytes = paths.reduce((total, path) => total + statSync(path).size, 0);
  const tooHeavy = isTooHeavyToAttach(bytes);
  const isComplete = closingGaps(closing, process.platform).length === 0;
  const result = await withSpinner('Abriendo el borrador...', () =>
    openEmailDraft({
      draft: {
        attachmentPaths: tooHeavy ? [] : paths,
        to,
        ...closingEmail(closing, { isComplete, issuerName, tooHeavy }),
      },
      drafter: mailDrafter,
      writeIt: `escribí el email desde tu correo y adjuntá los archivos, que están en ${closing.carpeta}`,
    }),
  );

  return { ...result, ...(tooHeavy ? { bytes } : {}) };
}
