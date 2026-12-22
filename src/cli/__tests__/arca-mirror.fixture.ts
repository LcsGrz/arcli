import { sdk } from './clock.fixture';

/*
 * El SDK falso de `clock.fixture` como un ARCA que se acuerda: la consulta de un comprobante contesta con lo mismo que
 * recibió al emitirlo.
 */

type Json = Record<string, unknown>;

/** Lo que recibió ARCA al emitir, por tipo y número, con el CAE que dio. */
const emitted = new Map<string, Json>();
const key = (type: unknown, number: unknown) => `${String(type)}-${String(number)}`;
/** Un CAE distinto por emisión: el CAE identifica al comprobante guardado. */
const nextCae = () => `7646392658${String(emitted.size + 1).padStart(4, '0')}`;

type Observations = ReadonlyArray<{ readonly Code: number; readonly Msg: string }>;

let observations: Observations = [];

/** Lo que ARCA observa al autorizar desde ahora: FECompConsultar devuelve las mismas observaciones. */
export function arcaObserves(next: Observations): void {
  observations = next;
}

let consultedAs: Json = {};

/** Cómo contesta FECompConsultar desde ahora, además de lo emitido: lo que ARCLI no manda (CAEA, tributos). */
export function arcaAnswersWith(fields: Json): void {
  consultedAs = fields;
}

/** ARCA deja de tener lo emitido hasta ahora: contesta 602, como si no existiera. */
export function arcaForgets(): void {
  emitted.clear();
}

/** Las listas que FECAESolicitar recibe como arrays y FECompConsultar devuelve envueltas. */
const WRAPPED = { CbtesAsoc: 'CbteAsoc', Iva: 'AlicIva', Opcionales: 'Opcional', Tributos: 'Tributo' } as const;

/** Los textos como los devuelve FEXGetCMP: con `¿` en cada letra que no es Latin-1 (visto en testing el 22/12/2026). */
const asWsfexText = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_key, entry: unknown) =>
    typeof entry === 'string' ? entry.replace(/[^\p{ASCII}\u0080-\u00ff]/gu, '¿') : entry,
  ) as T;

/** ARCA, que contesta FECompConsultar y FEXGetCMP con lo mismo que recibió al emitir. Va en `beforeEach`. */
export function mirrorArca(): void {
  const fallback = sdk.generic.call.getMockImplementation();

  emitted.clear();
  observations = [];
  consultedAs = {};
  sdk.wsfe.createVoucher.mockImplementation(async (request: Json) => {
    const cae = nextCae();

    emitted.set(key(request.CbteTipo, request.CbteDesde), { ...request, cae });

    return {
      cae,
      caeFchVto: '20261211',
      response: {
        FeDetResp: {
          FECAEDetResponse: [
            {
              CbteDesde: request.CbteDesde,
              CbteHasta: request.CbteDesde,
              ...(observations.length > 0 ? { Observaciones: { Obs: observations } } : {}),
              Resultado: 'A',
            },
          ],
        },
      },
    };
  });
  sdk.generic.call.mockImplementation(async (service: string, method: string, params?: unknown) => {
    if (method !== 'FECompConsultar') {
      return fallback?.(service, method, params);
    }

    const { CbteNro, CbteTipo } = (params as { FeCompConsReq: Json }).FeCompConsReq;
    const request = emitted.get(key(CbteTipo, CbteNro));

    if (!request) {
      return { FECompConsultarResult: { Errors: { Err: [{ Code: 602, Msg: 'Sin Resultados' }] } } };
    }

    // FECompConsultar no devuelve `CantReg`, que es de la solicitud.
    const { cae, ...sent } = Object.fromEntries(Object.entries(request).filter(([name]) => name !== 'CantReg'));
    const lists = Object.entries(WRAPPED).flatMap(([name, item]) =>
      Array.isArray(sent[name]) ? [[name, { [item]: sent[name] }] as const] : [],
    );

    return {
      FECompConsultarResult: {
        ResultGet: {
          ...sent,
          ...Object.fromEntries(lists),
          CodAutorizacion: cae,
          EmisionTipo: 'CAE',
          FchVto: '20261211',
          ...(observations.length > 0 ? { Observaciones: { Obs: observations } } : {}),
          Resultado: 'A',
          ...consultedAs,
        },
      },
    };
  });
  sdk.wsfex.authorize.mockImplementation(async ({ Cmp }: { Cmp: Json }) => {
    const cae = nextCae();

    emitted.set(key(Cmp.Cbte_Tipo, Cmp.Cbte_nro), { ...Cmp, cae });

    return {
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXEvents: { EventCode: 0, EventMsg: 'OK' },
        FEXResultAuth: {
          Cae: cae,
          Cbte_nro: Cmp.Cbte_nro,
          Cbte_tipo: Cmp.Cbte_Tipo,
          Fch_cbte: Cmp.Fecha_cbte,
          Fch_venc_Cae: '20261211',
          Id: Cmp.Id,
          Motivos_Obs: '',
          Punto_vta: Cmp.Punto_vta,
          Reproceso: 'N',
          Resultado: 'A',
        },
      },
    };
  });
  sdk.wsfex.getCmp.mockImplementation(async ({ Cmp: query }: { Cmp: Json }) => {
    const sent = emitted.get(key(query.Cbte_tipo, query.Cbte_nro));

    if (!sent) {
      return { FEXGetCMPResult: { FEXErr: { ErrCode: 1020, ErrMsg: 'No existe' } } };
    }

    const { Cbte_Tipo: type, cae, ...rest } = sent;

    return {
      FEXGetCMPResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        // `Cuit_pais_cliente` es obligatorio en el WSDL: sin CUIT del pais viene en 0.
        FEXResultGet: {
          Cuit_pais_cliente: 0,
          ...asWsfexText(rest),
          Cae: cae,
          Cbte_tipo: type,
          Fch_venc_Cae: '20261211',
          Resultado: 'A',
        },
      },
    };
  });
}
