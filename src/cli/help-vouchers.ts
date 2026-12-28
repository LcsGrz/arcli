import {
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
  getExportVoucherKindByFamily,
  isExportNote,
} from '../modules/catalog/export-kinds';
import type { VoucherFamily, VoucherShortcut } from '../modules/catalog/voucher-kind.types';
import {
  discriminatesIva,
  getVoucherFamilyLetters,
  getVoucherKindByFamilyAndLetter,
  getVoucherKindByShortcut,
  VOUCHER_LETTERS,
} from '../modules/catalog/voucher-kind-map';
import {
  buildMinimalFamilyExample,
  buildMinimalShortcutExample,
  exportMinimalExample,
} from '../modules/examples/examples';

import { compactList, section } from './help-format';
import { familyScope, shortcutScope, type VoucherScope } from './voucher-scope';

/*
 * La ayuda de los comprobantes: atajos (`arcli fc`), familias (`arcli factura`) y exportación (`arcli fe`).
 */

const FAMILY_LABELS: Record<VoucherFamily, string> = {
  factura: 'Factura',
  'factura-credito-electronica': 'Factura de crédito electrónica',
  'nota-credito': 'Nota de crédito',
  'nota-credito-electronica': 'Nota de crédito electrónica',
  'nota-debito': 'Nota de débito',
  'nota-debito-electronica': 'Nota de débito electrónica',
  recibo: 'Recibo',
};

/** Lo que vale para cualquier comprobante. */
const CORE_RULES = [
  'Usá --emitir o --previsualizar, no los dos.',
  'Con --revisar se revisa el comprobante, o el lote de --cargar, sin emitir nada: no va con --emitir, --previsualizar, --exportar-pdf, --email, --guardar-cliente, --dejar-pendiente ni --programar.',
  'Con --programar <fecha> queda aprobado para ese día y no se emite ahora: sale solo con arcli programadas activar, o al correr arcli programadas correr. Con --email, ese día se manda con su PDF. No va con --fecha, --exportar-pdf sin --email, --guardar-cliente ni un lote, y en moneda extranjera necesita la cotización escrita, salvo con --repetir, con --misma-moneda o en una E de servicios: ahí va la oficial de ese día.',
  'Con --email el PDF se genera siempre: no va con --sin-pdf. Se manda solo si ARCA dio el CAE, desde la cuenta de arcli email configurar.',
  'Una sola identidad del receptor: --cuit, --cuil, --dni, --pasaporte o --consumidor-final.',
  'Un solo IVA receptor: --iva-receptor o un flag --ir-*.',
  'Un solo concepto: --concepto o uno entre --cs, --cp y --csp.',
  'Con servicios: --servicio-desde y --servicio-hasta para el período, y --vto para el vencimiento.',
  'Sin --fecha usa hoy. Lo que no pasás por flag sale del JSON de --cargar o de la config.',
  'Fechas: además de D/M/YYYY, hoy, ayer, mañana, +N y -N (días desde hoy). En desde y hasta (--sd/--sh, --pd/--ph) también mes-actual y mes-pasado: el día 1 en desde y el último día en hasta.',
];

/** Las reglas que dependen del comprobante; la lista de opciones ya muestra solo las que aplican. */
function createRules(scope: VoucherScope): string {
  const withIva = scope.letters.some(discriminatesIva);
  const rules = [
    ...CORE_RULES,
    `Con --item (repetible) en lugar de --monto, el PDF detalla cada renglón y el total es la suma.${withIva ? ' En A y B, el precio va con IVA incluido.' : ''}`,
  ];

  if (withIva) {
    rules.push(
      'IVA (A y B): --alicuota usa 21 por defecto, o la clave alícuota de la config. Para varias, repetí --alicuota TASA:MONTO con el IVA incluido; --monto pasa a ser opcional. Con --item va una sola alícuota, sin --exento ni --nogravado.',
    );
  }

  if (!scope.isNote) {
    rules.push(
      'Con --programar y --repetir mensual sale todos los meses, con las fechas de cada uno, hasta que lo canceles. En moneda extranjera cada mes va la cotización oficial de ARCA: no va con --cotizacion-moneda.',
    );
  }

  if (scope.isNote) {
    rules.push(
      scope.isElectronicCredit
        ? 'Asociado: la factura FCE con --ac o --at y --ar, y --apv si es de otro punto de venta (la fecha sale de ARCA si falta --afecha); --acuit toma tu CUIT. Con --anulacion, anula un comprobante que rechazó el comprador: la NC asocia la factura o una ND FCE, y la ND una NC FCE.'
        : 'Asociado: la factura, el recibo u otra nota de la misma letra con --ac o --at y --ar, más --apv si es de otro punto de venta y --acuit si es de otro CUIT, o un período con --periodo-desde y --periodo-hasta.',
    );
  } else if (scope.isElectronicCredit) {
    rules.push(
      'FCE: necesita CBU (--cbu, --cuenta, la cuenta habitual de --cliente o la predeterminada de la config); --transferencia es sca por defecto.',
    );
  }

  return section('Reglas', compactList(rules));
}

/** Un atajo por letra (`-` si la familia no tiene esa letra); la E (exportacion, WSFEX) en factura y notas. */
export function familyShortcuts(family: VoucherFamily): readonly string[] {
  const shortcuts = VOUCHER_LETTERS.map((letter) => getVoucherKindByFamilyAndLetter(family, letter)?.shortcut ?? '-');
  const exportKind = getExportVoucherKindByFamily(family);

  return exportKind ? [...shortcuts, exportKind.shortcut] : shortcuts;
}

function createShortcutSummary(shortcut: VoucherShortcut): string {
  const definition = getVoucherKindByShortcut(shortcut);

  if (!definition) {
    return '';
  }

  const minimal = buildMinimalShortcutExample(definition);

  return [
    section(
      'Comprobante',
      compactList([
        `${definition.displayName}, tipo ARCA ${definition.arcaType}. Es lo mismo que arcli ${definition.family} ${definition.letter}.`,
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        `Vista previa: ${minimal}`,
        `Emitir: ${minimal} --emitir`,
        `Desde un JSON: arcli ${shortcut} --cargar ./voucher.json --json`,
        'Más ejemplos: arcli ejemplos',
      ]),
    ),
  ].join('\n');
}

function createFamilySummary(family: VoucherFamily): string {
  const [a, b, c] = familyShortcuts(family);
  const exportKind = getExportVoucherKindByFamily(family);
  const summary = exportKind
    ? `${FAMILY_LABELS[family]}, letras A, B, C y E (exportación): arcli ${family} <a|b|c|e>. Atajos: ${a}, ${b}, ${c} y ${exportKind.shortcut}. Los flags que no aplican a la letra se saltean con un aviso.`
    : getVoucherFamilyLetters(family).length === 1
      ? `${FAMILY_LABELS[family]}, solo letra C: arcli ${family} c. Atajo: ${c}.`
      : `${FAMILY_LABELS[family]}, letras A, B y C: arcli ${family} <a|b|c>. Atajos: ${a}, ${b} y ${c}.`;

  return [
    section('Familia', compactList([summary])),
    '',
    section(
      'Ejemplos',
      compactList([
        ...VOUCHER_LETTERS.flatMap((letter) => {
          const definition = getVoucherKindByFamilyAndLetter(family, letter);

          return definition ? [`Letra ${letter.toUpperCase()}: ${buildMinimalFamilyExample(definition)}`] : [];
        }),
        ...(exportKind
          ? [
              `Letra E: ${exportMinimalExample(exportKind).replace(`arcli ${exportKind.shortcut} `, `arcli ${family} e `)}`,
            ]
          : []),
        `Desde un JSON: arcli ${family} c --cargar ./voucher.json --json`,
      ]),
    ),
  ].join('\n');
}

export function createShortcutHelp(shortcut: VoucherShortcut): string {
  const definition = getVoucherKindByShortcut(shortcut);

  if (!definition) {
    return '';
  }

  return ['', createShortcutSummary(shortcut), '', createRules(shortcutScope(definition)), ''].join('\n');
}

/** Lo que cambia entre la factura y las notas E. */
function exportVoucherRules(kind: ExportVoucherKind): string[] {
  if (!isExportNote(kind)) {
    return [
      'Sin flags sale de servicios (--tipo-expo 2), en dólares (USD) y con forma de pago "Transferencia Internacional".',
      'La actividad sale de --actividad o de exportacion.actividad en la config.',
    ];
  }

  return [
    'Ajusta una factura E ya emitida: --ar es su número y --apv su punto de venta (por defecto, el de la nota). Para ajustar otra nota E, --ac nde o --ac nce.',
    'Cliente, destino, tipo de exportación, moneda, cotización y actividad salen del comprobante asociado; un flag los reemplaza.',
    'En servicios (--tipo-expo 2) ARCA exige el mismo destino, moneda y cotización que el asociado.',
    'No lleva fecha de pago, --misma-moneda ni --permiso-existente. En bienes (--tipo-expo 1), los permisos de embarque son opcionales: van con --permiso.',
  ];
}

/** Ayuda de `arcli fe`, `nde` y `nce`: la E no tiene concepto, IVA ni receptor argentino, asi que no usa las reglas de A, B y C. */
export function createExportShortcutHelp(kind: ExportVoucherKind = EXPORT_VOUCHER_KIND): string {
  const { arcaType, displayName, family, letter, shortcut } = kind;
  const minimal = exportMinimalExample(kind);
  const file = isExportNote(kind) ? `./${shortcut}.json` : './factura-e.json';
  const item = isExportNote(kind) ? '"001|Ajuste de precio|1|500|unidades"' : '"001|Consultoría|10|150|unidades"';

  return [
    '',
    section(
      'Comprobante',
      compactList([
        `${displayName}, tipo ARCA ${arcaType}, por WSFEX. Es lo mismo que arcli ${family} ${letter}.`,
        ...exportVoucherRules(kind),
        `Sin --numero toma el siguiente al último de ARCA en el punto de venta. Para verlos: arcli ultimos ${shortcut}.`,
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        `Vista previa: ${minimal}`,
        `Emitir: ${minimal} --emitir`,
        `Con código y unidad (el total es la suma de los ítems): ${minimal.replace(/--item "[^"]*"/, `--item ${item}`)}`,
        `Desde un JSON: arcli ${shortcut} --cargar ${file} --json`,
        'Más ejemplos: arcli ejemplos',
      ]),
    ),
    '',
  ].join('\n');
}

export function createFamilyHelp(family: VoucherFamily): string {
  return ['', createFamilySummary(family), '', createRules(familyScope(family)), ''].join('\n');
}
