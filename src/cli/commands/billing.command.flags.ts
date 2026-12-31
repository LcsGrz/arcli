import type { Command } from 'commander';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { amountFlagReason, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import type { BillingFlagGroup, BillingFlags } from '../../modules/billing/billing.input';
import type { BillingFlagInput, BillingJsonInput } from '../../modules/billing/billing.json-input';
import { resolvePdfFlag } from '../../modules/pdf/pdf-decision';

import {
  resolveConceptShortcut,
  resolveDocumentIdentity,
  resolveIvaReceptorFlags,
  resolveIvaShortcut,
} from './billing.command.shortcuts';
import { type OptionValues, pickItems, pickNumber, pickString, pickSwitch, pickSwitchOrString } from './option-values';

const ASSOCIATED_FLAGS = ['ac', 'acuit', 'afecha', 'apv', 'ar', 'asociadoPuntoVenta', 'at'] as const;

function readAssociatedVoucher(options: OptionValues): BillingJsonInput {
  if (typeof options.ac === 'string' && typeof options.at === 'number') {
    throw new InputValidationError(
      'Usá `--ac` o `--at` para identificar el comprobante asociado, pero no ambos a la vez.',
    );
  }

  // Un valor vacío o en cero no cuenta como escrito.
  if (!ASSOCIATED_FLAGS.some((name) => options[name])) {
    return {};
  }

  return {
    comprobanteAsociado: {
      atajo: pickString(options.ac),
      cuit: pickString(options.acuit),
      fecha: pickString(options.afecha),
      numero: pickNumber(options.ar),
      puntoVenta: pickNumber(options.apv, options.asociadoPuntoVenta),
      tipo: pickNumber(options.at),
    },
  };
}

/** El concepto, el documento y el IVA del receptor, que tienen flags cortos. */
function readIdentification(options: OptionValues): BillingJsonInput {
  const conceptShortcut = resolveConceptShortcut(options);
  const { documentNumber, documentType } = resolveDocumentIdentity(options);
  // Dos `--ir-*` se dicen antes que el concepto; `--iva-receptor` con `--ir` o con un `--ir-*`, después.
  resolveIvaShortcut(options);

  const concepto = pickString(options.concepto);

  if (concepto !== undefined && conceptShortcut) {
    throw new InputValidationError(
      'Usá `--concepto` o un flag corto de concepto (`--cs`, `--cp`, `--csp`), pero no ambos.',
    );
  }

  const ivaReceptor = resolveIvaReceptorFlags(options);

  return {
    concepto: concepto ?? conceptShortcut,
    ivaReceptor,
    numeroDocumento: documentNumber,
    tipoDocumento: documentType,
  };
}

function readCurrency(options: OptionValues): BillingJsonInput {
  const cotizacionMoneda = pickNumber(options.cotizacionMoneda, options.cm);
  const mismaMoneda = pickSwitch(options.mismaMoneda);

  if (mismaMoneda && cotizacionMoneda !== undefined) {
    throw new InputValidationError(
      'Con `--misma-moneda` la cotización se toma de ARCA. Sacá `--cotizacion-moneda` o `--cm`.',
    );
  }

  return { codigoMoneda: pickString(options.moneda, options.mda), cotizacionMoneda, mismaMoneda };
}

function parseRateAmount(flagValue: string, raw: string): number {
  const result = parseArgentineAmount(raw);

  if (!result.ok) {
    throw new InputValidationError(
      `\`--alicuota\` "${flagValue}": el monto no es válido: ${amountFlagReason(result.reason)}.`,
    );
  }

  return result.value;
}

/**
 * `--alicuota` acepta una tasa sola ("reducida", "10.5") o, repetido, pares TASA:MONTO con el importe
 * de cada alicuota IVA incluido. No se pueden mezclar las dos formas.
 */
function readIvaRates(options: OptionValues): BillingJsonInput {
  const values = options.alicuota as string[] | undefined;

  if (!values || values.length === 0) {
    return {};
  }

  const withAmount = values.filter((value) => value.includes(':'));

  if (withAmount.length === 0) {
    if (values.length > 1) {
      throw new InputValidationError(
        'Para varias alícuotas usá `--alicuota TASA:MONTO` en cada una, por ejemplo `--alicuota general:1210 --alicuota "reducida:552,50"`.',
      );
    }

    return { alicuotaIva: values[0] };
  }

  if (withAmount.length !== values.length) {
    throw new InputValidationError('No mezcles `--alicuota TASA` con `--alicuota TASA:MONTO`: usá una sola forma.');
  }

  return {
    alicuotas: values.map((value) => {
      const separator = value.indexOf(':');

      return { monto: parseRateAmount(value, value.slice(separator + 1)), tasa: value.slice(0, separator) };
    }),
  };
}

function readSaleCondition(options: OptionValues): BillingJsonInput {
  const condicionVenta = pickString(options.condicionVenta, options.cv);

  if (options.sinCondicionVenta !== true) {
    return { condicionVenta };
  }

  if (condicionVenta) {
    throw new InputValidationError('Usá `--condicion-venta`/`--cv` o `--sin-condicion-venta`, pero no ambos a la vez.');
  }

  return { condicionVenta: null };
}

/**
 * `--cuenta` elige una cuenta guardada, con su CBU y su alias: no va con `--cbu` ni con `--alias`. La lee
 * `readOtherFlags` aunque choque: fuera de la factura FCE el error es que no la lleva (`resolveBillingInput`).
 */
function checkBankAccount(options: OptionValues): BillingJsonInput {
  const cuenta = pickString(options.cuenta);
  const others = [
    pickString(options.cbu) === undefined ? undefined : '`--cbu`',
    pickString(options.alias) === undefined ? undefined : '`--alias`',
  ].filter((flag): flag is string => flag !== undefined);

  if (cuenta !== undefined && others.length > 0) {
    throw new InputValidationError(
      `Usá \`--cuenta\` o ${others.join('/')}, no las dos formas: la cuenta guardada ya trae su CBU y su alias.`,
    );
  }

  return {};
}

function readPdf(options: OptionValues): BillingJsonInput {
  return {
    pdf: resolvePdfFlag({
      exportPdf: options.exportarPdf === true || options.pdf === true,
      skipPdf: options.sinPdf === true,
    }),
  };
}

const FLAG_GROUPS: Readonly<Record<BillingFlagGroup, (options: OptionValues) => BillingJsonInput>> = {
  alicuota: readIvaRates,
  asociado: readAssociatedVoucher,
  condicionVenta: readSaleCondition,
  cuenta: checkBankAccount,
  identificacion: readIdentification,
  moneda: readCurrency,
  pdf: readPdf,
};

function readAssociatedPeriod(options: OptionValues): BillingJsonInput['periodoAsociado'] {
  const desde = pickString(options.periodoDesde, options.pd);
  const hasta = pickString(options.periodoHasta, options.ph);

  return desde || hasta ? { desde, hasta } : undefined;
}

/** Los que no chocan con otros, y `--emitir` con `--previsualizar`, que controla `resolveEmitDecision`. */
function readOtherFlags(command: Command, options: OptionValues): BillingFlagInput {
  const fromCli = (name: 'emitir' | 'previsualizar') =>
    command.getOptionValueSource(name) === 'cli' ? options[name] === true : undefined;

  return {
    aliasCbu: pickString(options.alias),
    anulacion: pickSwitch(options.anulacion),
    asunto: pickString(options.asunto),
    cbu: pickString(options.cbu),
    // El cliente guardado (CLIENTES-1 PR 3). En `arcli factura e` es el de la E, que lee `readExportFlags`.
    cliente: pickString(options.cliente),
    cuenta: pickString(options.cuenta),
    descripcion: pickString(options.descripcion),
    dia: pickNumber(options.dia),
    email: options.email as string[] | undefined,
    emitir: fromCli('emitir'),
    fechaComprobante: pickString(options.fecha),
    // Guardar el receptor como cliente después del CAE (CLIENTES-1 PR 5): `true` sin alias o el alias.
    guardarCliente: pickSwitchOrString(options.guardarCliente),
    importeExento: pickNumber(options.exento),
    importeNoGravado: pickNumber(options.nogravado),
    items: pickItems(options.item),
    montoTotal: pickNumber(options.monto),
    periodoAsociado: readAssociatedPeriod(options),
    previsualizar: fromCli('previsualizar'),
    puntoVenta: pickNumber(options.puntoVenta, options.pv),
    receptorDomicilio: pickString(options.receptorDomicilio),
    receptorNombre: pickString(options.receptorNombre),
    servicioDesde: pickString(options.servicioDesde, options.sd),
    servicioHasta: pickString(options.servicioHasta, options.sh),
    transferencia: pickString(options.transferencia),
    vencimientoPago: pickString(options.vencimiento, options.vto),
  };
}

/** Traduce los flags de A, B, C y FCE a la forma de `--cargar`; los incompatibles quedan en `errors`. */
export function readBillingFlags(command: Command): BillingFlags {
  const options = command.optsWithGlobals<OptionValues>();
  const errors: Partial<Record<BillingFlagGroup, AppError>> = {};
  const flags = readOtherFlags(command, options);

  for (const group of Object.keys(FLAG_GROUPS) as BillingFlagGroup[]) {
    try {
      Object.assign(flags, FLAG_GROUPS[group](options));
    } catch (error) {
      if (!(error instanceof AppError)) {
        throw error;
      }

      errors[group] = error;
    }
  }

  return { ...flags, errors };
}
