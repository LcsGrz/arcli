import { defined } from '../../lib/objects/defined';
import type { ArcliConfig } from '../config/config.schemas';
import type { NewPending } from '../pending/pending-store';

import type { BillingJsonInput } from './billing.json-input';
import type { BillingCommandInput } from './billing.schemas';
import { resolveSaleCondition } from './sale-condition';
import type { VoucherRequest } from './voucher-request';

/** Todas las claves de `--cargar`: una nueva no compila hasta decidir qué se guarda de ella. */
type EveryKey = { readonly [K in keyof Required<BillingJsonInput>]: BillingJsonInput[K] };

/**
 * La entrada de A, B, C, FCE o un recibo con las claves de `--cargar`: leerla de nuevo da la misma solicitud, aunque
 * después cambien la config o los clientes guardados. Es el único lugar que hace esta conversión. No lleva:
 *
 * - `cliente` ni `cuenta`: van los datos que completaron, que con ellos serían dos receptores o dos cuentas;
 * - la cotización que dio ARCA: con otra fecha, se vuelve a consultar;
 * - `emitir` ni `previsualizar`: lo decide quien la vuelva a usar.
 */
function billingJsonInputFrom(
  input: BillingCommandInput,
  config: Pick<ArcliConfig, 'condicionVenta'>,
  puntoVenta: number,
): BillingJsonInput {
  const { associatedPeriod, associatedVoucher, saveClient } = input;

  return defined<EveryKey>({
    aliasCbu: input.cbuAlias,
    alicuotaIva: input.ivaRate,
    alicuotas: input.ivaRateAmounts?.map(({ amount, rate }) => ({ monto: amount, tasa: rate })),
    anulacion: input.cancellation || undefined,
    cbu: input.cbu,
    cliente: undefined,
    codigoMoneda: input.currencyCode,
    comprobanteAsociado:
      associatedVoucher &&
      defined({
        atajo: associatedVoucher.shortcut,
        cuit: associatedVoucher.cuit,
        fecha: associatedVoucher.fecha,
        numero: associatedVoucher.numero,
        puntoVenta: associatedVoucher.puntoVenta,
        tipo: associatedVoucher.tipo,
      }),
    concepto: input.concept,
    // La que salió, aunque sea de la config; `null` es sin condición, para que otra config no le ponga una.
    condicionVenta: resolveSaleCondition(input, config) ?? null,
    cotizacionMoneda: input.sameCurrency || input.exchangeRateSource === 'arca' ? undefined : input.exchangeRate,
    cuenta: undefined,
    descripcion: input.pdfDescription,
    dia: input.dueDay,
    emitir: undefined,
    // Escrita pero vacía es la de hoy, con un aviso que ya salió.
    fechaComprobante: input.billingDate || undefined,
    guardarCliente: saveClient && (saveClient.alias ?? true),
    importeExento: input.exemptAmount,
    importeNoGravado: input.untaxedAmount,
    ivaReceptor: input.ivaCondition,
    mismaMoneda: input.sameCurrency || undefined,
    montoTotal: input.totalAmount,
    numeroDocumento: input.documentNumber,
    pdf: input.pdf,
    periodoAsociado: associatedPeriod && defined({ desde: associatedPeriod.desde, hasta: associatedPeriod.hasta }),
    previsualizar: undefined,
    puntoVenta,
    receptorDomicilio: input.receiverAddress,
    receptorNombre: input.receiverName,
    servicioDesde: input.serviceStartDate,
    servicioHasta: input.serviceEndDate,
    tipoDocumento: input.documentType,
    transferencia: input.transferMode,
    vencimientoPago: input.paymentDueDate,
  });
}

/** El pendiente de un comprobante de A, B, C, FCE o un recibo que se está por mandar. */
export function pendingFromBilling(options: {
  readonly config: Pick<ArcliConfig, 'condicionVenta'>;
  readonly input: BillingCommandInput;
  readonly lote?: { readonly id: string; readonly orden: number };
  /** Lo que se manda, con su número. */
  readonly request: VoucherRequest;
}): NewPending {
  const { config, input, lote, request } = options;

  return {
    atajo: input.shortcut,
    contexto: defined({
      clienteId: input.savedClient?.id,
      condicionVenta: resolveSaleCondition(input, config),
      descripcion: input.pdfDescription,
      receptorDomicilio: input.receiverAddress,
      receptorNombre: input.receiverName,
    }),
    entrada: billingJsonInputFrom(input, config, request.PtoVta),
    lote,
    origen: 'emision',
    puntoVenta: request.PtoVta,
    // Sin identificar (documento 0), no hay receptor para listar.
    receptor: request.DocNro === 0 ? undefined : String(request.DocNro),
    servicio: 'wsfe',
    solicitud: request,
    tipo: request.CbteTipo,
  };
}
