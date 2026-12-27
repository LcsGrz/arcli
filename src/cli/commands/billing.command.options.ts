import { type Command, Option } from 'commander';

import { CUIT_LENGTH_REASON } from '../../lib/identity/cuit';
import { DNI_LENGTH_REASON, parseDniNumber } from '../../lib/identity/dni';
import { EXCHANGE_RATE_DECIMALS } from '../../lib/numbers/argentine-amount';
import { discriminatesIva } from '../../modules/catalog/voucher-kind-map';
import { registerGlobalOptions } from '../global-options';
import { parseItemArgument } from '../item-option';
import {
  amountOption,
  cuitOption,
  documentNumberOption,
  integerOption,
  passportOption,
  pathOption,
  repeatable,
} from '../option-parsers';
import type { VoucherScope } from '../voucher-scope';

import { collectEmails, EMAIL_FLAG_DESCRIPTION, EMAIL_SUBJECT_FLAG_DESCRIPTION } from './email-flags';
import { LEAVE_PENDING_FLAG, LEAVE_PENDING_FLAG_DESCRIPTION } from './leave-pending-flag';
import { REVIEW_FLAG, REVIEW_FLAG_DESCRIPTION } from './review-flag';
import { REPEAT_FLAG, REPEAT_FLAG_DESCRIPTION, SCHEDULE_FLAG, SCHEDULE_FLAG_DESCRIPTION } from './schedule-flag.texts';

/**
 * `--iva-receptor`, `--ir` y los `--ir-*`: los de la emisión y los de `arcli clientes`. Se leen con
 * `resolveIvaReceptorFlags`.
 */
export function registerIvaReceptorOptions(command: Command, description: string): Command {
  return command
    .option('--iva-receptor <tipo>', description)
    .option('--ir <tipo>', 'alias de --iva-receptor')
    .option('--ir-ce', 'IVA receptor: cliente del exterior')
    .option('--ir-cf', 'IVA receptor: consumidor final')
    .option('--ir-il', 'IVA receptor: IVA liberado')
    .option('--ir-ina', 'IVA receptor: IVA no alcanzado')
    .option('--ir-ms', 'IVA receptor: monotributista social')
    .option('--ir-mtip', 'IVA receptor: monotributo trabajador independiente promovido')
    .option('--ir-pe', 'IVA receptor: proveedor del exterior')
    .option('--ir-ri', 'IVA receptor: responsable inscripto')
    .option('--ir-rm', 'IVA receptor: responsable monotributo')
    .option('--ir-se', 'IVA receptor: sujeto exento')
    .option('--ir-snc', 'IVA receptor: sujeto no categorizado');
}

export function registerBillingOptions(command: Command): void {
  command
    .option(
      '-m, --monto <numero>',
      'importe total del comprobante, por ejemplo 15000 o "1.500,50"',
      amountOption('--monto'),
    )
    .option(
      '--item <partes>',
      'ítem para el detalle del PDF, en lugar de --monto: "codigo|descripcion|cantidad|precio|unidad" (código y unidad opcionales), o uno guardado con arcli items: "@item|cantidad" (y "|precio" para usar otro). En A y B, el precio va con IVA incluido. Repetible; el total es la suma',
      repeatable(parseItemArgument),
    )
    .option(
      '--alicuota <tasa>',
      'alícuota de IVA para A y B: general (21), reducida (10.5), incrementada (27), cero (0), 5 o 2.5. Repetible como TASA:MONTO para varias alícuotas',
      (value: string, previous: string[] | undefined) => [...(previous ?? []), value],
    )
    .option('--exento <numero>', 'parte exenta del monto total (A y B)', amountOption('--exento'))
    // No puede llamarse --no-gravado: commander interpreta --no-* como negacion de un flag booleano.
    .option('--nogravado <numero>', 'parte no gravada del monto total (A y B)', amountOption('--nogravado'))
    .option(
      '-d, --dia <numero>',
      'deprecado, usá --vencimiento o --vto: vence el próximo día con ese número',
      integerOption('--dia'),
    )
    .option('--punto-venta <numero>', 'punto de venta (alias: --pv)', integerOption('--punto-venta'))
    .option('--pv <numero>', 'alias de --punto-venta', integerOption('--pv'))
    .option(
      '--cargar <ruta>',
      'cargar datos base desde un archivo JSON o, en facturas A, B y C, una planilla CSV',
      pathOption,
    )
    .option(
      '-f, --fecha <fecha>',
      'fecha del comprobante; acepta D, D/M, D/M/YY o D/M/YYYY con - o /, hoy, ayer, mañana, +N o -N (días desde hoy)',
    )
    .option('-c, --concepto <tipo>', 'productos, servicios o productos y servicios (alias: --cs, --cp, --csp)')
    .option('--cs', 'usar concepto servicios')
    .option('--cp', 'usar concepto productos')
    .option('--csp', 'usar concepto productos y servicios')
    .option(
      '--moneda <codigo>',
      'moneda: código ISO (ARS, USD, EUR, UYU, etc.) o de ARCA (PES, DOL, 060, etc.) (alias: --mda)',
    )
    .option('--mda <codigo>', 'alias de --moneda')
    .option('--cm <numero>', 'alias de --cotizacion-moneda', amountOption('--cm', EXCHANGE_RATE_DECIMALS))
    .option(
      '--cotizacion-moneda <numero>',
      'cotización de la moneda, por ejemplo "1.452,50" (alias: --cm)',
      amountOption('--cotizacion-moneda', EXCHANGE_RATE_DECIMALS),
    )
    .option('--misma-moneda', 'el pago se cancela en la misma moneda extranjera; usa la cotización oficial de ARCA')
    .option(
      '--cliente <alias|documento>',
      'facturar a un cliente guardado (arcli clientes) por alias, documento o id: completa documento, condición de IVA, nombre y domicilio del receptor',
    )
    .option(
      '--guardar-cliente [alias]',
      'después de emitir con CAE, guardar el receptor como cliente (arcli clientes), con alias opcional; va al final o como --guardar-cliente=acme',
    )
    .option('--cuit <numero>', 'usar CUIT del receptor', documentNumberOption('--cuit', CUIT_LENGTH_REASON))
    .option('--cuil <numero>', 'usar CUIL del receptor', documentNumberOption('--cuil', CUIT_LENGTH_REASON))
    .option('--dni <numero>', 'usar DNI del receptor', documentNumberOption('--dni', DNI_LENGTH_REASON, parseDniNumber))
    .option('--pasaporte <numero>', 'usar pasaporte del receptor, solo los números', passportOption('--pasaporte'))
    .option('--consumidor-final', 'usar consumidor final con documento 0 (alias: --cfinal)')
    .option('--cfinal', 'alias de --consumidor-final');
  registerIvaReceptorOptions(
    command,
    'condición IVA del receptor; con --cuit, sin este flag, se toma del padrón (alias: --ir)',
  );
  command
    .option('--sd <fecha>', 'alias de --servicio-desde')
    .option(
      '--servicio-desde <fecha>',
      'fecha de inicio de servicio; también hoy, ayer, mañana, +N, -N, mes-actual o mes-pasado (el día 1) (alias: --sd)',
    )
    .option('--sh <fecha>', 'alias de --servicio-hasta')
    .option(
      '--servicio-hasta <fecha>',
      'fecha de fin de servicio; también hoy, ayer, mañana, +N, -N, mes-actual o mes-pasado (el último día) (alias: --sh)',
    )
    .option(
      '--vencimiento <fecha>',
      'fecha de vencimiento del pago; por defecto el fin del servicio; también hoy, ayer, mañana, +N o -N (alias: --vto)',
    )
    .option('--vto <fecha>', 'alias de --vencimiento')
    .option('--at <numero>', 'tipo ARCA del comprobante asociado', integerOption('--at'))
    .option(
      '--apv <numero>',
      'punto de venta del comprobante asociado; por defecto el de la nota (alias: --asociado-punto-venta)',
      integerOption('--apv'),
    )
    .option(
      '--asociado-punto-venta <numero>',
      'punto de venta del comprobante asociado',
      integerOption('--asociado-punto-venta'),
    )
    .option('--ar <numero>', 'número del comprobante asociado', integerOption('--ar'))
    .option('--ac <atajo>', 'atajo del comprobante asociado, por ejemplo fc o fa')
    .option(
      '--acuit <numero>',
      'CUIT del comprobante asociado; en NC/ND FCE por defecto el CUIT emisor',
      cuitOption('--acuit'),
    )
    .option(
      '--periodo-desde <fecha>',
      'inicio del período asociado; alternativa a --ac en notas comunes; también hoy, ayer, mañana, +N, -N, mes-actual o mes-pasado (el día 1) (alias: --pd)',
    )
    .option('--pd <fecha>', 'alias de --periodo-desde')
    .option(
      '--periodo-hasta <fecha>',
      'fin del período asociado; alternativa a --ac en notas comunes; también hoy, ayer, mañana, +N, -N, mes-actual o mes-pasado (el último día) (alias: --ph)',
    )
    .option('--ph <fecha>', 'alias de --periodo-hasta')
    .option(
      '--afecha <fecha>',
      'fecha del comprobante asociado; también hoy, ayer, mañana, +N o -N; en NC/ND FCE, sin ella sale de ARCA',
    )
    .option('--cbu <cbu>', 'CBU del emisor para facturas FCE (22 dígitos)')
    .option('--alias <alias>', 'alias del CBU del emisor para facturas FCE')
    .option(
      '--cuenta <nombre|CBU>',
      'cuenta guardada (arcli config agregar cuenta) para facturas FCE: van su CBU y su alias; sin ella, la habitual de --cliente o la predeterminada',
    )
    .option('--transferencia <modalidad>', 'modalidad de transferencia FCE: sca o adc (por defecto sca)')
    .option('--anulacion', 'NC/ND FCE de anulación (la factura asociada fue rechazada por el comprador)')
    .option('--exportar-pdf', 'generar el PDF del comprobante emitido, aunque la config diga otra cosa (alias: --pdf)')
    .option('--pdf', 'alias de --exportar-pdf')
    .option('--sin-pdf', 'no generar el PDF, aunque la config diga otra cosa')
    .option('--email <emails>', EMAIL_FLAG_DESCRIPTION, collectEmails)
    .option('--asunto <texto>', EMAIL_SUBJECT_FLAG_DESCRIPTION)
    .option('--descripcion <texto>', 'detalle del comprobante en el PDF; por defecto "Según detalle"')
    .option(
      '--condicion-venta <tipo>',
      'condición de venta en el PDF: contado, tarjeta-debito, tarjeta-credito, cuenta-corriente, cheque, transferencia, otros-medios-electronicos, otra o un texto (alias: --cv)',
    )
    .option('--cv <tipo>', 'alias de --condicion-venta')
    .option('--sin-condicion-venta', 'omitir la condición de venta aunque esté configurada')
    .option('--receptor-nombre <texto>', 'nombre o razón social del receptor en el PDF')
    .option('--receptor-domicilio <texto>', 'domicilio del receptor en el PDF')
    .option('--previsualizar', 'mostrar la solicitud sin emitir en ARCA')
    .option(REVIEW_FLAG, REVIEW_FLAG_DESCRIPTION)
    .addOption(new Option('--emitir', 'emitir realmente en ARCA'))
    .option(LEAVE_PENDING_FLAG, LEAVE_PENDING_FLAG_DESCRIPTION)
    .option(`${SCHEDULE_FLAG} <fecha>`, SCHEDULE_FLAG_DESCRIPTION)
    .option(`${REPEAT_FLAG} <cada-cuánto>`, REPEAT_FLAG_DESCRIPTION);
}

export function registerBillingCommandOptions(command: Command): void {
  registerGlobalOptions(command);
  registerBillingOptions(command);
}

/** Alias de otra opcion: se mencionan en la descripcion de la principal y no ocupan un renglon propio. */
const ALIAS_FLAGS = new Set([
  '--asociado-punto-venta',
  '--cfinal',
  '--cm',
  '--cv',
  '--ir',
  '--mda',
  '--pd',
  '--pdf',
  '--ph',
  '--pv',
  '--sd',
  '--sh',
  '--vto',
]);

const OPTION_APPLIES: Readonly<Record<string, (scope: VoucherScope) => boolean>> = {
  '--alicuota': (scope) => scope.letters.some(discriminatesIva),
  '--exento': (scope) => scope.letters.some(discriminatesIva),
  '--nogravado': (scope) => scope.letters.some(discriminatesIva),
  '--at': (scope) => scope.isNote,
  '--apv': (scope) => scope.isNote,
  '--ar': (scope) => scope.isNote,
  '--ac': (scope) => scope.isNote,
  '--acuit': (scope) => scope.isNote,
  '--afecha': (scope) => scope.isNote,
  '--periodo-desde': (scope) => scope.isNote && !scope.isElectronicCredit,
  '--periodo-hasta': (scope) => scope.isNote && !scope.isElectronicCredit,
  '--cbu': (scope) => scope.isElectronicCredit && !scope.isNote,
  '--alias': (scope) => scope.isElectronicCredit && !scope.isNote,
  '--cuenta': (scope) => scope.isElectronicCredit && !scope.isNote,
  '--transferencia': (scope) => scope.isElectronicCredit && !scope.isNote,
  '--anulacion': (scope) => scope.isElectronicCredit && scope.isNote,
  [REPEAT_FLAG]: (scope) => !scope.isNote,
  // Las notas FCE siempre van sobre un asociado, que trae el receptor.
  '--cliente': (scope) => !(scope.isElectronicCredit && scope.isNote),
  '--guardar-cliente': (scope) => !(scope.isElectronicCredit && scope.isNote),
};

/** Los alias no salen en la ayuda. */
export const isAliasFlag = (flag: string): boolean => ALIAS_FLAGS.has(flag);

/** Si esa opción va en estos comprobantes de A, B, C, FCE o recibos. */
export const billingOptionApplies = (flag: string, scope: VoucherScope): boolean =>
  OPTION_APPLIES[flag]?.(scope) ?? true;

/**
 * Saca de la ayuda los alias y lo que no aplica a estos comprobantes. Solo se ocultan: siguen aceptandose y,
 * si no aplican, la validacion de siempre explica por que.
 */
export function hideInapplicableBillingOptions(command: Command, scope: VoucherScope): void {
  for (const option of command.options) {
    const flag = option.long ?? '';

    if (isAliasFlag(flag) || !billingOptionApplies(flag, scope)) {
      option.hideHelp();
    }

    // En una nota sobre un asociado el receptor sale de la factura: el cliente guardado va solo por período.
    if ((flag === '--cliente' || flag === '--guardar-cliente') && scope.isNote) {
      option.description = `${option.description}; en notas, solo por período`;
    }
  }
}
