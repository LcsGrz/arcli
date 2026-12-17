import { type Command, Help } from 'commander';

import { CERTIFICATE_GUIDE_URL, DOCS_SITE_URL } from '../lib/links';
import type { VoucherFamily, VoucherShortcut } from '../modules/billing/billing.types';
import {
  discriminatesIva,
  getVoucherFamilyLetters,
  getVoucherKindByFamilyAndLetter,
  getVoucherKindByShortcut,
  VOUCHER_FAMILIES,
  VOUCHER_LETTERS,
} from '../modules/billing/voucher-kind-map';
import { CONFIG_LABELS, CONFIG_SECTIONS } from '../modules/config/config.sections';
import { BOOLEAN_CONFIG_KEYS, type ConfigPublicKey } from '../modules/config/config-key-table';
import {
  buildMinimalFamilyExample,
  buildMinimalShortcutExample,
  exportMinimalExample,
} from '../modules/examples/examples';
import {
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
  getExportVoucherKindByFamily,
  isExportNote,
} from '../modules/export/export.kinds';
import { CONFIG_FIELDS } from '../modules/interactive/config-fields';
import { resolveUpdateCommand } from '../modules/update-check/package-manager';
import { codeSpans, renderLogo, uiSymbol } from '../ui';

import { CLI_VERSION } from './version';
import { familyScope, shortcutScope, type VoucherScope } from './voucher-scope';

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
  'Con --revisar se revisa el comprobante, o el lote de --cargar, sin emitir nada: no va con --emitir, --previsualizar, --exportar-pdf ni --guardar-cliente.',
  'Una sola identidad del receptor: --cuit, --cuil, --dni o --consumidor-final.',
  'Un solo IVA receptor: --iva-receptor o un flag --ir-*.',
  'Un solo concepto: --concepto o uno entre --cs, --cp y --csp.',
  'Con servicios: --servicio-desde y --servicio-hasta para el período, y --vto para el vencimiento.',
  'Sin --fecha usa hoy. Lo que no pasás por flag sale del JSON de --cargar o de la config.',
  'Fechas: además de D/M/YYYY, hoy, ayer, +N y -N (días desde hoy). En desde y hasta (--sd/--sh, --pd/--ph) también mes-actual y mes-pasado: el día 1 en desde y el último día en hasta.',
];

/** Las reglas que dependen del comprobante; la lista de opciones ya muestra solo las que aplican. */
function createRules(scope: VoucherScope): string {
  const rules = [...CORE_RULES];

  if (scope.letters.some(discriminatesIva)) {
    rules.push(
      'IVA (A y B): --alicuota usa 21 por defecto, o la clave alícuota de la config. Para varias, repetí --alicuota TASA:MONTO con el IVA incluido; --monto pasa a ser opcional.',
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

/** Un bloque de la ayuda: el título y su cuerpo. También lo usa la de `arcli clientes`. */
export function section(title: string, body: string): string {
  return [title, body].join('\n');
}

export function compactList(values: readonly string[]): string {
  return values.map((value) => `  - ${value}`).join('\n');
}

/** Un atajo por letra (`-` si la familia no tiene esa letra); la E (exportacion, WSFEX) en factura y notas. */
function familyShortcuts(family: VoucherFamily): readonly string[] {
  const shortcuts = VOUCHER_LETTERS.map((letter) => getVoucherKindByFamilyAndLetter(family, letter)?.shortcut ?? '-');
  const exportKind = getExportVoucherKindByFamily(family);

  return exportKind ? [...shortcuts, exportKind.shortcut] : shortcuts;
}

/** Los atajos en una tabla familia × letra, en lugar de un renglón por atajo en la lista de comandos. */
function createProgramVoucherTable(): string {
  const width = Math.max(...VOUCHER_FAMILIES.map((family) => family.length)) + 2;
  const column = (value: string) => value.padEnd(7);
  const rows = VOUCHER_FAMILIES.map(
    (family) => `  ${family.padEnd(width)}${familyShortcuts(family).map(column).join('').trimEnd()}`,
  );

  return section(
    'Comprobantes (atajo por familia y letra)',
    [
      `  ${''.padEnd(width)}${['A', 'B', 'C', 'E'].map(column).join('').trimEnd()}`,
      ...rows,
      '  arcli fc ... es lo mismo que arcli factura c ...; cada uno tiene su ayuda: arcli fc --ayuda',
    ].join('\n'),
  );
}

function createProgramQuickStart(): string {
  return section(
    'Para empezar',
    compactList([
      'Revisá que esté todo listo: arcli config revisar',
      'Vista previa: arcli fc -m 300000 --cs --consumidor-final',
      'Emitir: agregá --emitir (sin el flag, en una terminal te pregunta). --produccion usa el entorno real.',
      'Paso a paso, sin flags: arcli (sin argumentos)',
      'Un comando se arma con el comprobante, --monto, el concepto (--cs, --cp, --csp), el receptor (--cuit, --dni o --consumidor-final) y su IVA (--ir-*).',
    ]),
  );
}

function createProgramMore(): string {
  return section(
    'Más ayuda',
    compactList([
      'Ejemplos listos para copiar: arcli ejemplos',
      'Autocompletado con Tab de comandos y flags: arcli completado instalar',
      'Ícono para abrir ARCLI con doble clic: arcli acceso-directo',
      'Para scripts, usá --json: la salida en texto puede cambiar.',
      `Documentación: ${DOCS_SITE_URL}`,
      `Repositorio: https://github.com/LcsGrz/arcli ${uiSymbol('separator')} Actualizar: ${resolveUpdateCommand()}`,
    ]),
  );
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
              `Letra E: ${exportMinimalExample(exportKind).replace(`arcli ${exportKind.shortcut} -m`, `arcli ${family} e --monto`)}`,
            ]
          : []),
        `Desde un JSON: arcli ${family} c --cargar ./voucher.json --json`,
      ]),
    ),
  ].join('\n');
}

const BOOLEAN_CONFIG_VALUES = 'true/false, si/no o 1/0';

/** Valores de las claves que el asistente no edita o que, siendo booleanas, aceptan mas formas que si/no. */
const CONFIG_VALUE_OVERRIDES: Partial<Record<ConfigPublicKey, string>> = {
  ...Object.fromEntries(BOOLEAN_CONFIG_KEYS.map((key) => [key, BOOLEAN_CONFIG_VALUES])),
  alicuota: 'general, reducida, incrementada, cero o el número: 0, 2.5, 5, 10.5, 21, 27; por defecto 21',
  consultarPadron: `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'asistente.comandoEquivalente': `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  'asistente.ofrecerGuardarCliente': `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
  copias: `${BOOLEAN_CONFIG_VALUES}; por defecto si`,
};

function describeConfigValues(key: ConfigPublicKey): string | undefined {
  const override = CONFIG_VALUE_OVERRIDES[key];

  if (override) {
    return override;
  }

  const field = CONFIG_FIELDS.find((candidate) => candidate.key === key);

  if (!field) {
    return undefined;
  }

  if (field.choices) {
    return field.choices.join(', ');
  }

  return field.path ? 'ruta' : field.hint;
}

/** Todas las claves publicas, por seccion, con su nombre y valores: sale de la misma tabla que `arcli config`. */
function createConfigKeysSection(): string {
  const lines = CONFIG_SECTIONS.flatMap((configSection) => [
    `  ${configSection.label}`,
    ...configSection.keys.map((key) => {
      const values = describeConfigValues(key);

      return `    - ${key}: ${CONFIG_LABELS[key]}${values ? ` (${values})` : ''}`;
    }),
  ]);

  return section(
    'Claves',
    [
      ...lines,
      '  Guardar: arcli config establecer <clave> <valor>. Borrar: arcli config eliminar <clave>.',
      '  Otra cuenta bancaria, sin borrar las guardadas: arcli config agregar cuenta <CBU> [ALIAS].',
    ].join('\n'),
  );
}

export function createConfigSetHelp(): string {
  return [
    '',
    createConfigKeysSection(),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config establecer puntoVenta 3',
        '  - arcli config establecer cuenta 0110599520000012345678 mi.alias.cbu',
        '  - Usar por defecto otra cuenta guardada: arcli config establecer cuenta nacion',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createConfigAddAccountHelp(): string {
  return [
    '',
    section(
      'Cómo funciona',
      [
        '  - Suma la cuenta a las guardadas; la primera queda predeterminada, y otra, con --predeterminada.',
        '  - El nombre sirve para elegirla: arcli config establecer cuenta <nombre> la usa por defecto, y --cuenta <nombre> en una factura FCE.',
        '  - Para borrar una: arcli config eliminar cuenta <nombre|CBU>.',
      ].join('\n'),
    ),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config agregar cuenta 0110599520000012345678 mi.alias.cbu --nombre nacion',
        '  - arcli config agregar cuenta 0170099220000067797370 --predeterminada',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createConfigHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Guardar valores por defecto para no repetir flags en cada corrida.',
        '  - Definir rutas de certificados y claves por entorno.',
        '  - Revisar si el entorno está listo antes de emitir.',
      ].join('\n'),
    ),
    '',
    section(
      'Casos comunes',
      [
        '  - Guardar valores por defecto para no repetir flags como puntoVenta, concepto o IVA receptor.',
        '  - Revisar si testing o producción tienen credenciales y contexto válidos.',
        '  - Entender por qué un comando pide datos que pensabas tener guardados.',
      ].join('\n'),
    ),
    '',
    section(
      'Comandos más usados',
      [
        '  - Ver config actual: arcli config',
        '  - Revisar entorno: arcli config revisar',
        '  - Ver ruta del archivo: arcli config ruta',
        '  - Guardar un valor por defecto: arcli config establecer puntoVenta 3',
        '  - Sacar el certificado de ARCA: arcli certificado generar --testing',
        '  - Guardar una credencial: arcli config establecer cert.testing /ruta/cert.crt',
      ].join('\n'),
    ),
    '',
    createConfigKeysSection(),
    '',
    section(
      'Ejemplos',
      [
        '  - arcli config establecer cuit 20333333334',
        '  - arcli config establecer entorno produccion',
        '  - arcli config establecer ivaReceptor consumidor-final',
        '  - arcli config establecer key.produccion /ruta/clave.key',
        '  - arcli config establecer ticketPath /ruta/tickets',
        '  - arcli config eliminar json',
      ].join('\n'),
    ),
    '',
    section(
      'Errores frecuentes',
      [
        '  - Faltan cert.testing o key.testing: corré `arcli config revisar`.',
        '  - Punto de venta no configurado: guardá puntoVenta o pasalo por flag.',
        '  - Emitir por defecto activado sin querer: revisá el valor de emitir.',
      ].join('\n'),
    ),
    '',
    section(
      '¿No tenés certificado todavía?',
      ['  - Guía paso a paso (testing y producción), con capturas de ARCA:', `    ${CERTIFICATE_GUIDE_URL}`].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createStorybookHelp(): string {
  return [
    '',
    section(
      'Escenas disponibles',
      [
        '  - arcli storybook',
        '  - arcli storybook --completo',
        '  - arcli storybook bordes',
        '  - arcli storybook certificados',
        '  - arcli storybook clientes',
        '  - arcli storybook colores',
        '  - arcli storybook componentes',
        '  - arcli storybook comprobantes',
        '  - arcli storybook configuracion',
        '  - arcli storybook consultas',
        '  - arcli storybook datos',
        '  - arcli storybook errores',
        '  - arcli storybook exportacion',
        '  - arcli storybook json',
      ].join('\n'),
    ),
    '',
    section(
      'Cómo se recorre',
      [
        // Las flechas del tema, como en la línea de teclas de la vista: en ARCLI_ASCII, `<>` y `arriba/abajo`.
        `  - En una terminal, sin escena, se ve una por vez: ${uiSymbol('keysSide')} pasan de una a otra,`,
        `    ${uiSymbol('keysMove')} recorren una alta, pgup/pgdn o espacio de a una pantalla,`,
        '    inicio/fin van a las puntas y q o esc salen.',
        '  - Con `--completo`, o si la salida va a un archivo o un pipe, van todas seguidas.',
      ].join('\n'),
    ),
    '',
    section(
      'Cuándo usarlo',
      [
        '  - Revisar la UI del CLI sin pegarle a ARCA.',
        '  - Probar escenas visuales mientras ajustás paneles, colores o contratos JSON.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createExamplesHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Mostrar ejemplos seguros y listos para copiar de todos los comprobantes soportados.',
        '  - Comparar la forma larga y la forma corta del mismo comando.',
        '  - Ver rápido qué cambia entre una variante mínima y una completa.',
      ].join('\n'),
    ),
    '',
    section(
      'Cómo leer la salida',
      [
        '  - Mínima: datos esenciales del comprobante.',
        '  - Completa: más campos explicitados para el mismo flujo.',
        '  - Larga: comando largo y flags descriptivos.',
        '  - Corta: atajos y alias prácticos.',
      ].join('\n'),
    ),
    '',
    section(
      'Seguridad',
      [
        '  - Todos los ejemplos usan --previsualizar para evitar emisiones reales por error.',
        '  - Si querés emitir, reemplazá --previsualizar por --emitir.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createFceObligationHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Saber si a un receptor le corresponde factura común o Factura de Crédito Electrónica (FCE).',
        '  - ARCA informa si está obligado a recibir FCE y desde qué monto.',
      ].join('\n'),
    ),
    '',
    section(
      'Ejemplos',
      ['  - arcli fce-obligado 30546689979', '  - arcli fce-obligado 30546689979 --fecha 15/10 --json'].join('\n'),
    ),
    '',
    section(
      'Requisitos',
      [
        '  - El certificado tiene que estar autorizado para el servicio wsfecred en ARCA.',
        '  - Para chequearlo en cada factura: arcli config establecer verificarFce true',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createPadronHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Ver razón social, domicilio fiscal, condición IVA, impuestos y actividad de un CUIT.',
        '  - Al facturar con --cuit, ARCLI usa el mismo dato para completar el IVA receptor si no pasás --ir.',
      ].join('\n'),
    ),
    '',
    section('Ejemplos', ['  - arcli padron 20201797064', '  - arcli padron 20201797064 --json'].join('\n')),
    '',
    section(
      'Requisitos',
      [
        '  - El certificado tiene que estar autorizado para el servicio ws_sr_constancia_inscripcion en ARCA.',
        '  - Para no consultarlo al facturar: arcli config establecer consultarPadron false',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createVoucherCheckHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Saber si un comprobante que recibiste existe en ARCA y coincide con lo que te entregaron.',
        'Con los datos del comprobante, o con --qr y la dirección que trae su QR.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli constatar fa 3-1234 --emisor 30709965812 -f 10/11/2026 -m 12.100 --cae 76463926585341 --cuit 20111111112',
        'arcli constatar fb 00003-00001234 --emisor 30709965812 -f 10/11 -m "1.500,50" --cae 76463926585341',
        'arcli constatar --qr "https://www.arca.gob.ar/fe/qr/?p=…" --json',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'El tipo es el atajo (fa, fb, fc, nca, fcea…) o el código de ARCA: también se constatan los que ARCLI no emite, como la A con leyenda "Operación sujeta a retención" (51).',
        'En clase A (también la A con leyenda) y en FCE (A, B y C) va --cuit con el CUIT del receptor. En B y C comunes, el documento del receptor solo si el importe supera $ 10.000.000.',
        'El importe coincide aunque difiera hasta $ 1 o un 0,01 %: ARCA tiene ese margen.',
        'Constatado: exit 0. No constatado (no existe o no coincide): exit 2, con el motivo de ARCA. Un error: exit 1.',
        'Lo que el tipo necesita (el receptor, una fecha desde 2013) se pide antes, también con --qr: si el QR no lo trae, constatá con los datos.',
        'Solo consulta: no emite ni modifica nada.',
      ]),
    ),
    '',
    section(
      'Requisitos',
      compactList([
        'Autorizar wscdc: el certificado tiene que estar autorizado para el servicio wscdc en ARCA, igual que wsfe.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createMonotributoHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver las 11 categorías del monotributo (A a K): hasta cuánto podés facturar por año y cuánto pagás por mes.',
        'Si tu CUIT es monotributista, tu categoría sale marcada (la lee una vez del padrón con tu certificado).',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli monotributo',
        'arcli monotributo --categoria E',
        'arcli monotributo --completa',
        'arcli monotributo --actualizar',
        'arcli monotributo --json',
      ]),
    ),
    '',
    section(
      'De dónde sale',
      compactList([
        'De la página de categorías de ARCA, sin certificado. ARCLI la guarda y la vuelve a leer con --actualizar.',
        'Sin conexión, o si la página cambió, usa la guardada o la tabla incluida en ARCLI.',
        'ARCA actualiza las categorías en febrero y agosto.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createVatBookHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Armar los dos archivos de ventas del Libro IVA Digital de un mes (comprobantes y alícuotas) con lo que ARCLI tiene guardado, sin ir a ARCA.',
        'Se suben en el Portal IVA con "Importar archivos", eligiendo "Moneda Original del Comprobante".',
        'Si falta algún comprobante del mes, no escribe nada y dice qué comando lo trae.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli libro-iva',
        'arcli libro-iva --periodo 11/2026',
        'arcli libro-iva --periodo 2026-11 --carpeta ~/Documentos',
        'arcli libro-iva --periodo 11/2026 --reemplazar',
        'arcli libro-iva --json',
      ]),
    ),
    '',
    section(
      'Qué no hace',
      compactList([
        'Compras, comprobantes anulados, tributos ni el libro de los sujetos exentos. Los monotributistas no presentan el Libro IVA.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createLocalDataHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver dónde guarda ARCLI tus comprobantes y clientes en esta computadora, cuánto ocupan y su última copia.',
        'Volver a una copia si la base se dañó o se perdió algo: la actual queda apartada, no se borra.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli datos',
        'arcli datos copias',
        'arcli datos copias --clientes',
        'arcli datos restaurar ultima',
        'arcli datos restaurar comprobantes-2026-11-26-120000.db --testing',
        'arcli datos restaurar ultima --reemplazar --json',
      ]),
    ),
    '',
    section(
      'Copias',
      compactList([
        'Una por día, la primera vez que ARCLI guarda algo, y otra antes de actualizar ARCLI. Quedan las últimas 7 diarias y 2 de antes de actualizar.',
        'La diaria se apaga con arcli config establecer copias no; la de antes de actualizar se hace igual.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createCompletionHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Completar con Tab comandos, flags y valores: arcli f<Tab>, arcli fc --ir<Tab>, arcli config establecer <Tab>.',
        'La lista sale de la versión instalada: después de actualizar ARCLI no hay que reinstalar nada.',
      ]),
    ),
    '',
    section(
      'Uso',
      compactList([
        'Instalar: arcli completado instalar (usa el shell de $SHELL; o arcli completado instalar zsh)',
        'Ver si está instalado: arcli completado',
        'Desinstalar: arcli completado desinstalar',
        'Ver el script sin instalarlo: arcli completado zsh',
        'Después de instalar, abrí una terminal nueva.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createVoucherQueryHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli ultimos fb                  últimas 15 facturas B del punto de venta configurado',
        '  - arcli ultimos nca --cantidad 25   últimas 25 notas de crédito A',
        '  - arcli consultar fb 14             detalle de la factura B número 14',
        '  - arcli consultar fb 14 --json      lo mismo, en JSON',
        '  - arcli consultar fb 14 --arca      en ARCA, aunque esté guardado en esta computadora',
        '  - arcli ultimos fe --pv 4           últimas facturas de exportación E del punto de venta 4',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - El tipo es el atajo del comprobante: fa, fb, fc, nca, ndb, fcea, fe, nce, etc. La E se consulta en WSFEX.',
        '  - Sin --pv usa el punto de venta de la config.',
        '  - En producción usa primero lo guardado en esta computadora; lo que no está lo pide a ARCA y lo guarda.',
        '  - Con --arca, o en testing, va siempre a ARCA (y guarda lo que trae).',
        '  - No emite nada.',
      ].join('\n'),
    ),
    '',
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
        `Con ítems, sin -m (el total es su suma): ${minimal.replace(/ -m \S+/, '')} --item ${item}`,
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

export function createProgramHelp(): string {
  return ['', createProgramVoucherTable(), '', createProgramQuickStart(), '', createProgramMore(), ''].join('\n');
}

/** Lo que commander escribe en ingles en la ayuda. */
const HELP_TITLES: Readonly<Record<string, string>> = {
  'Arguments:': 'Argumentos:',
  'Commands:': 'Comandos:',
  'Global Options:': 'Opciones globales:',
  'Options:': 'Opciones:',
  'Usage:': 'Uso:',
};

const HELP_TERMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\[options\]/g, '[opciones]'],
  [/\[command\]/g, '[comando]'],
];

function translateHelpTerms(text: string): string {
  return HELP_TERMS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

const defaultHelp = new Help();

export function configureSpanishHelp(command: Command): void {
  // Si commander deja los colores de esta ayuda (los saca sin terminal o con NO_COLOR), y a donde va: stderr si se
  // muestra por un error. Se decide en `prepareContext`, justo antes de armarla.
  let output: { readonly colors: boolean; readonly target: 'stderr' | 'stdout' } = { colors: false, target: 'stdout' };

  command.configureHelp({
    commandUsage: (cmd) => translateHelpTerms(defaultHelp.commandUsage(cmd)),
    prepareContext(context) {
      defaultHelp.prepareContext.call(this, context);
      output = { colors: context.outputHasColors === true, target: context.error === true ? 'stderr' : 'stdout' };
    },
    // Los comandos entre backticks de las descripciones (opciones, argumentos, subcomandos), con su color.
    styleDescriptionText: (text) => (output.colors ? codeSpans(text, output.target) : text),
    styleTitle: (title) => HELP_TITLES[title] ?? title,
    subcommandTerm: (cmd) => translateHelpTerms(defaultHelp.subcommandTerm(cmd)),
  });
  command.helpCommand(false);
  command.helpOption('--ayuda', 'mostrar ayuda');
  command.showHelpAfterError('(usá `ayuda` para ver ejemplos y opciones)');
}

export function createProgramHeader(): string {
  return `\n\n${renderLogo(CLI_VERSION)}\n\n`;
}
