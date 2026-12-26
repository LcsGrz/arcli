import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import type { BillingJsonInput } from '../../modules/billing/billing.json-input';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { documentTypeFromCode } from '../../modules/catalog/arca-codes';
import { formatItemArgument } from '../../modules/vouchers/voucher-item';
import { type ItemJson, itemsFromJson } from '../../modules/vouchers/voucher-item.json-input';

/** Lo que `arcli mcp` recibe de un comprobante: `--cargar` sin las claves que emiten, guardan, mandan un email o llevan la cuenta bancaria. */
export type VoucherInput = Omit<
  BillingJsonInput,
  | 'aliasCbu'
  | 'anulacion'
  | 'asunto'
  | 'cbu'
  | 'cuenta'
  | 'email'
  | 'emitir'
  | 'guardarCliente'
  | 'items'
  | 'pdf'
  | 'previsualizar'
  | 'transferencia'
> & {
  /** Enteros: los ítems guardados todavía no se nombran desde acá. */
  readonly items?: readonly ItemJson[];
};

type FlagValue = boolean | null | number | string | undefined;

/** Con el documento que quedó en la solicitud: si vino solo el número, el tipo sale de la configuración. */
function documentFlags({ numeroDocumento, tipoDocumento }: VoucherInput, request: UnnumberedVoucherRequest): string[] {
  const type = documentTypeFromCode(request.DocTipo);

  if (type === undefined || (numeroDocumento === undefined && tipoDocumento === undefined)) {
    return [];
  }

  return type === 'consumidor-final' ? ['--consumidor-final'] : [`--${type}`, String(request.DocNro)];
}

/**
 * Los flags que dan el mismo comprobante que esas claves de `--cargar`, para que la persona lo emita a mano: lo que no se
 * escribió sale igual de su configuración. Una clave nueva no compila hasta tener su flag.
 */
export function voucherFlags(input: VoucherInput, request: UnnumberedVoucherRequest): string[] {
  const { comprobanteAsociado: associated, periodoAsociado: period } = input;
  const amount = (value: number | undefined) => (value === undefined ? undefined : formatArgentineAmountInput(value));
  const flags = {
    alicuotaIva: { '--alicuota': input.alicuotaIva },
    alicuotas: (input.alicuotas ?? []).map(({ monto, tasa }) => ['--alicuota', `${tasa}:${amount(monto)}`] as const),
    cliente: { '--cliente': input.cliente },
    codigoMoneda: { '--moneda': input.codigoMoneda },
    comprobanteAsociado: {
      '--ac': associated?.atajo,
      '--acuit': associated?.cuit,
      '--afecha': associated?.fecha,
      '--apv': associated?.puntoVenta,
      '--ar': associated?.numero,
      '--at': associated?.tipo,
    },
    concepto: { '--concepto': input.concepto },
    condicionVenta:
      input.condicionVenta === null ? { '--sin-condicion-venta': true } : { '--condicion-venta': input.condicionVenta },
    cotizacionMoneda: { '--cotizacion-moneda': amount(input.cotizacionMoneda) },
    descripcion: { '--descripcion': input.descripcion },
    dia: { '--dia': input.dia },
    fechaComprobante: { '--fecha': input.fechaComprobante },
    // En el JSON un 0 es que no hay; en el flag es un error.
    importeExento: { '--exento': amount(input.importeExento || undefined) },
    importeNoGravado: { '--nogravado': amount(input.importeNoGravado || undefined) },
    items: itemsFromJson(input.items ?? []).map((item) => ['--item', formatItemArgument(item)] as const),
    ivaReceptor: { '--iva-receptor': input.ivaReceptor },
    mismaMoneda: { '--misma-moneda': input.mismaMoneda },
    montoTotal: { '--monto': amount(input.montoTotal) },
    // Con su tipo, en `documentFlags`.
    numeroDocumento: {},
    periodoAsociado: { '--periodo-desde': period?.desde, '--periodo-hasta': period?.hasta },
    puntoVenta: { '--punto-venta': input.puntoVenta },
    receptorDomicilio: { '--receptor-domicilio': input.receptorDomicilio },
    receptorNombre: { '--receptor-nombre': input.receptorNombre },
    servicioDesde: { '--servicio-desde': input.servicioDesde },
    servicioHasta: { '--servicio-hasta': input.servicioHasta },
    tipoDocumento: {},
    vencimientoPago: { '--vencimiento': input.vencimientoPago },
  } satisfies Record<
    keyof VoucherInput,
    ReadonlyArray<readonly [string, FlagValue]> | Readonly<Record<string, FlagValue>>
  >;

  return [
    ...documentFlags(input, request),
    ...Object.values(flags)
      .flatMap((group) => (Array.isArray(group) ? group : Object.entries(group)) as ReadonlyArray<[string, FlagValue]>)
      .flatMap(([flag, value]) =>
        value === undefined || value === false ? [] : value === true ? [flag] : [flag, String(value)],
      ),
  ];
}
