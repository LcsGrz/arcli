import type { ArcaServices } from '../../arca/services/index.js';
import type { Answer, QueryOptions, WriteOptions } from '../../arca/services/operation.js';
import type {
  ArrayCodigosDescripcionesStringType,
  ArrayCodigosDescripcionesType,
  ComprobanteType,
  ConsultarComprobanteRequestType,
  CuentaCorrienteType,
  IdComprobanteType,
} from '../../arca/services/wsfecred/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { fromCents, readDecimal, toCents } from '../amounts/decimal.js';
import { assertNoErrors, beforeIssuing, toArcaError } from '../invoices/issue.js';
import type { Motivo } from '../invoices/types.js';
import { todayInArgentina } from '../validation/dates.js';
import { isCuit, isDate } from '../validation/shape.js';

import type {
  AceptacionFce,
  ComprobanteFce,
  CuentaFce,
  EstadoCuentaFce,
  EstadoFce,
  FiltroFce,
  IdentidadFce,
  MotivoRechazo,
  ObligacionFce,
  PagoFce,
  ResultadoFce,
} from './types.js';

export interface ConsultasFce {
  /** Si a ese receptor, por ese monto en pesos, hay que hacerle FCE. */
  readonly corresponde: (
    datos: { readonly cuit: number | string; readonly fecha?: string; readonly monto: number },
    opciones?: QueryOptions,
  ) => Promise<ObligacionFce>;
  /** El estado de una factura con su cuenta corriente: notas, saldo y retenciones. `undefined` si ARCA no la tiene. */
  readonly cuenta: (factura: IdentidadFce, opciones?: QueryOptions) => Promise<CuentaFce | undefined>;
  /** Las que hiciste, facturas y notas, de a una página de ARCA. */
  readonly emitidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
  /** Las que te hicieron. */
  readonly recibidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
}

/** Contesta quien compra. Un rechazo de ARCA o una duda no son una excepción: se mira `estado`. */
export interface Fce extends ConsultasFce {
  /** Acepta la factura con las notas que no se rechazaron. No se puede deshacer. */
  readonly aceptar: (
    factura: IdentidadFce,
    aceptacion: AceptacionFce,
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
  /** Avisa que se pagó del todo una factura ya aceptada. */
  readonly informarPagoTotal: (factura: IdentidadFce, pago: PagoFce, opciones?: WriteOptions) => Promise<ResultadoFce>;
  /** Rechaza la factura entera. No se puede deshacer. */
  readonly rechazar: (
    factura: IdentidadFce,
    motivos: readonly MotivoRechazo[],
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
  /** Rechaza una nota, mientras la factura no esté aceptada: deja de contar en el saldo. */
  readonly rechazarNota: (
    nota: IdentidadFce,
    motivos: readonly MotivoRechazo[],
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
}

type Wsfecred = ArcaServices['wsfecred'];
type Voucher = Answer<ComprobanteType>;
type Account = Answer<CuentaCorrienteType>;
type Rows = Answer<ArrayCodigosDescripcionesType>;

interface Errors {
  readonly arrayErrores?: Rows | undefined;
  readonly arrayErroresFormato?: Answer<ArrayCodigosDescripcionesStringType> | undefined;
}

interface OperationAnswer extends Errors {
  readonly arrayObservaciones?: Rows | undefined;
  readonly resultado?: string | undefined;
}

const ACCOUNT_NOT_FOUND = 1102;
const MIN_REASON = 3;
const CBU = /^\d{22}$/;

const VOUCHER_STATES: Readonly<Record<string, EstadoFce>> = {
  Aceptado: 'aceptado',
  InformadaAgDpto: 'informado al agente de depósito',
  PendienteRecepcion: 'pendiente de recepción',
  Recepcionado: 'recibido',
  Rechazado: 'rechazado',
};
const ACCOUNT_STATES: Readonly<Record<string, EstadoCuentaFce>> = {
  Aceptada: 'aceptada',
  CanceladaTotal: 'cancelada',
  InformadaAgDpto: 'informada al agente de depósito',
  Modificable: 'modificable',
  Rechazada: 'rechazada',
};
const STATE_FILTERS: Readonly<Record<NonNullable<FiltroFce['estado']>, ComprobanteType['estado']['estado']>> = {
  aceptado: 'Aceptado',
  'informado al agente de depósito': 'InformadaAgDpto',
  'pendiente de recepción': 'PendienteRecepcion',
  rechazado: 'Rechazado',
  recibido: 'Recepcionado',
};
const DATE_FILTERS = {
  aceptación: 'Acep',
  emisión: 'Emision',
  'vencimiento de aceptación': 'VenAcep',
  'vencimiento de pago': 'VenPago',
} as const;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const unreadable = (mensaje: string): ArcaError => new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { enviado: true });
const toMotivos = (rows: Rows | undefined): readonly Motivo[] =>
  (rows?.codigoDescripcion ?? []).map(({ codigo = 0, descripcion = '' }) => ({ codigo, mensaje: descripcion }));

/** Los de formato no traen un número: el código va en el mensaje. */
const errorsOf = ({ arrayErrores, arrayErroresFormato }: Errors): readonly Motivo[] => [
  ...toMotivos(arrayErrores),
  ...(arrayErroresFormato?.codigoDescripcionString ?? []).map(({ codigo = '', descripcion = '' }) => ({
    codigo: 0,
    mensaje: `${codigo}: ${descripcion.trim()}`,
  })),
];

function lookUp<Key extends string, Value>(table: Readonly<Record<Key, Value>>, key: Key, name: string): Value {
  if (!Object.hasOwn(table, key)) throw invalid(`${name} tiene que ser uno de: ${Object.keys(table).join(', ')}.`);

  return table[key];
}

function readCuit(value: number | string): number {
  const cuit = String(value).replace(/[-.\s]/g, '');

  if (!isCuit(cuit)) throw invalid('El CUIT no es válido.');

  return Number(cuit);
}

function readDate(value: string): string {
  if (!isDate(value)) throw invalid('Las fechas van AAAA-MM-DD, y tienen que existir.');

  return value;
}

const readId = ({ cuitEmisor, numero, puntoVenta, tipo }: IdentidadFce): IdComprobanteType => ({
  codTipoCmp: tipo,
  CUITEmisor: readCuit(cuitEmisor),
  nroCmp: numero,
  ptoVta: puntoVenta,
});

/** Un dato que ARCA informa siempre: si falta, no se supone. */
function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw unreadable(`ARCA contestó sin un dato de la FCE: ${name}.`);

  return value;
}

const toId = (id: Answer<IdComprobanteType>): IdentidadFce => ({
  cuitEmisor: String(need(id.CUITEmisor, 'CUITEmisor')),
  numero: need(id.nroCmp, 'nroCmp'),
  puntoVenta: need(id.ptoVta, 'ptoVta'),
  tipo: need(id.codTipoCmp, 'codTipoCmp'),
});

const toVoucher = (row: Voucher): ComprobanteFce => ({
  ...(row.tipoAcep ? { aceptacion: row.tipoAcep === 'Tacita' ? 'tácita' : 'expresa' } : {}),
  autorizacion: String(need(row.codAutorizacion, 'codAutorizacion')),
  ...(row.idComprobanteAsociado ? { corrige: toId(row.idComprobanteAsociado) } : {}),
  cotizacion: need(row.cotizacionMoneda, 'cotizacionMoneda'),
  cuenta: need(row.codCtaCte, 'codCtaCte'),
  emisor: { cuit: String(need(row.cuitEmisor, 'cuitEmisor')), nombre: row.razonSocialEmi?.trim() ?? '' },
  estado: VOUCHER_STATES[need(row.estado?.estado, 'estado')] ?? 'desconocido',
  estadoDesde: need(row.estado?.fechaHoraEstado, 'fechaHoraEstado'),
  fecha: need(row.fechaEmision, 'fechaEmision'),
  moneda: need(row.codMoneda, 'codMoneda'),
  motivosRechazo: (row.arrayMotivosRechazo?.motivoRechazo ?? []).map(({ codMotivo = 0, justificacion = '' }) => ({
    codigo: codMotivo,
    justificacion,
  })),
  numero: need(row.nroCmp, 'nroCmp'),
  puntoVenta: need(row.ptovta, 'ptovta'),
  receptor: { cuit: String(need(row.cuitReceptor, 'cuitReceptor')), nombre: row.razonSocialRecep?.trim() ?? '' },
  tipo: need(row.codTipoCmp, 'codTipoCmp'),
  total: need(row.importeTotal, 'importeTotal'),
  ...(row.opcionTransferencia === 'ADC' ? { transferencia: 'ADC' } : {}),
  ...(row.opcionTransferencia === 'SCA' ? { transferencia: 'SCA' } : {}),
  ...(row.fechaVenAcep ? { vencimientoAceptacion: row.fechaVenAcep } : {}),
  ...(row.fechaVenPago ? { vencimientoPago: row.fechaVenPago } : {}),
});

const toAccount = (row: Account): CuentaFce => ({
  codigo: need(row.codCtaCte, 'codCtaCte'),
  cotizacion: need(row.cotizacionMonedaUlt, 'cotizacionMonedaUlt'),
  embargo: row.importeEmbargoPesos ?? 0,
  estado: ACCOUNT_STATES[need(row.estadoCtaCte?.estado, 'estadoCtaCte')] ?? 'desconocida',
  estadoDesde: need(row.estadoCtaCte?.fechaHoraEstado, 'fechaHoraEstado'),
  factura: toVoucher(need(row.factura, 'factura')),
  moneda: need(row.codMoneda, 'codMoneda'),
  notas: (row.arrayNotasDCAsociadas?.comprobante ?? []).map(toVoucher),
  pagado: row.importeCancelado ?? 0,
  retenciones: (row.arrayRetenciones?.retencion ?? []).map(({ codTipo, descMotivo, importe, porcentaje }) => ({
    importe: need(importe, 'importe de la retención'),
    ...(descMotivo ? { motivo: descMotivo } : {}),
    porcentaje: need(porcentaje, 'porcentaje de la retención'),
    tipo: need(codTipo, 'codTipo'),
  })),
  saldo: need(row.saldo, 'saldo'),
  ...(row.saldoAceptado === undefined ? {} : { saldoAceptado: row.saldoAceptado }),
});

function toFilter({ cuit, estado, fecha, tipo }: FiltroFce) {
  return {
    ...(cuit === undefined ? {} : { CUITContraparte: readCuit(cuit) }),
    ...(tipo === undefined ? {} : { codTipoCmp: tipo }),
    ...(estado === undefined ? {} : { estadoCmp: lookUp(STATE_FILTERS, estado, '`estado`') }),
    ...(fecha
      ? {
          fecha: {
            desde: readDate(fecha.desde),
            hasta: readDate(fecha.hasta),
            tipo: lookUp(DATE_FILTERS, fecha.tipo ?? 'emisión', 'El tipo de fecha'),
          },
        }
      : {}),
  };
}

async function* list(
  wsfecred: Wsfecred,
  role: ConsultarComprobanteRequestType['rolCUITRepresentada'],
  filter: ReturnType<typeof toFilter>,
  options: QueryOptions,
): AsyncGenerator<ComprobanteFce, void, void> {
  for (let page = 1; ; page += 1) {
    const { consultarCmpReturn: answer } = await wsfecred.consultarComprobantes(
      { ...filter, nroPagina: page, rolCUITRepresentada: role },
      options,
    );

    if (!answer) throw unreadable('ARCA contestó sin los comprobantes.');

    assertNoErrors(errorsOf(answer));

    const rows = answer.arrayComprobantes?.comprobante ?? [];

    yield* rows.map((row) => toVoucher(row));

    if (answer.hayMas !== 'S' || rows.length === 0) return;
  }
}

/** Los códigos con su descripción, que ARCA pide de vuelta. */
async function describe(
  codes: readonly number[],
  query: Wsfecred['consultarTiposFormasCancelacion'],
  name: string,
): Promise<readonly { readonly codigo: number; readonly descripcion: string }[]> {
  if (codes.length === 0) throw invalid(`Falta ${name}.`);

  const { codigoDescripcionReturn: answer } = await beforeIssuing(query());

  if (!answer?.arrayCodigoDescripcion) {
    const reasons = answer ? errorsOf(answer).map(({ mensaje }) => ` ${mensaje}`) : [];

    throw new ArcaError(
      'ERROR_ARCA',
      `ARCA no mandó la tabla para revisar ${name}. No se mandó nada.${reasons.join(';')}`,
      {
        enviado: false,
      },
    );
  }

  const table = new Map(toMotivos(answer.arrayCodigoDescripcion).map(({ codigo, mensaje }) => [codigo, mensaje]));

  return [...new Set(codes)].map((codigo) => {
    const descripcion = table.get(codigo);

    if (!descripcion) throw invalid(`ARCA no tiene ${name} con el código ${codigo}.`);

    return { codigo, descripcion };
  });
}

/** Una operación sin CAE: que se haya hecho lo dice solo `resultado`. */
async function operate(request: Promise<OperationAnswer>): Promise<ResultadoFce> {
  try {
    const answer = await request;
    const errors = errorsOf(answer);
    const observations = toMotivos(answer.arrayObservaciones);

    if (answer.resultado === 'A' || answer.resultado === 'O') {
      return { estado: 'aprobado', observaciones: [...errors, ...observations] };
    }

    if (answer.resultado === 'R') return { estado: 'rechazado', motivos: [...errors, ...observations] };

    const reasons = errors.map(({ codigo, mensaje }) => ` ${codigo ? `${codigo} ` : ''}${mensaje}`).join(';');

    throw unreadable(`ARCA contestó sin decir si hizo la operación.${reasons ? ` Errores:${reasons}.` : ''}`);
  } catch (reason) {
    const error = toArcaError(reason, true);

    if (!error.enviado) throw error;

    return { error, estado: 'dudoso' };
  }
}

const readAmount = (value: number, name: string): number => fromCents(toCents(readDecimal(value, name, 2)));

export function createFce({ wsfecred }: Pick<ArcaServices, 'wsfecred'>): Fce {
  const find = async (factura: IdentidadFce, options: QueryOptions): Promise<Account | undefined> => {
    const { consultarCtaCteReturn: answer } = await wsfecred.consultarCtaCte(
      { idCtaCte: { idFactura: readId(factura) } },
      options,
    );
    const errors = answer ? errorsOf(answer) : [];

    if (errors.some(({ codigo }) => codigo === ACCOUNT_NOT_FOUND)) return undefined;

    assertNoErrors(errors);

    if (!answer?.ctaCte) throw unreadable('ARCA contestó sin la cuenta corriente ni un error.');

    return answer.ctaCte;
  };

  const describeReasons = async (motivos: readonly MotivoRechazo[]) => {
    if (motivos.some(({ justificacion }) => justificacion.trim().length < MIN_REASON)) {
      throw invalid(`Cada motivo lleva una justificación de ${MIN_REASON} letras o más.`);
    }

    const descriptions = new Map(
      (
        await describe(
          motivos.map(({ codigo }) => codigo),
          wsfecred.consultarTiposMotivosRechazo,
          'el motivo del rechazo',
        )
      ).map(({ codigo, descripcion }) => [codigo, descripcion]),
    );

    return {
      motivoRechazo: motivos.map(({ codigo, justificacion }) => ({
        codMotivo: codigo,
        descMotivo: descriptions.get(codigo) ?? '',
        justificacion: justificacion.trim(),
      })),
    };
  };

  return {
    aceptar: async (factura, aceptacion, opciones = {}) => {
      const { ajuste, cbu, cotizacion, embargo, pago, retenciones = [] } = aceptacion;
      const saldoAceptado = readAmount(aceptacion.saldoAceptado, 'El saldo aceptado');
      const withheld = retenciones.reduce(
        (sum, { importe }) => sum + toCents(readDecimal(importe, 'El importe de la retención', 2)),
        0n,
      );

      if (cbu !== undefined && !CBU.test(cbu)) throw invalid('La CBU son 22 números.');

      // La moneda, las notas que confirma y si lleva CBU salen de la cuenta: ARCA los compara con lo que tiene.
      const found = await beforeIssuing(find(factura, {}));

      if (!found) throw invalid('ARCA no tiene esa factura en el Registro de FCE.');

      const { codigo, factura: invoice, moneda, notas } = await beforeIssuing(Promise.resolve(found).then(toAccount));

      const isPesos = moneda === 'PES';
      const unknown = notas.find(({ estado }) => estado === 'desconocido');

      // Aceptar no se deshace: no se confirma una nota sin saber cómo está.
      if (unknown) {
        throw new ArcaError(
          'RESPUESTA_ILEGIBLE',
          `La nota ${unknown.puntoVenta}-${unknown.numero} tiene un estado que este SDK no conoce. No se mandó nada.`,
          { enviado: false },
        );
      }

      if (!isPesos && cotizacion === undefined) throw invalid(`La factura está en ${moneda}: falta \`cotizacion\`.`);
      if (isPesos && cotizacion !== undefined && cotizacion !== 1) throw invalid('En pesos la cotización es 1.');

      const isOpen = invoice.transferencia === 'SCA';

      if (cbu !== undefined && !isOpen) throw invalid('La CBU va solo si la factura es de circulación abierta (SCA).');

      const formas =
        pago && (await describe(pago.formas, wsfecred.consultarTiposFormasCancelacion, 'la forma de pago'));

      return operate(
        wsfecred
          .aceptarFECred(
            {
              ...(ajuste === undefined
                ? {}
                : { arrayAjustesOperacion: { ajuste: [{ codigo: 1, importe: readAmount(ajuste, 'El ajuste') }] } }),
              ...(notas.length > 0
                ? {
                    arrayConfirmarNotasDC: {
                      confirmarNota: notas.map(({ emisor, estado, numero, puntoVenta, tipo }) => ({
                        acepta: estado === 'rechazado' ? ('N' as const) : ('S' as const),
                        idNota: readId({ cuitEmisor: emisor.cuit, numero, puntoVenta, tipo }),
                      })),
                    },
                  }
                : {}),
              ...(pago && formas
                ? {
                    arrayFormasCancelacion: { codigoDescripcion: formas },
                    importeCancelado: readAmount(pago.importe, 'El importe del pago'),
                    tipoCancelacion: pago.total ? ('TOT' as const) : ('PAR' as const),
                  }
                : {}),
              ...(retenciones.length > 0
                ? {
                    arrayRetenciones: {
                      retencion: retenciones.map(({ importe, motivo, porcentaje, tipo }) => ({
                        codTipo: tipo,
                        ...(motivo === undefined ? {} : { descMotivo: motivo }),
                        importe,
                        porcentaje,
                      })),
                    },
                    importeTotalRetPesos: fromCents(withheld),
                  }
                : {}),
              ...(cbu === undefined ? {} : { CBUComprador: cbu }),
              codMoneda: moneda,
              cotizacionMonedaUlt: cotizacion ?? 1,
              idCtaCte: { codCtaCte: codigo },
              ...(embargo === undefined ? {} : { importeEmbargoPesos: readAmount(embargo, 'El embargo') }),
              ...(isOpen ? { informaCBU: cbu === undefined ? ('N' as const) : ('S' as const) } : {}),
              saldoAceptado,
            },
            opciones,
          )
          .then(({ operacionFECredReturn }) => operacionFECredReturn ?? {}),
      );
    },
    corresponde: async ({ cuit, fecha, monto }, opciones = {}) => {
      const { consultarMontoObligadoRecepcionReturn: answer } = await wsfecred.consultarMontoObligadoRecepcion(
        {
          cuitConsultada: readCuit(cuit),
          fechaEmision: readDate(fecha ?? todayInArgentina(Date.now())),
        },
        opciones,
      );

      assertNoErrors(answer ? errorsOf(answer) : []);

      const desde = answer?.montoDesde;

      if (!answer?.obligado || (answer.obligado === 'S' && desde === undefined)) {
        throw unreadable('ARCA no dijo si el receptor está obligado, o desde qué monto.');
      }

      const obligado = answer.obligado === 'S';

      return {
        corresponde: obligado && desde !== undefined && monto >= desde,
        ...(obligado && desde !== undefined ? { desde } : {}),
        obligado,
      };
    },
    cuenta: async (factura, opciones = {}) => {
      const found = await find(factura, opciones);

      return found && toAccount(found);
    },
    emitidas: (filtro = {}, opciones = {}) => list(wsfecred, 'Emisor', toFilter(filtro), opciones),
    informarPagoTotal: async (factura, pago, opciones = {}) => {
      const idCtaCte = { idFactura: readId(factura) };
      const importeCancelacion = readAmount(pago.importe, 'El importe del pago');
      const codigoDescripcion = await describe(
        pago.formas,
        wsfecred.consultarTiposFormasCancelacion,
        'la forma de pago',
      );

      return operate(
        wsfecred
          .informarCancelacionTotalFECred(
            { arrayFormasCancelacion: { codigoDescripcion }, idCtaCte, importeCancelacion },
            opciones,
          )
          .then(({ operacionFECredReturn }) => operacionFECredReturn ?? {}),
      );
    },
    rechazar: async (factura, motivos, opciones = {}) => {
      const idCtaCte = { idFactura: readId(factura) };
      const arrayMotivosRechazo = await describeReasons(motivos);

      return operate(
        wsfecred
          .rechazarFECred({ arrayMotivosRechazo, idCtaCte }, opciones)
          .then(({ operacionFECredReturn }) => operacionFECredReturn ?? {}),
      );
    },
    rechazarNota: async (nota, motivos, opciones = {}) => {
      const idComprobante = readId(nota);
      const arrayMotivosRechazo = await describeReasons(motivos);

      return operate(
        wsfecred
          .rechazarNotaDC({ arrayMotivosRechazo, idComprobante }, opciones)
          .then(({ rechazarNotaDCReturn }) => rechazarNotaDCReturn ?? {}),
      );
    },
    recibidas: (filtro = {}, opciones = {}) => list(wsfecred, 'Receptor', toFilter(filtro), opciones),
  };
}
