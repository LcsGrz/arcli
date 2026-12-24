import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../lib/errors/app-error';
import { formatCuit } from '../lib/identity/format-cuit';
import { IMPORT_VOUCHERS_GUIDE_URL } from '../lib/links';
import { formatIndexRuns } from '../lib/text/format-index-runs';
import { upperFirst } from '../lib/text/title-case';
import { formatVoucherWithArticle } from '../modules/catalog/voucher-names';
import { namedVoucherKind } from '../modules/catalog/voucher-types';
import type { ReceivedVoucher } from '../modules/vouchers/received-store';
import type { ImportedFileKind, ImportProblem, NotImportedRow } from '../modules/vouchers/voucher-import.csv';
import type { FileOwner } from '../modules/vouchers/voucher-import.owner';
import {
  fetchVoucherCommand,
  importedVoucherLabel,
  type ImportReport,
  notImportedCommand,
} from '../modules/vouchers/voucher-import.report';
import { formatVoucherNumber } from '../modules/vouchers/voucher-number';
import type { VoucherNumber } from '../modules/vouchers/voucher-record-store';
import { attentionNoticesPanel, colorize, noticePanel, renderKeyValueRows, sheetPanel, withLegend } from '../ui';

/*
 * Lo que ve quien corre `arcli comprobantes importar` o "Importar de ARCA" del asistente: la vista previa y el
 * resultado, con la misma ficha. Con `assistant`, sin mandar a escribir un comando para lo que se hace ahí mismo.
 */

/** Cuántos de cada motivo se listan; el resto se cuenta. */
const MAX_LISTED = 10;

/** Por qué no se importan los de cada motivo, y qué hacer. En el orden en que se muestran. */
const PROBLEM_TEXTS: Readonly<Record<ImportProblem, string>> = {
  'otro-cae':
    'Ese número ya tiene otro CAE en esta computadora o más arriba en el archivo: no se tocó. Con su comando ves cuál vale en ARCA.',
  'cae-en-otro-numero': 'Ese CAE ya está con otro número en esta computadora: no se tocó. Revisalo con su comando.',
  'codigo-repetido':
    'El mismo código de autorización está en varios números del archivo: puede ser un CAEA, y ARCLI no los guarda.',
  'moneda-extranjera':
    'En moneda extranjera: el archivo trae los importes en pesos y no en su moneda. Pedilos a ARCA con su comando.',
  rango: 'Un solo comprobante con varios números: ARCLI los guarda de a uno. Miralo en ARCA con su comando.',
  'tipo-desconocido': 'De un tipo que ARCLI no maneja.',
  ilegible:
    'No se pudieron leer. Si abriste el archivo con Excel y lo guardaste, bajalo de nuevo de ARCA e importalo como viene.',
};

/** En los recibidos no hay un comando que lo traiga, que es de otro, y se importan todos los tipos de ARCA. */
const RECEIVED_PROBLEM_TEXTS: Partial<typeof PROBLEM_TEXTS> = {
  rango: 'Un solo comprobante con varios números: ARCLI los guarda de a uno.',
  'tipo-desconocido': 'De un tipo que ARCLI no conoce: no sabe si suma o resta.',
};

export const importProblemText = (problem: ImportProblem, archivo: ImportedFileKind): string =>
  (archivo === 'recibidos' ? RECEIVED_PROBLEM_TEXTS[problem] : undefined) ?? PROBLEM_TEXTS[problem];

const withArticle = ({ numero, puntoVenta, tipo }: VoucherNumber) =>
  `${formatVoucherWithArticle(namedVoucherKind(tipo))} ${formatVoucherNumber(puntoVenta, numero)}`;

/** Los pasos para bajar el archivo, antes de pedirlo. La guía va afuera de la ficha: adentro el link se parte. */
export function formatImportInstructions(): string {
  const panel = sheetPanel('Importar de ARCA', [
    'Sumá a esta computadora lo que emitiste por fuera de ARCLI:',
    '',
    '1.  Entrá a la web de ARCA con tu clave fiscal.',
    '2.  En Mis Comprobantes, entrá a Emitidos y elegí el período.',
    '    Hasta 365 días por archivo. Para más, bajá otro: no se duplican.',
    '3.  Bajá el CSV. Si baja un ZIP, descomprimilo.',
    '4.  Elegí acá ese CSV, sin abrirlo ni guardarlo desde Excel.',
  ]);

  return [panel, colorize('Guía:', 'muted'), colorize(IMPORT_VOUCHERS_GUIDE_URL, 'info')].join('\n');
}

/** Los primeros, y cuántos más hay. */
export function limitedImportItems(items: readonly string[], assistant = false): string[] {
  const more = items.length - MAX_LISTED;
  const all = assistant ? 'con `arcli comprobantes importar <archivo> --json`' : 'están todos en `--json`';

  return more > 0 ? [...items.slice(0, MAX_LISTED), `${more} más: ${all}`] : [...items];
}

function problemItems(
  rows: readonly NotImportedRow[],
  { archivo, assistant, commandEnvironment }: Pick<ImportView, 'archivo' | 'assistant' | 'commandEnvironment'>,
): string[] {
  const unread = formatIndexRuns(rows.filter(({ voucher }) => !voucher).map(({ linea }) => linea));

  return limitedImportItems(
    [
      ...rows.flatMap((row) => {
        const { linea, voucher } = row;
        const command = notImportedCommand(row, archivo, commandEnvironment);

        return voucher
          ? [`línea ${linea}: ${importedVoucherLabel(voucher, archivo)}${command ? `, \`${command}\`` : ''}`]
          : [];
      }),
      // `#3 a #7` son líneas del archivo.
      ...unread.map((run) => `${run.includes(' a ') ? 'líneas' : 'línea'} ${run.replaceAll('#', '')}`),
    ],
    assistant,
  );
}

function notImportedPanel({ report: { noImportados }, ...view }: ImportView): string[] {
  if (noImportados.length === 0) {
    return [];
  }

  return [
    attentionNoticesPanel(
      'No se importan',
      (Object.keys(PROBLEM_TEXTS) as ImportProblem[]).flatMap((problem) => {
        const rows = noImportados.filter(({ motivo }) => motivo === problem);

        return rows.length === 0
          ? []
          : [{ items: problemItems(rows, view), text: importProblemText(problem, view.archivo) }];
      }),
    ),
  ];
}

const VAT_BOOK_NOTICE =
  'El Libro IVA va a pedir a ARCA el detalle de los comprobantes A y B de este archivo con importes que no cierran, y ARCA puede no tenerlo. Sin ese detalle, el libro puede no armarse.';

/**
 * Si no se pudo comprobar de quién es, lo que el Libro IVA va a pedir y lo que el archivo dice distinto de lo guardado.
 * Van todos en `--json`.
 */
export function importNotices(
  { distintos, libroIva }: ImportReport,
  owner: FileOwner,
  { commandEnvironment, cuit }: { readonly commandEnvironment?: 'produccion'; readonly cuit: number },
): string[] {
  return [
    ...(owner.kind === 'sin-comprobar' ? [unverifiedText(owner, cuit)] : []),
    ...(libroIva ? [VAT_BOOK_NOTICE] : []),
    ...distintos.map(
      ({ linea, record }) =>
        `Línea ${linea}: ${withArticle(record)} ya estaba con otro total u otra fecha. Queda lo guardado; compará con ARCA con \`${fetchVoucherCommand(record, commandEnvironment)}\`.`,
    ),
  ];
}

/** Si el archivo no dice de quién es, y los que ya estaban distintos. Van todos en `--json`. */
export function receivedImportNotices(
  { distintos }: ImportReport<ReceivedVoucher>,
  { cuit, unowned }: { readonly cuit: number; readonly unowned: boolean },
): string[] {
  return [
    ...(unowned
      ? [
          `El archivo no dice de quién es: ningún comprobante trae el CUIT del receptor. Importalo solo si lo bajaste con el CUIT ${formatCuit(cuit)}.`,
        ]
      : []),
    ...distintos.map(
      ({ linea, record }) =>
        `Línea ${linea}: ${importedVoucherLabel(record, 'recibidos')} de ${record.emisorNombre ?? formatCuit(record.emisorNumeroDocumento)} ya estaba con otro total u otra fecha. Queda lo guardado.`,
    ),
  ];
}

function unverifiedText({ cause, record }: Extract<FileOwner, { kind: 'sin-comprobar' }>, cuit: number): string {
  const reason =
    cause === undefined
      ? `ARCA no informó ${withArticle(record)}, y con eso no alcanza para saberlo`
      : cause instanceof AppError
        ? cause.message.replace(/\.$/, '')
        : 'no pudimos consultar ARCA';

  return `El archivo no dice de quién es y no pudimos comprobar que sea del CUIT ${formatCuit(cuit)}: ${reason}. Importalo solo si lo bajaste con ese CUIT.`;
}

function foreignError(problem: string, assistant: boolean): AppError {
  const change = assistant ? 'en Configuración > Modificar configuración' : 'con `arcli config establecer cuit <CUIT>`';

  return new InputValidationError(
    `${problem}. No se importó nada.`,
    undefined,
    `Bajá el archivo de Mis Comprobantes con ese CUIT o, si es de otro, cambiá el de ARCLI ${change}.`,
  );
}

/** El archivo de recibidos dice otro CUIT. */
export const foreignReceivedError = (receptor: string, cuit: number): AppError =>
  foreignError(
    `El archivo no es del CUIT ${formatCuit(cuit)}: tiene comprobantes hechos al ${formatCuit(receptor)}`,
    false,
  );

/** ARCA dice que el archivo no es de este CUIT. */
export function foreignFileError(
  { cae, record }: Extract<FileOwner, { kind: 'ajeno' }>,
  cuit: number,
  assistant = false,
): AppError {
  return foreignError(
    `El archivo no es del CUIT ${formatCuit(cuit)}: ARCA ${cae === undefined ? 'no tiene' : 'tiene con otro CAE'} ${withArticle(record)}`,
    assistant,
  );
}

export interface ImportView {
  readonly archivo: ImportedFileKind;
  readonly assistant?: boolean;
  readonly avisos: readonly string[];
  readonly commandEnvironment?: 'produccion';
  readonly cuit: number;
  readonly report: ImportReport;
  /** `vista`: todavía no se guardó nada. `sin-cambios`: no hay nada para guardar. */
  readonly stage: 'importado' | 'sin-cambios' | 'vista';
}

const SHEET_STATUS: Readonly<Record<ImportView['stage'], NonNullable<Parameters<typeof sheetPanel>[2]>>> = {
  importado: { footer: 'IMPORTADO', tone: 'success' },
  'sin-cambios': {},
  vista: { footer: 'SIN GUARDAR', footerTone: 'muted' },
};

/** `05/10/2026`, o `01/10/2026 a 31/10/2026`. */
export const formatImportDays = ({ desde, hasta }: NonNullable<ImportReport['periodo']>) =>
  [...new Set([desde, hasta])].map((day) => formatArgentineDate(day)).join(' a ');

/** Lo que va debajo de la ficha si hay alguno nuevo. */
function legendOf({ archivo, assistant, commandEnvironment, stage }: ImportView): string[] {
  const done = stage === 'importado';
  const environmentFlag = commandEnvironment ? ` --${commandEnvironment}` : '';

  if (archivo === 'recibidos') {
    return [
      'Son los que te hicieron otros: van aparte y nunca suman en lo que facturaste.',
      done
        ? `Los ves con \`arcli comprobantes --recibidos${environmentFlag}\`.`
        : 'Lo que ya tenés guardado no cambia.',
    ];
  }

  return [
    'El archivo de ARCA no trae todo: el PDF pide el resto a ARCA, y el Libro IVA también si los importes no cierran. ARCA puede no tenerlo.',
    done
      ? assistant
        ? 'Los ves en "Comprobantes de un período", en Consultas.'
        : `Los ves con \`arcli comprobantes${environmentFlag}\`.`
      : 'Lo que ya tenés guardado no cambia.',
  ];
}

/** La ficha con los números, lo que no se importa y los avisos. */
export function formatImportAsText(view: ImportView): string {
  const { archivo, assistant = false, avisos, cuit, report, stage } = view;
  const { completados, iguales, noImportados, nuevos, periodo } = report;
  const done = stage === 'importado';
  const sheet = sheetPanel(
    'Importar comprobantes',
    renderKeyValueRows([
      ['Archivo', upperFirst(archivo)],
      ['CUIT', formatCuit(cuit)],
      ['Período', periodo && formatImportDays(periodo)],
      ['Nuevos', String(nuevos)],
      [done ? 'Completados' : 'Se completan', String(completados)],
      ['Ya estaban', String(iguales)],
      [done ? 'No importados' : 'No se importan', String(noImportados.length)],
    ]),
    SHEET_STATUS[stage],
  );

  return [
    nuevos === 0 ? sheet : withLegend(sheet, legendOf(view)),
    ...notImportedPanel(view),
    ...(avisos.length === 0 ? [] : [attentionNoticesPanel('Avisos', limitedImportItems(avisos, assistant))]),
  ].join('\n\n');
}

export const importHintPanel = () => noticePanel('No se guardó nada. Para importarlos, sumá `--confirmar`.', 'muted');
export const importCancelledPanel = () => noticePanel('No se importó nada.', 'muted');
/** Nada para guardar: ya estaban, o no se importa ninguno. */
export const nothingToImportPanel = ({ iguales }: ImportReport) =>
  noticePanel(
    iguales > 0 ? 'No hay nada nuevo para guardar.' : 'El archivo no tiene comprobantes para importar.',
    'muted',
  );
