import { toArgentineCalendarDate } from '../../lib/dates/arca-date';
import { sectionHeading } from '../../ui/components';
import { badge, renderLogo, toneText } from '../../ui/primitives';
import {
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
  getExportVoucherKindByFamily,
  isExportNote,
} from '../catalog/export-kinds';
import type { VoucherFamily, VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { isNote, VOUCHER_FAMILIES, VOUCHER_KIND_MAP, VOUCHER_SHORTCUTS } from '../catalog/voucher-kind-map';

const ISSUER_HINT =
  'Estos ejemplos asumen que ya resolviste CUIT emisor, credenciales y, en la versión mínima, también punto de venta por config.';

function resolveAmount(definition: VoucherKindDefinition): number {
  if (definition.letter === 'a') {
    return 1;
  }

  if (definition.letter === 'b') {
    return 15000;
  }

  return 300000;
}

/**
 * La A va a un CUIT (10013) y la FCE tambien, en cualquier letra (10015): la B, a un exento, porque no admite
 * responsable inscripto. El resto, a consumidor final.
 */
function resolveIdentityLong(definition: VoucherKindDefinition): string[] {
  if (definition.letter === 'a' || (definition.isElectronicCredit && definition.letter === 'c')) {
    return ['--cuit 20168598204', '--iva-receptor responsable-inscripto'];
  }

  if (definition.isElectronicCredit) {
    return ['--cuit 20168598204', '--iva-receptor sujeto-exento'];
  }

  return ['--consumidor-final', '--iva-receptor consumidor-final'];
}

function resolveIdentityShort(definition: VoucherKindDefinition): string[] {
  if (definition.letter === 'a' || (definition.isElectronicCredit && definition.letter === 'c')) {
    return ['--cuit 20168598204', '--ir-ri'];
  }

  if (definition.isElectronicCredit) {
    return ['--cuit 20168598204', '--ir-se'];
  }

  return ['--cfinal', '--ir-cf'];
}

/** Una nota asocia una factura de su misma letra y categoria: `nca` -> `fa`, `ndeb` -> `fceb`. */
function resolveAssociatedShortcut(definition: VoucherKindDefinition): string {
  return `${definition.isElectronicCredit ? 'fce' : 'f'}${definition.letter}`;
}

const EXAMPLE_CBU = '0110599520000012345678';

/** En NC/ND FCE el asociado tiene que ser del CUIT emisor: `--acuit` se omite y se toma de la config. */
function resolveAssociatedFlags(definition: VoucherKindDefinition, form: 'long' | 'short'): string[] {
  if (!isNote(definition)) {
    return [];
  }

  return [
    `--ac ${resolveAssociatedShortcut(definition)}`,
    form === 'long' ? '--asociado-punto-venta 3' : '--apv 3',
    '--ar 120',
    ...(definition.isElectronicCredit ? [] : ['--acuit 20333333334']),
  ];
}

interface ExampleDates {
  readonly associated: string;
  readonly billing: string;
  readonly paymentDue: string;
  readonly serviceEnd: string;
  readonly serviceStart: string;
}

function formatExampleDate(value: Date): string {
  const day = String(value.getDate()).padStart(2, '0');
  const month = String(value.getMonth() + 1).padStart(2, '0');

  return `${day}-${month}-${value.getFullYear()}`;
}

// Fechas relativas a hoy para que los ejemplos queden dentro de la ventana que acepta ARCA.
function resolveExampleDates(now: Date): ExampleDates {
  const argentineToday = toArgentineCalendarDate(now);
  // Fecha local armada con el dia argentino: las cuentas y el formato siguen en local.
  const today = new Date(argentineToday.year, argentineToday.month - 1, argentineToday.day);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const paymentDue = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 10);

  return {
    associated: formatExampleDate(monthStart),
    billing: formatExampleDate(today),
    paymentDue: formatExampleDate(paymentDue),
    serviceEnd: formatExampleDate(today),
    serviceStart: formatExampleDate(monthStart),
  };
}

function isElectronicCreditNote(definition: VoucherKindDefinition): boolean {
  return definition.isElectronicCredit && isNote(definition);
}

function resolveElectronicCreditFlags(
  definition: VoucherKindDefinition,
  dates: ExampleDates,
  variant: 'full' | 'minimal',
): string[] {
  if (!definition.isElectronicCredit) {
    return [];
  }

  if (isElectronicCreditNote(definition)) {
    return [`--afecha ${dates.associated}`];
  }

  return variant === 'full' ? [`--cbu ${EXAMPLE_CBU}`, '--transferencia sca'] : [`--cbu ${EXAMPLE_CBU}`];
}

function buildMinimalLong(definition: VoucherKindDefinition, dates: ExampleDates): string {
  const command = [
    `arcli ${definition.family} ${definition.letter}`,
    `--monto ${resolveAmount(definition)}`,
    '--concepto servicios',
  ];
  command.push(...resolveIdentityLong(definition));

  command.push(...resolveAssociatedFlags(definition, 'long'));

  command.push(...resolveElectronicCreditFlags(definition, dates, 'minimal'));

  return command.join(' ');
}

function buildMinimalShort(definition: VoucherKindDefinition, dates: ExampleDates): string {
  const command = [`arcli ${definition.shortcut}`, `-m ${resolveAmount(definition)}`, '--cs'];
  command.push(...resolveIdentityShort(definition));

  command.push(...resolveAssociatedFlags(definition, 'short'));

  command.push(...resolveElectronicCreditFlags(definition, dates, 'minimal'));

  return command.join(' ');
}

function buildFullLong(definition: VoucherKindDefinition, dates: ExampleDates): string {
  const command = [
    `arcli ${definition.family} ${definition.letter}`,
    `--monto ${resolveAmount(definition)}`,
    '--concepto servicios',
    '--punto-venta 3',
    `--fecha ${dates.billing}`,
    '--moneda PES',
    '--cotizacion-moneda 1',
    `--servicio-desde ${dates.serviceStart}`,
    `--servicio-hasta ${dates.serviceEnd}`,
  ];

  if (!isElectronicCreditNote(definition)) {
    command.push(`--vencimiento ${dates.paymentDue}`);
  }

  command.push(...resolveIdentityLong(definition));

  command.push(...resolveAssociatedFlags(definition, 'long'));

  command.push(...resolveElectronicCreditFlags(definition, dates, 'full'), '--previsualizar');

  return command.join(' ');
}

function buildFullShort(definition: VoucherKindDefinition, dates: ExampleDates): string {
  const command = [
    `arcli ${definition.shortcut}`,
    `-m ${resolveAmount(definition)}`,
    '--cs',
    '--pv 3',
    `-f ${dates.billing}`,
    '--mda PES',
    '--cm 1',
    `--sd ${dates.serviceStart}`,
    `--sh ${dates.serviceEnd}`,
  ];

  if (!isElectronicCreditNote(definition)) {
    command.push(`--vto ${dates.paymentDue}`);
  }

  command.push(...resolveIdentityShort(definition));

  command.push(...resolveAssociatedFlags(definition, 'short'));

  command.push(...resolveElectronicCreditFlags(definition, dates, 'full'), '--previsualizar');

  return command.join(' ');
}

function formatVoucherExample(definition: VoucherKindDefinition, dates: ExampleDates): string {
  return [
    sectionHeading(definition.displayName),
    '',
    `${badge('MÍNIMA LARGA', 'info')}`,
    `${buildMinimalLong(definition, dates)} --previsualizar`,
    '',
    `${badge('MÍNIMA CORTA', 'success')}`,
    `${buildMinimalShort(definition, dates)} --previsualizar`,
    '',
    `${badge('COMPLETA LARGA', 'warning')}`,
    `${buildFullLong(definition, dates)}`,
    '',
    `${badge('COMPLETA CORTA', 'info')}`,
    `${buildFullShort(definition, dates)}`,
  ].join('\n');
}

function renderFamilyExamples(family: VoucherFamily, dates: ExampleDates): string {
  return VOUCHER_SHORTCUTS.map((shortcut) => VOUCHER_KIND_MAP[shortcut])
    .filter((definition) => definition.family === family)
    .map((definition) => formatVoucherExample(definition, dates))
    .join('\n\n\n');
}

const EXPORT_CLIENT = '--receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212';

/**
 * El total de la E sale de los ítems: `--monto` está deprecado y se saca en la 3.0.0, asi que los ejemplos no lo usan.
 */
const EXPORT_ITEM = '--item "Servicios de consultoría|1|1500"';

const EXPORT_NOTE_ITEM = '--item "Ajuste de precio|1|500"';

/** El comando minimo de la factura E por shortcut, sin modo de ejecucion. Lo usa tambien la ayuda de `fe`. */
const EXPORT_MINIMAL_EXAMPLE = `arcli ${EXPORT_VOUCHER_KIND.shortcut} ${EXPORT_ITEM} ${EXPORT_CLIENT} --actividad 620100`;

/** La nota E toma el cliente, el destino y la moneda de la factura E que ajusta: alcanza con `--ar`. */
const EXPORT_NOTE_ASSOCIATED = '--ar 1';

/** El comando minimo de una E por shortcut, sin modo de ejecucion. Lo usa tambien la ayuda de `fe`, `nde` y `nce`. */
export function exportMinimalExample(kind: ExportVoucherKind): string {
  return isExportNote(kind)
    ? `arcli ${kind.shortcut} ${EXPORT_NOTE_ITEM} ${EXPORT_NOTE_ASSOCIATED}`
    : EXPORT_MINIMAL_EXAMPLE;
}

/** Las notas E: el asociado alcanza para el minimo; el completo suma items, punto de venta y tipo del asociado. */
function formatExportNoteExample(kind: ExportVoucherKind): string {
  const { family, letter, shortcut } = kind;
  const fullFlags = [
    '--apv 3',
    '--item "001|Ajuste de precio|1|500|unidades"',
    '--obs-comerciales "Orden de compra 778"',
  ];

  return [
    sectionHeading(kind.displayName),
    '',
    `${badge('MÍNIMA LARGA', 'info')}`,
    `arcli ${family} ${letter} ${EXPORT_NOTE_ITEM} ${EXPORT_NOTE_ASSOCIATED} --previsualizar`,
    '',
    `${badge('MÍNIMA CORTA', 'success')}`,
    `${exportMinimalExample(kind)} --previsualizar`,
    '',
    `${badge('COMPLETA LARGA', 'warning')}`,
    `arcli ${family} ${letter} ${EXPORT_NOTE_ASSOCIATED} --ac fe ${fullFlags.join(' ')} --previsualizar`,
    '',
    `${badge('COMPLETA CORTA', 'info')}`,
    `arcli ${shortcut} ${EXPORT_NOTE_ASSOCIATED} --ac fe ${fullFlags.join(' ')} --previsualizar`,
  ].join('\n');
}

/** La E no comparte flags de receptor ni de IVA con A, B y C: sus ejemplos se arman aparte. */
function formatExportExample(dates: ExampleDates): string {
  const { family, letter, shortcut } = EXPORT_VOUCHER_KIND;
  const fullFlags = [
    '--id-impositivo "12-3456789"',
    '--tipo-expo 2',
    '--item "001|Servicios de consultoría|10|150|unidades"',
    // Relativa a hoy, como el vencimiento de A, B y C: una fija queda antes del comprobante medio año (ARCA 1674).
    `--fecha-pago ${dates.paymentDue}`,
    '--forma-pago "Transferencia Internacional"',
    '--obs-comerciales "Orden de compra 778"',
  ];

  return [
    sectionHeading(EXPORT_VOUCHER_KIND.displayName),
    '',
    `${badge('MÍNIMA LARGA', 'info')}`,
    `arcli ${family} ${letter} ${EXPORT_ITEM} ${EXPORT_CLIENT} --actividad 620100 --previsualizar`,
    '',
    `${badge('MÍNIMA CORTA', 'success')}`,
    `${EXPORT_MINIMAL_EXAMPLE} --previsualizar`,
    '',
    `${badge('COMPLETA LARGA', 'warning')}`,
    `arcli ${family} ${letter} ${EXPORT_CLIENT} --actividad 620100 ${fullFlags.join(' ')} --moneda USD --misma-moneda --previsualizar`,
    '',
    `${badge('COMPLETA CORTA', 'info')}`,
    `arcli ${shortcut} ${EXPORT_CLIENT} --actividad 620100 ${fullFlags.join(' ')} --mda USD --misma-moneda --previsualizar`,
  ].join('\n');
}

function exportFamilyExample(family: string, dates: ExampleDates): string[] {
  const kind = getExportVoucherKindByFamily(family);

  if (!kind) {
    return [];
  }

  return ['', '', isExportNote(kind) ? formatExportNoteExample(kind) : formatExportExample(dates)];
}

/** El comando minimo por shortcut (`arcli nca -m 1 --cs ...`), sin modo de ejecucion. Lo usa tambien la ayuda. */
export function buildMinimalShortcutExample(definition: VoucherKindDefinition, today = new Date()): string {
  return buildMinimalShort(definition, resolveExampleDates(today));
}

/** El comando minimo por familia y letra (`arcli nota-credito a --monto 1 ...`), sin modo de ejecucion. */
export function buildMinimalFamilyExample(definition: VoucherKindDefinition, today = new Date()): string {
  return buildMinimalLong(definition, resolveExampleDates(today));
}

export function renderExamples(today = new Date(), version?: string): string {
  const dates = resolveExampleDates(today);

  return [
    renderLogo(version),
    '',
    `${badge('MÍNIMA', 'info')} datos esenciales`,
    `${badge('COMPLETA', 'warning')} más campos explicitados`,
    `${badge('LARGA', 'success')} comando largo`,
    `${badge('CORTA', 'info')} atajos y alias`,
    '',
    toneText('SEGURIDAD', 'warning'),
    'Todos usan --previsualizar para evitar emisiones reales por error.',
    'Si querés emitir de verdad, reemplazá --previsualizar por --emitir.',
    'Para emitir en producción necesitás --produccion junto con --emitir.',
    'Para guardar el PDF con el QR, agregá --exportar-pdf al emitir (ver docs/pdf.md).',
    '',
    ISSUER_HINT,
    '',
    ...VOUCHER_FAMILIES.flatMap((family) => [
      renderFamilyExamples(family, dates),
      ...exportFamilyExample(family, dates),
      '',
    ]),
    '',
  ].join('\n');
}
