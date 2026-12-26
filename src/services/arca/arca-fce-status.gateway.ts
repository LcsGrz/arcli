import type { Arca } from '@arcasdk/core';

import { asArray } from '../../lib/arrays/as-array';
import { arcaDateToIsoDate, isoDateToArcaDate, isValidArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { FCE_REGISTRY_STATES } from '../../modules/fce/fce-registry';
import type { FceStatusGateway, FceStatusQuery, FceStatusVoucher } from '../../modules/fce/fce-status';
import { toCents } from '../../modules/vouchers/voucher-record.values';

import { FCE_NOT_AUTHORIZED } from './arca-fce-obligation.gateway';
import { rethrowIfNotAuthorized } from './not-authorized';
import { readNumber, readOptionalText, readText } from './soap-values';

type SdkService = Arca['wsfecredService'];
type SdkRequest = Parameters<SdkService['consultarComprobantes']>[0];
type SdkResult = Awaited<ReturnType<SdkService['consultarComprobantes']>>['consultarCmpReturn'];
type SdkVoucher = SdkResult['arrayComprobantes']['comprobante'][number];

/** Un `xsd:date`: el SDK lo da como `Date` a las 0 UTC, aunque lo declare texto. */
function readDay(value: unknown): string | undefined {
  const day = isoDateToArcaDate(readInstant(value)?.slice(0, 10) ?? '');

  return isValidArcaDate(day) ? arcaDateToIsoDate(day) : undefined;
}

/** Un `xsd:dateTime`, `Date` o texto, en ISO UTC. */
function readInstant(value: unknown): string | undefined {
  const date = value instanceof Date ? value : new Date(readText(value));

  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** El CUIT, que viene como texto aunque el SDK lo declare número. */
const readCuit = (value: unknown) => String(readNumber(value) ?? '');

/** `TipoAceptacionSimpleType` del WSDL. */
function readAcceptance(value: unknown): FceStatusVoucher['aceptacion'] {
  const acceptance = readText(value);

  return acceptance === 'Tacita' ? 'tacita' : acceptance === 'Expresa' ? 'expresa' : undefined;
}

function statusError(reason: string, errores: ReadonlyArray<{ codigo: number | string; mensaje: string }> = []) {
  return new AppError(`ARCA no pudo informar el estado de las FCE: ${reason}`, {
    code: 'FCE_STATUS_ERROR',
    details: { errores },
  });
}

function toVoucher(raw: SdkVoucher, rol: FceStatusQuery['rol']): FceStatusVoucher {
  const issued = rol === 'emisor';
  const cuit = readCuit(issued ? raw.cuitReceptor : raw.cuitEmisor);
  const estado = FCE_REGISTRY_STATES.find((state) => state === readText(raw.estado?.estado));
  const estadoDesde = readInstant(raw.estado?.fechaHoraEstado);
  const fecha = readDay(raw.fechaEmision);
  const numero = readNumber(raw.nroCmp);
  const puntoVenta = readNumber(raw.ptovta);
  const tipo = readNumber(raw.codTipoCmp);
  const total = readNumber(raw.importeTotal);

  // El WSDL los manda siempre. Sin uno no se sabe qué comprobante es o en qué está: se dice, no se saltea.
  if (
    !cuit ||
    !estado ||
    !estadoDesde ||
    !fecha ||
    numero === undefined ||
    puntoVenta === undefined ||
    tipo === undefined ||
    total === undefined
  ) {
    throw statusError('mandó un comprobante con datos que no se pueden leer.');
  }

  return {
    aceptacion: readAcceptance(raw.tipoAcep),
    contraparte: { cuit, nombre: readOptionalText(issued ? raw.razonSocialRecep : raw.razonSocialEmi) },
    estado,
    estadoDesde,
    fecha,
    moneda: readText(raw.codMoneda),
    numero,
    puntoVenta,
    tipo,
    totalCentavos: toCents(total),
    vencimiento: readDay(raw.fechaVenAcep),
  };
}

export class ArcaFceStatusGateway implements FceStatusGateway {
  public constructor(private readonly arca: Arca) {}

  /** ARCA da las páginas de a una: se piden hasta que no haya más. */
  public async listVouchers(query: FceStatusQuery): Promise<FceStatusVoucher[]> {
    const found = new Map<string, FceStatusVoucher>();
    let page: number | undefined;

    for (;;) {
      const result = await this.getPage(query, page);
      const before = found.size;

      for (const raw of asArray(result.arrayComprobantes?.comprobante)) {
        const voucher = toVoucher(raw, query.rol);

        found.set([voucher.contraparte.cuit, voucher.tipo, voucher.puntoVenta, voucher.numero].join('-'), voucher);
      }

      if (readText(result.hayMas) !== 'S') {
        return [...found.values()];
      }

      // Una página sin nada nuevo repetiría el pedido para siempre, y cortar ahí daría una lista incompleta.
      if (found.size === before) {
        throw statusError('dice que hay más comprobantes, pero no los manda. Probá con menos días.');
      }

      page = (readNumber(result.nroPagina) ?? page ?? 1) + 1;
    }
  }

  private async getPage({ cuit, estado, periodo, rol }: FceStatusQuery, page?: number): Promise<SdkResult> {
    // En el orden del WSDL (`ConsultarComprobanteRequestType`).
    const request: Partial<SdkRequest> = {
      rolCUITRepresentada: rol === 'emisor' ? 'Emisor' : 'Receptor',
      ...(cuit !== undefined && { CUITContraparte: Number(cuit) }),
      ...(estado !== undefined && { estadoCmp: estado }),
      fecha: { tipo: 'Emision', desde: periodo.desde, hasta: periodo.hasta },
      ...(page !== undefined && { nroPagina: page }),
    };
    let result: SdkResult;

    try {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- el SDK declara obligatorios los filtros, que en el WSDL son opcionales
      result = (await this.arca.wsfecredService.consultarComprobantes(request as SdkRequest)).consultarCmpReturn;
    } catch (error) {
      return rethrowIfNotAuthorized(error, FCE_NOT_AUTHORIZED);
    }

    const errors = [
      ...asArray(result.arrayErrores?.codigoDescripcion),
      ...asArray(result.arrayErroresFormato?.codigoDescripcionString),
    ].map(({ codigo, descripcion }) => ({ codigo, mensaje: descripcion }));

    if (errors.length > 0) {
      throw statusError(errors.map(({ codigo, mensaje }) => `${codigo} ${mensaje}`).join('; '), errors);
    }

    return result;
  }
}
