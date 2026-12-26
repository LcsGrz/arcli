import type { ArcaServices } from '../arca/services/index.js';
import type { FECAEDetRequest, FECAERequest } from '../arca/services/wsfe/types.js';
import { ArcaError } from '../arca/transport/errors.js';
import { FCE_CODES } from '../helpers/invoices/mapping.js';
import { fceDates, fechasValidas } from '../helpers/invoices/validate.js';
import { addDays, fromArcaDate, toArcaDate, todayInArgentina } from '../helpers/validation/dates.js';

/** Lo que le pasa a la próxima emisión. */
export type Falla =
  /** Llega más tarde: ARCA no la tiene hasta `entregarDemorados()`. Si no se llama, es una que no llegó nunca. */
  | { readonly tipo: 'llega tarde' }
  /** Otro sistema emite con ese número entre que el SDK lo pide y lo usa. */
  | { readonly tipo: 'numero tomado' }
  /** ARCA la procesa, y la conexión se corta antes de la respuesta. */
  | { readonly tipo: 'respuesta perdida' }
  /** No hay conexión: no sale. */
  | { readonly tipo: 'sin conexion' }
  /** ARCA rechaza el primer comprobante del pedido, y con él los que van detrás. */
  | { readonly codigo: number; readonly mensaje?: string; readonly tipo: 'rechazo' };

interface Issued {
  readonly cae: string;
  readonly detail: FECAEDetRequest;
  readonly dueDate: string;
}

interface Reason {
  readonly Code: number;
  readonly Msg: string;
}

type Handler<Operation extends keyof ArcaServices['wsfe']> = (
  pedido: NonNullable<Parameters<ArcaServices['wsfe'][Operation]>[0]>,
) => object;

/** El valor real de ARCA. */
const MAX_PER_REQUEST = 250;
/** Los días que vale un CAE. */
const CAE_DAYS = 10;
const C_TYPES: ReadonlySet<number> = new Set([11, 12, 13, 15]);
const PRODUCTS = 1;

export const cents = (amount: number): number => Math.round(amount * 100);
const todayAsArcaDate = (): string => toArcaDate(todayInArgentina(Date.now()));

function checkTotal({ ImpIVA, ImpNeto, ImpOpEx, ImpTotal, ImpTotConc, ImpTrib }: FECAEDetRequest): Reason | undefined {
  const parts = [ImpIVA, ImpNeto, ImpOpEx, ImpTotConc, ImpTrib].reduce((sum, part) => sum + cents(part), 0);

  return cents(ImpTotal) === parts
    ? undefined
    : { Code: 10048, Msg: "El campo 'Importe Total' ImpTotal, debe ser igual a la suma de sus partes" };
}

export const lost = (): ArcaError =>
  new ArcaError('SIN_CONEXION', 'Simulado: la conexión se cortó después de mandar el pedido.', { enviado: true });

export const late = (): ArcaError =>
  new ArcaError('PLAZO_VENCIDO', 'Simulado: ARCA no contestó a tiempo.', { enviado: true });
export const offline = (): ArcaError =>
  new ArcaError('SIN_CONEXION', 'Simulado: no hay conexión con ARCA.', { enviado: false });

/**
 * El wsfe de mentira: lleva la numeración y guarda lo emitido. De las reglas de ARCA controla el número, la fecha y que
 * los importes sumen el total. Para otro rechazo está `provocar`.
 */
export class SimulatedWsfe {
  public readonly operations = {
    FECAESolicitar: ({ FeCAEReq = {} }) => ({ FECAESolicitarResult: this.request(FeCAEReq) }),
    FECompConsultar: ({ FeCompConsReq }) => {
      const { CbteNro = 0, CbteTipo = 0, PtoVta = 0 } = FeCompConsReq ?? {};
      const found = this.seriesOf(PtoVta, CbteTipo).find(
        ({ detail }) => detail.CbteDesde <= CbteNro && CbteNro <= detail.CbteHasta,
      );

      return {
        FECompConsultarResult: found
          ? {
              ResultGet: {
                ...found.detail,
                CbteTipo,
                CodAutorizacion: found.cae,
                EmisionTipo: 'CAE',
                FchVto: found.dueDate,
                PtoVta,
                Resultado: 'A',
              },
            }
          : {
              Errors: {
                Err: [{ Code: 602, Msg: 'No existen datos en nuestros registros para los parametros ingresados.' }],
              },
            },
      };
    },
    FECompTotXRequest: () => ({ FECompTotXRequestResult: { RegXReq: MAX_PER_REQUEST } }),
    FECompUltimoAutorizado: ({ CbteTipo, PtoVta }) => ({
      FECompUltimoAutorizadoResult: { CbteNro: this.lastNumber(PtoVta, CbteTipo), CbteTipo, PtoVta },
    }),
    FEDummy: () => ({ FEDummyResult: { AppServer: 'OK', AuthServer: 'OK', DbServer: 'OK' } }),
  } satisfies { readonly [Operation in keyof ArcaServices['wsfe']]?: Handler<Operation> };

  private approved = 0;
  private late: FECAERequest[] = [];
  private readonly series = new Map<string, Issued[]>();

  /** Las fallas son una sola lista para todos los servicios que emiten. */
  public constructor(private readonly failures: Falla[]) {}

  public deliverLate(): void {
    const requests = this.late;

    this.late = [];
    requests.forEach((request) => this.process(request));
  }

  private request(request: FECAERequest): object {
    const failure = this.failures.shift();

    switch (failure?.tipo) {
      case 'llega tarde':
        this.late.push(request);
        throw late();
      case 'numero tomado':
        this.takeNumber(request);

        return this.process(request);
      case 'rechazo':
        return this.process(request, { Code: failure.codigo, Msg: failure.mensaje ?? 'Rechazo simulado.' });
      case 'respuesta perdida':
        this.process(request);
        throw lost();
      case 'sin conexion':
        throw offline();
      case undefined:
        return this.process(request);
    }
  }

  private process({ FeCabReq, FeDetReq }: FECAERequest, rejection?: Reason): object {
    const { CbteTipo = 0, PtoVta = 0 } = FeCabReq ?? {};
    const details = FeDetReq?.FECAEDetRequest ?? [];
    let error: Reason | undefined;
    let stopped = false;
    const answers = details.map((detail) => {
      const { CbteDesde, CbteFch, CbteHasta, Concepto, DocNro, DocTipo } = detail;
      const base = { CbteDesde, CbteFch, CbteHasta, Concepto, DocNro, DocTipo };
      const rejected = { ...base, CAE: '', CAEFchVto: '', Resultado: 'R' };

      // Lo que va detrás de un rechazo se rechaza también, y ARCA no dice por qué.
      if (stopped) return rejected;

      const outOfTurn = rejection ? undefined : this.checkTurn(PtoVta, CbteTipo, detail);
      const observation = rejection ?? checkTotal(detail);

      if (outOfTurn || observation) {
        stopped = true;
        error = outOfTurn;

        return outOfTurn || !observation ? rejected : { ...rejected, Observaciones: { Obs: [observation] } };
      }

      const { cae, dueDate } = this.approve(PtoVta, CbteTipo, detail);

      return { ...base, CAE: cae, CAEFchVto: dueDate, Resultado: 'A' };
    });
    const results = new Set(answers.map(({ Resultado }) => Resultado));

    return {
      ...(error ? { Errors: { Err: [error] } } : {}),
      FeCabResp: { CantReg: details.length, CbteTipo, PtoVta, Resultado: results.size > 1 ? 'P' : [...results][0] },
      FeDetResp: { FECAEDetResponse: answers },
    };
  }

  /** El número y la fecha. ARCA lo contesta en `Errors`, y los demás rechazos en `Observaciones`. */
  private checkTurn(
    pointOfSale: number,
    type: number,
    { CbteDesde, CbteFch, Concepto }: FECAEDetRequest,
  ): Reason | undefined {
    const fecha = fromArcaDate(CbteFch);

    if (CbteFch === undefined || fecha === undefined) {
      return { Code: 10016, Msg: 'Campo CbteFch No corresponde a una fecha valida con formato YYYYMMDD' };
    }

    const last = this.seriesOf(pointOfSale, type).at(-1)?.detail.CbteFch ?? '';
    const isFce = Object.values(FCE_CODES).some((codes) => Object.values(codes).includes(type));
    const { desde, hasta } = isFce
      ? fceDates(todayInArgentina(Date.now()))
      : fechasValidas(Concepto === PRODUCTS ? 'productos' : 'servicios');

    return CbteDesde !== this.lastNumber(pointOfSale, type) + 1 || CbteFch < last || fecha < desde || fecha > hasta
      ? {
          Code: 10016,
          Msg: 'El numero o fecha del comprobante no se corresponde con el proximo a autorizar. Consultar metodo FECompUltimoAutorizado.',
        }
      : undefined;
  }

  private approve(pointOfSale: number, type: number, detail: FECAEDetRequest): Issued {
    this.approved += 1;

    const issued = {
      cae: `75${String(this.approved).padStart(12, '0')}`,
      detail,
      dueDate: toArcaDate(addDays(todayInArgentina(Date.now()), CAE_DAYS)),
    };

    this.seriesOf(pointOfSale, type).push(issued);

    return issued;
  }

  /** Otro comprobante, de otro sistema, con el número que venía en el pedido. */
  private takeNumber({ FeCabReq, FeDetReq }: FECAERequest): void {
    const { CbteTipo = 0, PtoVta = 0 } = FeCabReq ?? {};
    const numero = this.lastNumber(PtoVta, CbteTipo) + 1;
    const first = FeDetReq?.FECAEDetRequest?.[0];

    this.approve(PtoVta, CbteTipo, {
      CbteDesde: numero,
      CbteFch: first?.CbteFch ?? todayAsArcaDate(),
      CbteHasta: numero,
      Concepto: PRODUCTS,
      CondicionIVAReceptorId: 5,
      DocNro: 0,
      DocTipo: 99,
      ImpIVA: 0,
      ImpNeto: C_TYPES.has(CbteTipo) ? 1 : 0,
      ImpOpEx: C_TYPES.has(CbteTipo) ? 0 : 1,
      ImpTotal: 1,
      ImpTotConc: 0,
      ImpTrib: 0,
      MonCotiz: 1,
      MonId: 'PES',
    });
  }

  private lastNumber(pointOfSale: number, type: number): number {
    return this.seriesOf(pointOfSale, type).at(-1)?.detail.CbteHasta ?? 0;
  }

  private seriesOf(pointOfSale: number, type: number): Issued[] {
    const key = `${pointOfSale}-${type}`;
    const series = this.series.get(key) ?? [];

    this.series.set(key, series);

    return series;
  }
}
