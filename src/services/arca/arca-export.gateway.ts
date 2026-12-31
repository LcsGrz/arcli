import { asArray } from '../../lib/arrays/as-array';
import { dayMonthYearToArcaDate, formatArcaDateAsArgentineDate, isValidArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { lastNumberErrorSuggestion, type LastNumberPurpose } from '../../lib/errors/query-error';
import type { ExportCountry } from '../../modules/catalog/export-country';
import { DEFAULT_EXPORT_UNIT_CODE, type ExportType } from '../../modules/catalog/export-values';
import { readRejectedCae } from '../../modules/emission/emission-response';
import type { ExportAuthorizationAnswer, ExportGateway } from '../../modules/export/export.gateway';
import type {
  ExportActivity,
  ExportCountryCuit,
  ExportCurrency,
  ExportIncoterm,
  ExportIssuedItem,
  ExportIssuedPermit,
  ExportIssuedVoucher,
  ExportLanguage,
  ExportQuotation,
  ExportTypeEntry,
  ExportUnit,
  ExportVoucherPayload,
  ExportVoucherQuery,
} from '../../modules/export/export.types';
import type { SalesPoint } from '../../modules/parameters/parameters';

import type { Arca, IFEXAuthorizeInput } from './arca-sdk.types';
import { readExportAnswer } from './authorization-answer';
import { missingLastNumberError, missingLastRequestIdError } from './last-voucher';
import { AUTHORIZE_SERVICE_SUGGESTION, notAuthorizedTitle, rethrowIfNotAuthorized } from './not-authorized';
import type { SdkRequest } from './sdk-request';
import { readLastNumber, readNumber, readOptionalDate, readOptionalText, readText } from './soap-values';
import { unreadableVoucherError, voucherQueryError } from './voucher-query-error';

const NOT_AUTHORIZED_MESSAGE = notAuthorizedTitle('wsfex', 'factura de exportación');

type FexCmp = IFEXAuthorizeInput['Cmp'];
/** Los campos que ARCA no siempre acepta: el SDK, como el WSDL, los tipa obligatorios. */
type FexOptionalField =
  'Actividades' | 'CanMisMonExt' | 'Cmps_asoc' | 'Cuit_pais_cliente' | 'Fecha_pago' | 'Opcionales' | 'Permisos';
/** La solicitud del SDK, con esos campos opcionales y el resto comprobado. */
interface FexRequest {
  readonly Cmp: Omit<FexCmp, FexOptionalField> & Partial<Pick<FexCmp, FexOptionalField>>;
}

/** `FEXGetCMP`: "Comprobante inexistente". */
const VOUCHER_NOT_FOUND_ERROR = 1020;

interface FexError {
  readonly ErrCode?: number;
  readonly ErrMsg?: string;
}

interface FexEvent {
  readonly EventCode?: number;
  readonly EventMsg?: string;
}

interface FexResult {
  readonly FEXErr?: FexError;
  readonly FEXEvents?: FexEvent;
}

/**
 * La fecha de la cotizacion viene como `dd/mm/yyyy`; el resto del modulo trabaja con fechas ARCA (`yyyymmdd`).
 * Si ARCA no la informa se descarta: la cotizacion igual sirve.
 */
function parseWsfexQuotationDate(value: string): string | undefined {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);

  if (!match) {
    return undefined;
  }

  // Los tres grupos son obligatorios en la regex: los defaults '' nunca se usan, solo le dicen al tipo que hay string.
  const [, day = '', month = '', year = ''] = match;

  return dayMonthYearToArcaDate(day, month, year);
}

/** Los arrays de `FEXGetCMP` vienen envueltos (`Actividades.Actividad`, `Cmps_asoc.Cmp_asoc`). */
function readRows(value: unknown, key: string): Array<Record<string, unknown>> {
  const wrapper = value as Record<string, unknown> | undefined;

  return asArray(wrapper?.[key] as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
}

function isExportType(value: number | undefined): value is ExportType {
  return value === 1 || value === 2 || value === 4;
}

function mapAssociatedVoucher(row: Record<string, unknown> | undefined): ExportIssuedVoucher['associatedVoucher'] {
  const arcaType = readNumber(row?.Cbte_tipo);
  const number = readNumber(row?.Cbte_nro);
  const pointOfSale = readNumber(row?.Cbte_punto_vta);

  return arcaType && number && pointOfSale
    ? { arcaType, cuit: readNumber(row?.Cbte_cuit) || undefined, number, pointOfSale }
    : undefined;
}

/** Un renglon de `Items.Item`; sin descripcion, cantidad o precio no sirve para repetirlo y se descarta. */
function mapIssuedItem(row: Record<string, unknown>): ExportIssuedItem[] {
  const description = readText(row.Pro_ds);
  const quantity = readNumber(row.Pro_qty);
  const unitPrice = readNumber(row.Pro_precio_uni);

  if (!description || quantity === undefined || unitPrice === undefined) {
    return [];
  }

  return [
    {
      code: readOptionalText(row.Pro_codigo),
      description,
      discount: readNumber(row.Pro_bonificacion) ?? 0,
      quantity,
      total: readNumber(row.Pro_total_item) ?? 0,
      unit: readNumber(row.Pro_umed) ?? DEFAULT_EXPORT_UNIT_CODE,
      unitPrice,
    },
  ];
}

/**
 * Un renglon de `Permisos.Permiso`: `Id_permiso` y `Dst_merc` (tipo `Permiso` del WSDL de WSFEX). Sin ID no es un
 * permiso y se descarta.
 */
function mapIssuedPermit(row: Record<string, unknown>): ExportIssuedPermit[] {
  const permit = readText(row.Id_permiso);

  return permit ? [{ destination: readNumber(row.Dst_merc), permit }] : [];
}

function readSameCurrency(value: unknown): boolean | undefined {
  const text = readText(value).toUpperCase();

  return text === 'S' ? true : text === 'N' ? false : undefined;
}

/** `null` sin numero, tipo de exportacion (uno que conocemos) o moneda: no dice si el comprobante existe. */
function mapIssuedVoucher(row: Record<string, unknown> | null | undefined): ExportIssuedVoucher | null {
  const number = readNumber(row?.Cbte_nro);
  const exportType = readNumber(row?.Tipo_expo);
  const currencyCode = readText(row?.Moneda_Id);

  if (!row || !number || !isExportType(exportType) || !currencyCode) {
    return null;
  }

  // Sin incoterm ARCA devuelve `Incoterms_Ds` en "0": copiado a la nota, seria el error 1641.
  const incoterm = readOptionalText(row.Incoterms);
  const paymentDate = readText(row.Fecha_pago);

  return {
    activities: readRows(row.Actividades, 'Actividad').flatMap((activity) => readNumber(activity.Id) ?? []),
    arcaType: readNumber(row.Cbte_tipo) ?? 0,
    associatedVoucher: mapAssociatedVoucher(readRows(row.Cmps_asoc, 'Cmp_asoc')[0]),
    cae: readOptionalText(row.Cae),
    caeExpiration: readOptionalText(row.Fch_venc_Cae),
    clientAddress: readText(row.Domicilio_cliente),
    // El WSDL lo hace obligatorio (`ClsFEXGetCMPR`): un 0 es que la E fue solo con el ID impositivo (1580).
    clientCountryCuit: readNumber(row.Cuit_pais_cliente) || undefined,
    clientName: readText(row.Cliente),
    clientTaxId: readOptionalText(row.Id_impositivo),
    commercialObservations: readOptionalText(row.Obs_comerciales),
    currencyCode,
    date: readText(row.Fecha_cbte),
    destinationCountry: readNumber(row.Dst_cmp) ?? 0,
    exchangeRate: readNumber(row.Moneda_ctz) ?? 0,
    exportType,
    incoterm,
    incotermDescription: incoterm ? readOptionalText(row.Incoterms_Ds) : undefined,
    items: readRows(row.Items, 'Item').flatMap(mapIssuedItem),
    language: readNumber(row.Idioma_cbte),
    number,
    observations: readOptionalText(row.Obs),
    paymentDate: isValidArcaDate(paymentDate) ? paymentDate : undefined,
    paymentTerms: readOptionalText(row.Forma_pago),
    // Como los items: sin `Permisos`, no tiene (ARCA devuelve el comprobante entero).
    permits: readRows(row.Permisos, 'Permiso').flatMap(mapIssuedPermit),
    pointOfSale: readNumber(row.Punto_vta) ?? 0,
    // El WSDL lo hace obligatorio (`ClsFEXGetCMPR`): un 0 es que ARCA no lo tiene.
    requestId: readNumber(row.Id) || undefined,
    result: readOptionalText(row.Resultado),
    sameCurrency: readSameCurrency(row.CanMisMonExt),
    total: readNumber(row.Imp_total) ?? 0,
  };
}

/** `detalles` de un error de WSFEX. */
function exportErrorDetails(error: FexError): Record<string, unknown> {
  return { errores: [{ codigo: error.ErrCode, mensaje: readText(error.ErrMsg) }] };
}

/** WSFEX no lanza: devuelve `FEXErr` con codigo 0 cuando salio todo bien. */
function assertNoError(result: FexResult | undefined, operation: string, suggestion?: string): void {
  const error = result?.FEXErr;

  if (error?.ErrCode) {
    throw new AppError(`ARCA devolvió un error al consultar ${operation}: ${readText(error.ErrMsg) || error.ErrCode}`, {
      code: 'ARCA_EXPORT_ERROR',
      details: exportErrorDetails(error),
      suggestion,
    });
  }
}

/** El bloque `Auth` de WSFEX (token, firma y CUIT), recien pedido a WSAA o tomado del ticket guardado. */
export type WsfexAuthenticator = () => Promise<{
  readonly Cuit: number;
  readonly Sign: string;
  readonly Token: string;
}>;

export class ArcaExportGateway implements ExportGateway {
  /** Sin `authenticate` no se puede consultar el ultimo numero: ver `getLastVoucherNumber`. */
  public constructor(
    private readonly arca: Arca,
    private readonly authenticate?: WsfexAuthenticator,
  ) {}

  /** Todas las llamadas autentican en WSAA: si el certificado no esta autorizado a wsfex, el error lo dice. */
  private async call<T>(request: (service: Arca['wsfexService']) => Promise<T>): Promise<T> {
    try {
      return await request(this.arca.wsfexService);
    } catch (error) {
      return rethrowIfNotAuthorized(error, {
        code: 'WSFEX_SERVICE_NOT_AUTHORIZED',
        message: NOT_AUTHORIZED_MESSAGE,
        suggestion: AUTHORIZE_SERVICE_SUGGESTION,
      });
    }
  }

  /**
   * Una lectura. Las que van a la vez esperan el mismo login (`installSharedLogin`, en la fabrica). `authorize` no pasa
   * por aca.
   */
  private read<T>(request: (service: Arca['wsfexService']) => Promise<T>): Promise<T> {
    return this.call(request);
  }

  /**
   * La unica llamada que emite. Un rechazo viene en `FEXResultAuth`, no como excepcion.
   *
   * El WSDL tipa `Permisos` como obligatorio, pero ARCA lo rechaza cuando `Permiso_existente` es `N` (error
   * 1720) y en los tipos de exportacion 2 y 4 pide ese campo vacio (error 1550): sin permisos el `Cmp` no trae la
   * clave y el serializador de SOAP omite los campos ausentes. El `as` es solo por esos: ver `FexRequest`.
   */
  public async authorize(payload: SdkRequest<ExportVoucherPayload, FexCmp>): Promise<ExportAuthorizationAnswer> {
    const request: FexRequest = { Cmp: payload };

    const output = await this.call((service) => service.authorize(request as IFEXAuthorizeInput));

    // Fuera de `call`: un fallo al leer no es que el certificado no este autorizado.
    return readExportAnswer(output);
  }

  /**
   * `FEXCheck_Permiso` devuelve `Status` (`OK` o `NO`) para el permiso y el destino de la mercaderia. En testing
   * contesta `OK` a cualquier permiso no vacio: no lo compara con la Aduana (probado en testing).
   */
  public async checkPermit(permit: string, destinationCountry: number): Promise<string> {
    const data = (
      await this.read((service) => service.checkPermiso({ Dst_merc: destinationCountry, ID_Permiso: permit }))
    ).FEXCheck_PermisoResult;

    assertNoError(data, `el permiso de embarque ${permit}`);

    return readText(data?.FEXResultGet?.Status).toUpperCase();
  }

  /**
   * La tabla de actividades de WSFEX es propia: tiene menos codigos que la del padron y el `Cmp` solo acepta los
   * suyos. El WSDL no la tipa (devuelve `ClsFEXResponse_ActividadTipo`), asi que se lee como array tolerante.
   */
  public async getActivities(): Promise<ExportActivity[]> {
    const data = (await this.read((service) => service.getParamActividades({}))).FEXGetPARAM_ActividadesResult;

    assertNoError(data, 'las actividades');

    const rows = (data?.FEXResultGet as { ClsFEXResponse_ActividadTipo?: unknown } | undefined)
      ?.ClsFEXResponse_ActividadTipo;

    return asArray(
      rows as Array<{ Desc?: unknown; Id?: unknown }> | { Desc?: unknown; Id?: unknown } | undefined,
    ).flatMap((row) => {
      const id = Number(row?.Id);
      const name = readText(row?.Desc);

      return Number.isInteger(id) && id > 0 ? [{ id, name }] : [];
    });
  }

  /**
   * `FEXGetCMP` devuelve el comprobante completo, aunque el tipo del SDK solo declare la numeracion: se lee como
   * registro tolerante. A diferencia de `FEXGetLast_CMP`, lleva el `Cmp` fuera de `Auth`, asi que el SDK no lo pisa.
   * Un comprobante que no existe vuelve con el error 1020 y un `FEXResultGet` en ceros (probado en testing). Solo el
   * 1020 es "no existe", como el 602 en A, B y C: sin el y sin los datos es `ARCA_VOUCHER_QUERY_ERROR` (ERR-15), y otro
   * error es un `VoucherQueryError` con el codigo `ARCA_EXPORT_ERROR` (ARQ-22).
   */
  public async getVoucher(query: ExportVoucherQuery): Promise<ExportIssuedVoucher | null> {
    const data = (
      await this.read((service) =>
        service.getCmp({ Cmp: { Cbte_nro: query.number, Cbte_tipo: query.arcaType, Punto_vta: query.pointOfSale } }),
      )
    )?.FEXGetCMPResult;

    if (data?.FEXErr?.ErrCode === VOUCHER_NOT_FOUND_ERROR) {
      return null;
    }

    const { number, pointOfSale } = query;
    const error = data?.FEXErr;

    // Como en A, B y C: no se sabe si existe, y con esta consulta se verifica una emision incierta (ARQ-22).
    if (error?.ErrCode) {
      throw voucherQueryError({
        as: { code: 'ARCA_EXPORT_ERROR', details: exportErrorDetails(error) },
        errors: [{ code: error.ErrCode, msg: readText(error.ErrMsg) }],
        number,
        pointOfSale,
      });
    }

    const row = data?.FEXResultGet as Record<string, unknown> | null | undefined;
    const voucher = mapIssuedVoucher(row);

    if (!voucher) {
      const cae = readNumber(row?.Cbte_nro) === number ? readRejectedCae(row?.Cae) : null;

      throw cae === null
        ? voucherQueryError({ errors: [], number, pointOfSale })
        : unreadableVoucherError({ cae, number, pointOfSale });
    }

    return voucher;
  }

  public async getCurrencies(): Promise<ExportCurrency[]> {
    const data = (await this.read((service) => service.getParamMon({}))).FEXGetPARAM_MONResult;

    assertNoError(data, 'las monedas');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_Mon).flatMap((row) => {
      const code = readText(row.Mon_Id);

      return code ? [{ code, name: readText(row.Mon_Ds) }] : [];
    });
  }

  public async getDestinationCountries(): Promise<ExportCountry[]> {
    const data = (await this.read((service) => service.getParamDstPais({}))).FEXGetPARAM_DST_paisResult;

    assertNoError(data, 'los países de destino');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_DST_pais).flatMap((row) => {
      const code = Number(row.DST_Codigo);
      const name = readText(row.DST_Ds);

      return Number.isInteger(code) && name ? [{ code, name }] : [];
    });
  }

  public async getDestinationCountryCuits(): Promise<ExportCountryCuit[]> {
    const data = (await this.read((service) => service.getParamDstCuit({}))).FEXGetPARAM_DST_CUITResult;

    assertNoError(data, 'los CUIT de países');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_DST_cuit).flatMap((row) => {
      const cuit = Number(row.DST_CUIT);
      const countryName = readText(row.DST_Ds);

      return Number.isInteger(cuit) && countryName ? [{ countryName, cuit }] : [];
    });
  }

  /** Los tipos de exportacion como los da ARCA, para mostrarlos: la E se valida contra `EXPORT_TYPES`. */
  public async getExportTypes(): Promise<ExportTypeEntry[]> {
    const data = (await this.read((service) => service.getParamTipoExpo({}))).FEXGetPARAM_Tipo_ExpoResult;

    assertNoError(data, 'los tipos de exportación');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_Tex).flatMap((row) => {
      const id = readNumber(row?.Tex_Id);

      return id !== undefined && Number.isInteger(id)
        ? [{ id, name: readText(row.Tex_Ds), validTo: readOptionalDate(row.Tex_vig_hasta) }]
        : [];
    });
  }

  public async getIncoterms(): Promise<ExportIncoterm[]> {
    const data = (await this.read((service) => service.getParamIncoterms({}))).FEXGetPARAM_IncotermsResult;

    assertNoError(data, 'los incoterms');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_Inc).flatMap((row) => {
      const code = readText(row.Inc_Id);

      return code ? [{ code, name: readText(row.Inc_Ds), validTo: readOptionalDate(row.Inc_vig_hasta) }] : [];
    });
  }

  public async getLanguages(): Promise<ExportLanguage[]> {
    const data = (await this.read((service) => service.getParamIdiomas({}))).FEXGetPARAM_IdiomasResult;

    assertNoError(data, 'los idiomas');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_Idi).flatMap((row) => {
      const id = Number(row.Idi_Id);

      return Number.isInteger(id)
        ? [{ id, name: readText(row.Idi_Ds), validTo: readOptionalDate(row.Idi_vig_hasta) }]
        : [];
    });
  }

  /**
   * `FEXGetPARAM_PtoVenta`: numero, `Pve_Bloqueado` (`S`/`N`) y `Pve_FchBaja` (`yyyymmdd`, o `NULL` si sigue activo).
   * El SDK tipa `ClsFEXResponse_PtoVenta` como array, pero SOAP manda uno solo sin array. A diferencia de
   * `FEParamGetPtosVenta`, no trae el tipo de emision: va sin `emissionType`.
   */
  public async getSalesPoints(): Promise<SalesPoint[]> {
    const data = (await this.read((service) => service.getParamPtoVenta({}))).FEXGetPARAM_PtoVentaResult;

    assertNoError(data, 'los puntos de venta');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_PtoVenta).flatMap((row) => {
      const number = readNumber(row?.Pve_Nro);

      return number !== undefined && Number.isInteger(number) && number > 0
        ? [
            {
              blocked: readText(row.Pve_Bloqueado).toUpperCase() === 'S',
              closedOn: readOptionalDate(row.Pve_FchBaja),
              number,
            },
          ]
        : [];
    });
  }

  public async getUnits(): Promise<ExportUnit[]> {
    const data = (await this.read((service) => service.getParamUMed({}))).FEXGetPARAM_UMedResult;

    assertNoError(data, 'las unidades de medida');

    return asArray(data?.FEXResultGet?.ClsFEXResponse_UMed).flatMap((row) => {
      const id = Number(row.Umed_Id);

      return Number.isInteger(id)
        ? [{ id, name: readText(row.Umed_Ds), validTo: readOptionalDate(row.Umed_vig_hasta) }]
        : [];
    });
  }

  /**
   * `FEXGetLast_CMP` lleva `Pto_venta` y `Cbte_Tipo` dentro de `Auth`, pero `@arcasdk/core` arma
   * `{ Auth: {Token, Sign, Cuit}, ...params }`: si los mandamos en un `Auth` propio, el suyo se pierde, y sin ellos ARCA
   * contesta 1606 (ralcorta/arcasdk#238 lo arregla y sigue abierto). Con el `Auth` completo, token y firma incluidos,
   * el nuestro gana y llega entero.
   */
  public async getLastVoucherNumber(
    arcaType: number,
    pointOfSale: number,
    purpose: LastNumberPurpose = 'consultar',
  ): Promise<number> {
    if (!this.authenticate) {
      throw new AppError('El gateway de WSFEX se creó sin autenticador: no puede consultar el último número.', {
        code: 'UNEXPECTED_ERROR',
      });
    }

    const { authenticate } = this;
    const data = (
      await this.call(async (service) => {
        const auth = await authenticate();

        return service.getLastCmp({
          Auth: { ...auth, Cbte_Tipo: arcaType, Pto_venta: pointOfSale },
        });
      })
    ).FEXGetLast_CMPResult;

    assertNoError(data, 'el último número', lastNumberErrorSuggestion(purpose));

    const last = readLastNumber(data?.FEXResult_LastCMP?.Cbte_nro);

    if (last === undefined) {
      throw missingLastNumberError({ arcaType, code: 'ARCA_EXPORT_ERROR', pointOfSale, purpose });
    }

    return last;
  }

  public async getLastRequestId(): Promise<number> {
    const data = (await this.read((service) => service.getLastId({}))).FEXGetLast_IDResult;

    // Solo se pide al facturar.
    assertNoError(data, 'el último ID de solicitud', lastNumberErrorSuggestion('emitir'));

    // El WSDL hace obligatorio `Id` (`ClsFEXResponse_LastID`, minOccurs="1"), como `Cbte_nro`: sin el, o ilegible, no se
    // inventa el 1 (ARQ-24). El 0 vale: un CUIT que todavia no pidio ninguno.
    const last = readLastNumber(data?.FEXResultGet?.Id);

    if (last === undefined) {
      throw missingLastRequestIdError();
    }

    return last;
  }

  /**
   * La cotizacion de la `E` es la de aduana, que WSFEX publica una vez por dia: `FEXGetPARAM_MON_CON_COTIZACION`
   * devuelve por moneda la de `arcaDate` o una anterior, con el dia al que corresponde; no siempre es la ultima
   * publicada hasta ese dia (`readExportQuotations`). `Fecha_CTZ` va en
   * `yyyymmdd`: con guiones ARCA contesta el error 2054.
   */
  public async getQuotations(arcaDate: string): Promise<ExportQuotation[]> {
    const data = (await this.read((service) => service.getParamMonConCotizacion({ Fecha_CTZ: arcaDate })))
      .FEXGetPARAM_MON_CON_COTIZACIONResult;

    assertNoError(data, `las cotizaciones al ${formatArcaDateAsArgentineDate(arcaDate)}`);

    return asArray(data?.FEXResultGet?.ClsFEXResponse_Mon_CON_Cotizacion).flatMap((row) => {
      const code = readText(row.Mon_Id);
      const rate = Number(row.Mon_ctz);

      return code && Number.isFinite(rate) && rate > 0
        ? [{ code, date: parseWsfexQuotationDate(readText(row.Fecha_ctz)), rate }]
        : [];
    });
  }
}
