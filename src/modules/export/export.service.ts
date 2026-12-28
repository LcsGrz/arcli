import type { Clock } from '../../lib/time/clock';
import type { OfficialRate } from '../billing/billing.currency';
import { type ExportCountry, resolveExportDestinationCountry } from '../catalog/export-country';
import { EXPORT_VOUCHER_KIND } from '../catalog/export-kinds';
import { MAX_EXPORT_REQUEST_ID, MAX_EXPORT_VOUCHER_NUMBER } from '../catalog/export-values';
import type { ArcliConfig } from '../config/config.schemas';
import type { SentVoucher } from '../emission/emission.errors';
import { createDryRunResponse } from '../emission/emission-result';
import { type BeforeSending, type SaveBeforeSending, sendVoucher } from '../emission/send-voucher';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { withArcaTexts } from './export.free-texts';
import type { ExportAuthorizationAnswer, ExportEmissionGateway, ExportPreviewGateway } from './export.gateway';
import { completeExportAmount } from './export.items';
import { assertExportNoteMatchesAssociated } from './export.notes';
import { resolveExportNumber } from './export.numbering';
import { buildExportPayload } from './export.payload';
import { checkExportPermits } from './export.permits';
import { resolveExportAssociated } from './export.resolve.associated';
import { resolveExportMoney } from './export.resolve.currency';
import { assertExportLocalFields, type ExportRequest, resolveExportRequest } from './export.resolve.local';
import { buildExportDisplay, buildExportWarnings } from './export.resolve.result';
import {
  resolveExportActivityCode,
  resolveExportCatalogs,
  type StartedExportTables,
  startExportTables,
} from './export.resolve.tables';
import { assertAnswersSent, confirmedExportResponse, mapExportResponse } from './export.response';
import { createExportTableReader } from './export.tables';
import {
  type ExportExecutionResult,
  type ExportIssuedVoucher,
  type ExportReadSoFar,
  type ExportResponseSummary,
  type ExportVoucherInput,
  type ExportVoucherPayload,
  type ResolvedExportVoucher,
  withoutOtherCountryData,
} from './export.types';

export interface ExportRuntime {
  readonly config: ArcliConfig;
  /** El CUIT emisor del perfil. */
  readonly cuit: number;
  readonly environment: 'produccion' | 'testing';
}

/**
 * El numero del comprobante y el ID de la solicitud: los escritos o los siguientes a los ultimos que tiene ARCA.
 */
export async function resolveExportNumbers(
  {
    input,
    pointOfSale,
    voucherKind,
  }: Pick<ExportRequest, 'pointOfSale' | 'voucherKind'> & {
    readonly input: Pick<ExportVoucherInput, 'requestId' | 'voucherNumber'>;
  },
  gateway: Pick<ExportPreviewGateway, 'getLastRequestId' | 'getLastVoucherNumber'>,
): Promise<{ readonly requestId: number; readonly voucherNumber: number }> {
  // WSFEX numera por punto de venta y tipo. Sin `--numero`, el siguiente al ultimo que tiene ARCA: es una lectura.
  const voucherNumber = resolveExportNumber({
    code: 1520,
    label: 'El número del comprobante',
    max: MAX_EXPORT_VOUCHER_NUMBER,
    last:
      input.voucherNumber === undefined
        ? await gateway.getLastVoucherNumber(voucherKind.arcaType, pointOfSale, 'emitir')
        : 0,
    provided: input.voucherNumber,
  });
  const requestId = resolveExportNumber({
    label: 'El ID de la solicitud',
    max: MAX_EXPORT_REQUEST_ID,
    last: input.requestId === undefined ? await gateway.getLastRequestId() : 0,
    provided: input.requestId,
  });

  return { requestId, voucherNumber };
}

/** La nota contra su asociado (2049 a 2053), con el payload armado. */
function assertMatchesAssociated(
  { associated, input, voucherKind }: ExportRequest,
  payload: ExportVoucherPayload,
): void {
  if (associated) {
    assertExportNoteMatchesAssociated({
      associated: associated.voucher,
      kind: voucherKind,
      note: {
        amount: payload.Imp_total,
        currencyCode: payload.Moneda_Id,
        date: payload.Fecha_cbte,
        destinationCountry: payload.Dst_cmp,
        exchangeRate: payload.Moneda_ctz,
        exportType: payload.Tipo_expo,
        fromFile: input.fromFile,
      },
    });
  }
}

/** Una resuelta que se mandó. */
interface IssuedExportOptions {
  readonly resolved: ResolvedExportVoucher;
  readonly runtime: ExportRuntime;
  readonly warnings?: readonly string[];
}

const issuedResult = (
  { resolved, runtime, warnings }: IssuedExportOptions,
  response: ExportResponseSummary,
): ExportExecutionResult => ({
  display: resolved.display,
  dryRun: false,
  environment: runtime.environment,
  payload: resolved.payload,
  response,
  voucherKind: resolved.voucherKind,
  warnings,
});

export interface ExportServiceOptions {
  readonly clock: Clock;
  /**
   * Si un plazo vencido de una tabla cuenta para la regla de los dos errores de conexion (`createExportTableReader`).
   * El asistente pasa `false`: con tablas que no contestaron a tiempo, ofrece seguir o volver a consultar.
   */
  readonly countsTableDeadlines?: boolean;
  /** Si es programado: la cotización que no lleva escrita. */
  readonly officialRate?: OfficialRate;
  /** Si los avisos nombran la opcion para corregir un dato. El asistente pasa `false`: no tiene opciones. */
  readonly namesOptions?: boolean;
  /** La base de esta computadora: la nota toma de ella los textos de su asociado, que ARCA puede haber cambiado. */
  readonly records?: Pick<VoucherRecordStore, 'findByNumber'>;
}

export class ExportService {
  private readonly clock: Clock;
  private readonly countsTableDeadlines: boolean;
  private readonly officialRate: OfficialRate | undefined;
  private readonly namesOptions: boolean;
  private readonly records: ExportServiceOptions['records'];

  public constructor(options: ExportServiceOptions) {
    this.clock = options.clock;
    this.countsTableDeadlines = options.countsTableDeadlines ?? true;
    this.officialRate = options.officialRate;
    this.namesOptions = options.namesOptions ?? true;
    this.records = options.records;
  }

  /**
   * Resuelve todo lo que pide WSFEX antes de emitir: tablas de paises, incoterms, idiomas y unidades,
   * numeracion y cotizacion. Son llamadas de lectura: no emiten nada. `read` es el asociado que quien llama ya consulto:
   * si es el de la entrada, no se consulta de nuevo.
   */
  public async resolve(
    given: ExportVoucherInput,
    gateway: ExportPreviewGateway,
    runtime: ExportRuntime,
    read?: ExportIssuedVoucher,
    onRead?: (read: ExportReadSoFar) => void,
  ): Promise<ResolvedExportVoucher> {
    const now = this.clock.now();
    const voucherKind = given.voucherKind ?? EXPORT_VOUCHER_KIND;
    // Los textos, desde aca, como se mandan. Con items y sin monto, el total es su suma (EXPO-14).
    const rawInput = completeExportAmount(withArcaTexts(given));

    assertExportLocalFields(rawInput, voucherKind);

    // La nota completa con su asociado lo que no vino por flag: cliente, destino, moneda, cotizacion, tipo.
    // Sin asociado (solo en notas de bienes y otros, 2047) la nota lleva todo por flag.
    const associated = await resolveExportAssociated(rawInput, gateway, runtime, voucherKind, {
      read,
      records: this.records,
    });

    onRead?.({ associated: associated?.voucher });

    const written = resolveExportRequest({ associated, config: runtime.config, now, rawInput, voucherKind });
    // Siempre hace falta, tambien con el pais por codigo: el CUIT del pais se compara con su nombre.
    const countryList = await gateway.getDestinationCountries();
    const destinationCountry = resolveExportDestinationCountry(written.input.destinationCountry, countryList);

    onRead?.({ associated: associated?.voucher, destinationCountry: destinationCountry.code });

    // Lo que el cliente guardado trajo de su país vale solo si el destino, ya resuelto, es ese país.
    const request = { ...written, input: withoutOtherCountryData(written.input, destinationCountry.code) };

    const started = startExportTables(request, gateway);

    try {
      return await this.resolveWithTables(request, destinationCountry, started, gateway);
    } finally {
      started.stop();
    }
  }

  /** Despues de los paises: las tablas, que ya arrancaron y se esperan en el orden en que se usan, los numeros, el payload y los permisos. */
  private async resolveWithTables(
    request: ExportRequest,
    destinationCountry: ExportCountry,
    started: StartedExportTables,
    gateway: ExportPreviewGateway,
  ): Promise<ResolvedExportVoucher> {
    const { associated, input, voucherKind } = request;
    const tables = createExportTableReader({ countsDeadlines: this.countsTableDeadlines });
    const catalogs = await resolveExportCatalogs({ destinationCountry, request, started, tables });
    const money = await resolveExportMoney({ gateway, officialRate: this.officialRate, request, started, tables });
    const numbers = await resolveExportNumbers(request, gateway);
    const activities = await resolveExportActivityCode(request.activityCode, started.activities, tables);
    const payload = buildExportPayload(input, {
      activity: activities.activity,
      associatedVoucher: associated?.payload,
      clientCountryCuit: catalogs.clientCountryCuit,
      currency: money.currency,
      destinationCountry,
      exportType: request.exportType,
      incoterm: catalogs.incoterm,
      items: catalogs.items.items,
      languageId: catalogs.languageId,
      paymentDate: request.paymentDate,
      pointOfSale: request.pointOfSale,
      requestId: numbers.requestId,
      voucherDate: request.voucherDate,
      voucherKind,
      voucherNumber: numbers.voucherNumber,
    });

    assertMatchesAssociated(request, payload);

    // Ultima lectura antes de emitir: un permiso que ARCA no reconoce corta aca y no en el rechazo de `FEXAuthorize`.
    const permitChecks = await checkExportPermits(
      payload,
      { checkPermit: (permit, country) => tables.observe(() => gateway.checkPermit(permit, country)) },
      destinationCountry.name,
    );

    tables.assertConnected();

    const resolution = { activities, catalogs, destinationCountry, money, payload, permitChecks, request };

    return {
      display: buildExportDisplay(resolution),
      payload,
      voucherKind,
      warnings: buildExportWarnings(resolution, { namesOptions: this.namesOptions }),
    };
  }

  /** Vista previa: el payload resuelto, sin llamar a `authorize`. */
  public preview(
    resolved: ResolvedExportVoucher,
    runtime: ExportRuntime,
    warnings?: readonly string[],
  ): ExportExecutionResult {
    return {
      display: resolved.display,
      dryRun: true,
      environment: runtime.environment,
      payload: resolved.payload,
      response: createDryRunResponse(),
      voucherKind: resolved.voucherKind,
      warnings,
    };
  }

  /** La llamada que emite. Un error aca puede haber dejado el comprobante autorizado en ARCA. */
  public async execute(options: {
    readonly beforeSending?: BeforeSending;
    readonly gateway: ExportEmissionGateway;
    readonly resolved: ResolvedExportVoucher;
    readonly runtime: ExportRuntime;
    readonly saveBeforeSending?: SaveBeforeSending<ExportVoucherPayload>;
    readonly warnings?: readonly string[];
    readonly withEmail?: boolean;
  }): Promise<ExportExecutionResult> {
    const { payload } = options.resolved;
    const sent: SentVoucher = {
      arcaType: options.resolved.voucherKind.arcaType,
      environment: options.runtime.environment,
      pointOfSale: payload.Punto_vta,
      requestId: payload.Id,
      shortcut: options.resolved.voucherKind.shortcut,
      voucherNumber: payload.Cbte_nro,
      ...(options.withEmail ? { withEmail: true } : {}),
    };
    const response = await sendVoucher({
      beforeSending: options.beforeSending,
      read: (answer: ExportAuthorizationAnswer) => {
        assertAnswersSent(answer, payload);

        return mapExportResponse(answer);
      },
      request: payload,
      saveBeforeSending: options.saveBeforeSending,
      send: (toSend) => options.gateway.authorize(toSend),
      sent,
    });

    return issuedResult(options, response);
  }

  /** El resultado de una que ARCA confirmo al consultar su numero, como `BillingService.confirmedResult`. */
  public confirmedResult(
    options: IssuedExportOptions,
    confirmed: { readonly cae: string; readonly notice: string; readonly voucher: ExportIssuedVoucher },
  ): ExportExecutionResult {
    const { cae, notice, voucher } = confirmed;
    const result = issuedResult(options, confirmedExportResponse(cae, voucher.caeExpiration));

    return { ...result, warnings: [...(result.warnings ?? []), notice], warningsOnEmission: [notice] };
  }
}
