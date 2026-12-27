import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { isPointOfSaleError } from '../../lib/errors/query-error';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { StoredPending } from '../pending/pending-store';
import type { VatBookIncompleteDetails } from '../vat-book/vat-book';
import type { VatBookPeriod } from '../vat-book/vat-book.period';
import { formatPeriod } from '../vat-book/vat-book.presenter';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import type { MonthClosing } from './month-closing.types';

/*
 * Lo que decide `arcli cierre`, sin archivos ni ARCA. Los pasos son los de los comandos de siempre y los encadena
 * `src/cli/month-closing-run.ts`.
 */

/** `cierre-20111111112-202611` y, en testing, con `-testing`, como la del Libro IVA. */
export function closingFolderName(cuit: number, { periodo }: VatBookPeriod, environment: ArcliEnvironment): string {
  return `cierre-${cuit}-${periodo.replace('-', '')}${environment === 'testing' ? '-testing' : ''}`;
}

/** El comando que repite ese cierre, tal como se pidió. */
export function buildClosingCommand(
  {
    carpetaPedida,
    commandEnvironment,
    periodo,
  }: Pick<MonthClosing, 'carpetaPedida' | 'commandEnvironment' | 'periodo'>,
  {
    platform,
    reemplazar = false,
    todoImportado = false,
  }: { readonly platform: NodeJS.Platform; readonly reemplazar?: boolean; readonly todoImportado?: boolean },
): string {
  return formatShellCommand(
    [
      'arcli',
      'cierre',
      '--periodo',
      formatPeriod(periodo.periodo),
      ...(carpetaPedida === undefined ? [] : ['--carpeta', carpetaPedida]),
      ...(reemplazar ? ['--reemplazar'] : []),
      ...(todoImportado ? ['--todo-importado'] : []),
      ...(commandEnvironment === undefined ? [] : [`--${commandEnvironment}`]),
    ],
    platform,
  );
}

/** Los pendientes que pueden ser del mes: los de esa fecha y los que todavía no tienen una. */
export function pendingsOfMonth(
  pendings: readonly StoredPending[],
  { desde, hasta }: VatBookPeriod,
): readonly StoredPending[] {
  return pendings.filter(({ fecha }) => fecha === undefined || (fecha >= desde && fecha <= hasta));
}

/**
 * Si al libro solo le falta confirmar el final del mes y todavía se puede emitir con esa fecha, el último día en que se
 * puede: hasta entonces no hay nada para corregir.
 */
export function onlyWaitsForDeadline(details: VatBookIncompleteDetails, now: Date): string | undefined {
  const { bordes, huecos, noRepresentables, sinDetalle, sinRevisar, ultimosDespuesDel } = details;
  const hasOther = huecos.length + noRepresentables.length + sinDetalle.length + sinRevisar.length > 0;

  return !hasOther &&
    ultimosDespuesDel !== undefined &&
    bordes.every(({ comando }) => comando.startsWith('arcli ultimos ')) &&
    formatDateAsArcaDate(now) <= isoDateToArcaDate(ultimosDespuesDel)
    ? ultimosDespuesDel
    : undefined;
}

/**
 * Si el PDF de ese comprobante solo se baja de la web de ARCA: se importó de ahí y ARCA no lo da por web service, porque
 * dice que no existe, que el punto de venta no es de web service o, en una E, que el certificado no está autorizado.
 */
export function isOnlyOnArcaWeb({ fuente }: Pick<StoredVoucherRecord, 'fuente'>, error: unknown): boolean {
  return (
    fuente === 'importado' &&
    (isPointOfSaleError(error) ||
      (error instanceof AppError && ['VOUCHER_NOT_FOUND', 'WSFEX_SERVICE_NOT_AUTHORIZED'].includes(error.code)))
  );
}

/** Lo que va en el email: lo del mes que quedó en la carpeta. Un archivo viejo que no se tocó, no. */
export function closingAttachments({ libroIva, lista, pdf }: MonthClosing): string[] {
  const isCurrent = ({ estado }: { readonly estado: string }) => estado === 'escrito' || estado === 'ya-estaba';

  return [
    ...(isCurrent(lista) ? [lista.archivo] : []),
    ...('archivos' in libroIva && isCurrent(libroIva) ? libroIva.archivos : []),
    ...pdf.yaEstaban,
    ...pdf.nuevos,
  ];
}

/**
 * Lo más que se adjunta, en bytes: codificado para el email un archivo ocupa un tercio más, y así entra en los 20 a 25 MB
 * que suelen aceptar los servidores. Regla propia de ARCLI.
 */
const MAX_ATTACHED_BYTES = 15 * 1024 * 1024;

export const isTooHeavyToAttach = (bytes: number): boolean => bytes > MAX_ATTACHED_BYTES;
