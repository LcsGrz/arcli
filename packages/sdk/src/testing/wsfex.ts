import type { ArcaServices } from '../arca/services/index.js';
import type { ClsFEXRequest } from '../arca/services/wsfex/types.js';
import { addDays, fromArcaDate, toArcaDate, todayInArgentina } from '../helpers/validation/dates.js';

import { cents, type Falla, late, lost, offline } from './wsfe.js';

interface Issued {
  readonly cae: string;
  readonly request: ClsFEXRequest;
}

interface Reason {
  readonly ErrCode: number;
  readonly ErrMsg: string;
}

type Handler<Operation extends keyof ArcaServices['wsfex']> = (
  pedido: NonNullable<Parameters<ArcaServices['wsfex'][Operation]>[0]>,
) => object;

const FEXErr = { ErrCode: 0, ErrMsg: 'OK' };
/** La fecha puede ir hasta estos días antes o después de hoy. */
const DATE_WINDOW = 5;

const today = (): string => todayInArgentina(Date.now());

/**
 * El wsfex de mentira: lleva la numeración y los ID de solicitud. De las reglas de ARCA controla el número, la fecha y
 * los importes. Para otro rechazo está `provocar`.
 */
export class SimulatedWsfex {
  public readonly operations = {
    FEXAuthorize: ({ Cmp }) => ({ FEXAuthorizeResult: Cmp ? this.request(Cmp) : {} }),
    FEXCheck_Permiso: () => ({ FEXCheck_PermisoResult: { FEXErr, FEXResultGet: { Status: 'OK' } } }),
    FEXGetCMP: ({ Cmp }) => {
      const found = this.issued.find(
        ({ request }) =>
          request.Cbte_nro === Cmp?.Cbte_nro &&
          request.Cbte_Tipo === Cmp.Cbte_tipo &&
          request.Punto_vta === Cmp.Punto_vta,
      );

      if (!found) {
        return { FEXGetCMPResult: { FEXErr: { ErrCode: 1020, ErrMsg: 'Comprobante inexistente' } } };
      }

      const { Cbte_Tipo, ...request } = found.request;

      return {
        FEXGetCMPResult: {
          FEXErr,
          FEXResultGet: {
            ...request,
            Cae: found.cae,
            Cbte_tipo: Cbte_Tipo,
            Fch_venc_Cae: toArcaDate(today()),
            Resultado: 'A',
          },
        },
      };
    },
    FEXGetLast_CMP: ({ Auth }) => ({
      FEXGetLast_CMPResult: {
        FEXErr,
        FEXResult_LastCMP: { Cbte_nro: this.last(Auth?.Pto_venta ?? 0, Auth?.Cbte_Tipo ?? 0)?.Cbte_nro ?? 0 },
      },
    }),
    FEXGetLast_ID: () => ({ FEXGetLast_IDResult: { FEXErr, FEXResultGet: { Id: this.lastId() } } }),
  } satisfies { readonly [Operation in keyof ArcaServices['wsfex']]?: Handler<Operation> };

  private readonly issued: Issued[] = [];
  private pending: ClsFEXRequest[] = [];

  public constructor(private readonly failures: Falla[]) {}

  public deliverLate(): void {
    const requests = this.pending;

    this.pending = [];
    requests.forEach((request) => this.process(request));
  }

  private request(request: ClsFEXRequest): object {
    const failure = this.failures.shift();

    switch (failure?.tipo) {
      case 'llega tarde':
        this.pending.push(request);
        throw late();
      case 'numero tomado':
        this.approve({ ...request, Cliente: 'Otro cliente', Imp_total: request.Imp_total + 1 });

        return this.process(request);
      case 'rechazo':
        return { FEXErr: { ErrCode: failure.codigo, ErrMsg: failure.mensaje ?? 'Rechazo simulado.' } };
      case 'respuesta perdida':
        this.process(request);
        throw lost();
      case 'sin conexion':
        throw offline();
      case undefined:
        return this.process(request);
    }
  }

  private process(request: ClsFEXRequest): object {
    const repeated = this.issued.find((issued) => issued.request.Id === request.Id);
    const error = repeated ? undefined : this.check(request);

    if (error) return { FEXErr: error };

    // Un ID ya usado devuelve lo que se emitió con él, aunque el pedido sea otro.
    const { cae, request: approved } = repeated ?? this.approve(request);

    return {
      FEXErr,
      FEXResultAuth: {
        Cae: cae,
        Cbte_nro: approved.Cbte_nro,
        Cbte_tipo: approved.Cbte_Tipo,
        Fch_cbte: approved.Fecha_cbte,
        Fch_venc_Cae: toArcaDate(today()),
        Id: approved.Id,
        Motivos_Obs: '',
        Punto_vta: approved.Punto_vta,
        Reproceso: repeated ? 'S' : 'N',
        Resultado: 'A',
      },
    };
  }

  private check({ Cbte_nro, Cbte_Tipo, Fecha_cbte, Imp_total, Items, Punto_vta }: ClsFEXRequest): Reason | undefined {
    const last = this.last(Punto_vta, Cbte_Tipo);
    const fecha = fromArcaDate(Fecha_cbte) ?? '';
    const items = Items?.Item ?? [];
    const isWrongItem = items.some(
      ({ Pro_bonificacion, Pro_precio_uni, Pro_qty, Pro_total_item }) =>
        // ARCA acepta el medio centavo para cualquiera de los dos lados.
        Math.abs(Pro_precio_uni * Pro_qty - Pro_bonificacion - Pro_total_item) > 0.0051,
    );

    if (Cbte_nro !== (last?.Cbte_nro ?? 0) + 1 || (Fecha_cbte ?? '') < (last?.Fecha_cbte ?? '')) {
      return { ErrCode: 1535, ErrMsg: 'El numero o la fecha no se corresponden con el proximo a autorizar' };
    }

    if (fecha < addDays(today(), -DATE_WINDOW) || fecha > addDays(today(), DATE_WINDOW)) {
      return { ErrCode: 1500, ErrMsg: 'Fecha_cbte fuera del plazo permitido' };
    }

    if (isWrongItem) return { ErrCode: 1815, ErrMsg: 'Pro_total_item no es la cantidad por el precio' };

    return cents(Imp_total) === items.reduce((sum, { Pro_total_item }) => sum + cents(Pro_total_item), 0)
      ? undefined
      : { ErrCode: 1610, ErrMsg: 'Imp_total no es la suma de los items' };
  }

  private approve(request: ClsFEXRequest): Issued {
    const issued = { cae: `76${String(this.issued.length + 1).padStart(12, '0')}`, request };

    this.issued.push(issued);

    return issued;
  }

  private last(pointOfSale: number, type: number): ClsFEXRequest | undefined {
    return this.issued.findLast(({ request }) => request.Punto_vta === pointOfSale && request.Cbte_Tipo === type)
      ?.request;
  }

  private lastId(): number {
    return Math.max(0, ...this.issued.map(({ request }) => request.Id));
  }
}
