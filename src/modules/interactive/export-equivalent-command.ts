import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isSameCurrency } from '../catalog/currency-codes';
import { EXPORT_VOUCHER_KIND, isExportNote } from '../catalog/export-kinds';
import {
  DEFAULT_EXPORT_CURRENCY_CODE,
  DEFAULT_EXPORT_LANGUAGE,
  DEFAULT_EXPORT_TYPE,
  DEFAULT_EXPORT_UNIT_CODE,
} from '../catalog/export-values';
import { voucherEmailFlags } from '../email/email-request';
import { DEFAULT_EXPORT_PAYMENT_TERMS } from '../export/export.payload';
import type { ExportItemInput, ExportVoucherInput } from '../export/export.types';

import type { SavedExportClientChoice } from './export-input';
import { summaryExportItem } from './export-items';

/** Un `--item` en el formato del CLI: `codigo|descripcion|cantidad|precio|unidad`, sin las partes por defecto. */
function itemArgument(item: ExportItemInput): string {
  const unit = item.unit ?? DEFAULT_EXPORT_UNIT_CODE;
  const parts = [
    ...(item.code?.trim() ? [item.code.trim()] : []),
    item.description.trim(),
    formatArgentineAmountInput(item.quantity),
    formatArgentineAmountInput(item.unitPrice),
  ];

  // Con codigo van las cinco partes; sin codigo, la unidad solo si no es la de por defecto.
  if (item.code?.trim() || unit !== DEFAULT_EXPORT_UNIT_CODE) parts.push(String(unit));

  return parts.join('|');
}

/**
 * Los `--item` del comando: los de la entrada o, en la forma rapida (un renglon por el total), ese renglon con su
 * descripcion. Sin `--monto`, deprecado hasta la 3.0.0: el total es la suma, que es el monto de la entrada.
 */
function itemsOf(input: ExportVoucherInput): readonly ExportItemInput[] {
  if (input.items?.length) return input.items;

  const summary = summaryExportItem(input.amount ?? 0);

  return [{ ...summary, description: input.description?.trim() || summary.description }];
}

/**
 * `arcli fe`, `nde` o `nce` que reproduce la E armada por el asistente. En la factura la actividad va siempre
 * explicita: si la config cambia, el comando pegado sigue informando la misma. Las notas la toman del asociado.
 */
export function buildExportEquivalentCommand(
  input: ExportVoucherInput,
  options: {
    readonly activity?: number;
    readonly environment: 'produccion' | 'testing';
    /** Para qué shell van las comillas (POSIX o PowerShell en `win32`). */
    readonly platform: NodeJS.Platform;
    /** El cliente del exterior elegido en el asistente, si la entrada todavía es de él (`input.savedClient`). */
    readonly savedClient?: SavedExportClientChoice;
  },
): string {
  const kind = input.voucherKind ?? EXPORT_VOUCHER_KIND;
  const parts = ['arcli', kind.shortcut];
  const associated = input.associatedVoucher;

  // Solo si se eligio en el asistente: sin el, el comando pegado usa el de la config.
  if (input.pointOfSale !== undefined) parts.push('--pv', String(input.pointOfSale));

  if (isExportNote(kind) && associated?.number !== undefined) {
    parts.push('--ar', String(associated.number));
    if (associated.pointOfSale !== undefined) parts.push('--apv', String(associated.pointOfSale));
    if (associated.shortcut && associated.shortcut !== EXPORT_VOUCHER_KIND.shortcut)
      parts.push('--ac', associated.shortcut);
  }

  const text = (flag: string, value: string | undefined) => {
    if (value?.trim()) parts.push(flag, value.trim());
  };

  // Con un cliente guardado (CLIENTES-1 PR 4, P1 a), `--cliente` y solo lo que se cambió a mano: los flags le ganan.
  const client =
    options.savedClient && input.savedClient?.id === options.savedClient.link.id ? options.savedClient : undefined;
  const changed = <T>(value: T, saved: T | undefined) => (client && value === saved ? undefined : value);

  if (client) parts.push('--cliente', client.ref);

  // `--cliente` con un nombre está deprecado y, si coincide con un alias, factura a ese cliente guardado (CLIENTES-1 PR 3).
  text('--receptor-nombre', changed(input.clientName, client?.name));
  text('--receptor-domicilio', changed(input.clientAddress, client?.address));
  const savedCountry = client?.countryCode === undefined ? undefined : String(client.countryCode);

  text('--pais-destino', changed(input.destinationCountry, savedCountry));
  // Con otro país, `--cliente` descarta el CUIT del país y el ID guardados: van los de la entrada, aunque sean iguales.
  const sameCountry = client !== undefined && input.destinationCountry === savedCountry;
  const inCountry = <T>(value: T, saved: T | undefined) => (sameCountry ? changed(value, saved) : value);

  text('--id-impositivo', inCountry(input.clientTaxId, client?.taxId));
  const countryCuit = inCountry(input.clientCountryCuit, client?.countryCuit);

  if (countryCuit !== undefined) parts.push('--cuit-pais', String(countryCuit));

  // Con `--cliente`, lo que pondrían sus valores habituales no se repite, y lo que el comando dejaría por defecto va
  // explícito si `--cliente` pondría otro.
  const habitual = client?.habitual ?? {};
  const exportType = input.exportType ?? DEFAULT_EXPORT_TYPE;

  if (exportType !== (habitual.tipoExpo ?? DEFAULT_EXPORT_TYPE)) {
    parts.push('--tipo-expo', String(exportType));
  }

  if (options.activity !== undefined) parts.push('--actividad', String(options.activity));

  if (input.voucherNumber !== undefined) parts.push('--numero', String(input.voucherNumber));
  // Completa (dd/mm/aaaa) desde el asistente: el comando pegado otro dia emite con la misma fecha.
  text('--fecha', input.voucherDate);

  // La descripcion va en el renglon: con `--item`, `--descripcion` no se usa.
  for (const item of itemsOf(input)) text('--item', itemArgument(item));
  if (habitual.codigoMoneda === undefined) {
    text('--moneda', input.currencyCode);
  } else if (!isSameCurrency(input.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE, habitual.codigoMoneda)) {
    text('--moneda', input.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE);
  }
  if (input.exchangeRate !== undefined) parts.push('--cm', formatArgentineAmountInput(input.exchangeRate));
  if (input.sameCurrency) parts.push('--misma-moneda');
  text(
    '--incoterm',
    input.incoterm?.trim().toUpperCase() === habitual.incoterm?.toUpperCase() ? undefined : input.incoterm,
  );
  text('--incoterms-desc', input.incotermDescription);
  // Siempre que se eligio: en una nota, sin el flag se hereda el idioma del asociado.
  if (input.language !== undefined) {
    if (input.language !== habitual.idioma) parts.push('--idioma', String(input.language));
  } else if (habitual.idioma !== undefined && habitual.idioma !== DEFAULT_EXPORT_LANGUAGE && !isExportNote(kind)) {
    parts.push('--idioma', String(DEFAULT_EXPORT_LANGUAGE));
  }
  for (const permit of input.permits ?? []) text('--permiso', permit);
  if (input.permitsExisting) parts.push('--permiso-existente');
  const paymentTerms = input.paymentTerms?.trim() || DEFAULT_EXPORT_PAYMENT_TERMS;

  if (paymentTerms !== (habitual.formaPago ?? DEFAULT_EXPORT_PAYMENT_TERMS)) {
    text('--forma-pago', paymentTerms);
  }
  text('--fecha-pago', input.paymentDate);
  text('--observaciones', input.observations);
  text('--obs-comerciales', input.commercialObservations);
  parts.push(...voucherEmailFlags(input));
  // Siempre explicito: si la config cambia de entorno, el comando pegado sigue emitiendo donde se armo.
  parts.push(`--${options.environment}`, '--emitir');

  return formatShellCommand(parts, options.platform);
}
