import { formatArcaDateAsArgentineDate } from '../lib/dates/arca-date';

import { FEX_OK, fieldsToXml, readTag, SENT_VOUCHERS, VOUCHER_QUERIES } from './arca-soap';

/**
 * La numeracion de ARCA para el servidor falso (`ArcaServer.useLedger`): por tipo y punto de venta autoriza solo el
 * numero que sigue al ultimo y con una fecha que no sea anterior a la de ese. Lo demas lo rechaza con el mismo codigo,
 * sea por el numero o por la fecha, como ARCA. Cada autorizacion tiene su CAE.
 *
 * El `Id` de la E es del emisor, no del punto de venta: con uno ya usado no autoriza nada y contesta con el comprobante
 * que lo uso, `Reproceso` en `S` y sin error, aunque sea de otro tipo, punto de venta o numero (probado en testing).
 */

/** El ultimo autorizado de cada tipo y punto de venta al empezar, de otro programa. */
export const LAST_NUMBER = 41;
const LAST_DATE = '20261101';
const LAST_REQUEST_ID = 1000;
/** El numero o la fecha no es el proximo a autorizar. */
const NOT_NEXT = { FECAESolicitar: 10_016, FEXAuthorize: 1535 } as const;
/** El vencimiento de pago de una factura FCE (201, 206 y 211) es anterior a su fecha o a hoy (WSFEv1 v4.8). */
const DUE_DATE_PASSED = 10_164;
const FCE_INVOICES: ReadonlySet<number> = new Set([201, 206, 211]);
const SERVICES_EXPORT = '2';

type Emission = keyof typeof NOT_NEXT;

interface VoucherKey {
  readonly number: number;
  readonly pointOfSale: number;
  readonly type: number;
}

/** Una emision que llego a ARCA. */
interface ArcaEmission extends VoucherKey {
  readonly date: string;
  /** El `Id` de la E; en A, B y C, 0. */
  readonly requestId: number;
}

export interface ArcaLedger {
  /** Lo que ARCA autorizo de lo que se le mando, en orden. Lo de otro programa (`keep`) no esta. */
  readonly authorizations: ReadonlyArray<ArcaEmission & { readonly cae: string }>;
  /** Todas las emisiones que ARCA proceso, tambien las rechazadas. */
  readonly received: readonly ArcaEmission[];
  /** Lo que contesta a esa operacion; nada, si no depende de la numeracion. Con `rejection`, no autoriza. */
  answer(operation: string, xml: string, rejection?: number): string | undefined;
  /** Otro programa emitio ese numero: `voucher`, con los nombres de la consulta, su fecha y su CAE. */
  keep(service: 'wsfe' | 'wsfex', key: VoucherKey, voucher: Readonly<Record<string, unknown>>): void;
  /**
   * Las cotizaciones del dolar que publico ARCA, por dia (`yyyymmdd`). Desde ahora contesta con ellas y rechaza la
   * emision en dolares con otra. En A, B y C sin `CanMisMonExt`, y en la E de bienes, ARCA acepta un rango: aca es mas
   * estricto a proposito, para que se note cual se mando.
   */
  quote(rates: Readonly<Record<string, number>>): void;
  /** Desde ahora, repetir una A, B o C ya autorizada da el mismo CAE en lugar de un rechazo. En la E es siempre asi. */
  repeatCae(): void;
}

interface Kept extends ArcaEmission {
  readonly cae: string;
  readonly xml: string;
}

const TAGS = {
  FECAESolicitar: { date: 'CbteFch', number: 'CbteDesde', pointOfSale: 'PtoVta', type: 'CbteTipo' },
  FECompConsultar: { date: '', number: 'CbteNro', pointOfSale: 'PtoVta', type: 'CbteTipo' },
  FECompUltimoAutorizado: { date: '', number: '', pointOfSale: 'PtoVta', type: 'CbteTipo' },
  FEXAuthorize: { date: 'Fecha_cbte', number: 'Cbte_nro', pointOfSale: 'Punto_vta', type: 'Cbte_Tipo' },
  FEXGetCMP: { date: '', number: 'Cbte_nro', pointOfSale: 'Punto_vta', type: 'Cbte_tipo' },
  FEXGetLast_CMP: { date: '', number: '', pointOfSale: 'Pto_venta', type: 'Cbte_Tipo' },
} as const;

const isNumbered = (operation: string): operation is keyof typeof TAGS => Object.hasOwn(TAGS, operation);
const isEmission = (operation: string): operation is Emission => Object.hasOwn(NOT_NEXT, operation);
const emissionOf = (operation: keyof typeof TAGS): Emission =>
  operation.startsWith('FEX') ? 'FEXAuthorize' : 'FECAESolicitar';

function readEmission(operation: keyof typeof TAGS, xml: string): ArcaEmission {
  const { date, number, pointOfSale, type } = TAGS[operation];

  return {
    date: date && readTag(xml, date),
    number: number ? Number(readTag(xml, number)) : 0,
    pointOfSale: Number(readTag(xml, pointOfSale)),
    requestId: operation === 'FEXAuthorize' ? Number(readTag(xml, 'Id')) : 0,
    type: Number(readTag(xml, type)),
  };
}

/** El ultimo de antes, como lo da la consulta: lo minimo para que se lea. */
function previousVoucher(emission: Emission, { pointOfSale, type }: VoucherKey): string {
  return fieldsToXml(
    emission === 'FECAESolicitar'
      ? {
          CbteDesde: LAST_NUMBER,
          CbteFch: LAST_DATE,
          CbteHasta: LAST_NUMBER,
          CbteTipo: type,
          CodAutorizacion: '74000000000041',
          DocNro: 0,
          DocTipo: 99,
          EmisionTipo: 'CAE',
          ImpTotal: 1,
          MonId: 'PES',
          PtoVta: pointOfSale,
          Resultado: 'A',
        }
      : {
          Cae: '74000000000041',
          Cbte_nro: LAST_NUMBER,
          Cbte_tipo: type,
          Cliente: 'OTRO CLIENTE',
          Dst_cmp: 203,
          Fecha_cbte: LAST_DATE,
          Id: LAST_REQUEST_ID,
          Imp_total: 1,
          Moneda_Id: 'DOL',
          Punto_vta: pointOfSale,
          Resultado: 'A',
          Tipo_expo: 2,
        },
  );
}

function authorized(
  operation: Emission,
  { number, pointOfSale, requestId, type }: ArcaEmission,
  cae: string,
  repeated: boolean,
): string {
  return operation === 'FECAESolicitar'
    ? `<FECAESolicitarResult><FeCabResp><Resultado>A</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><CbteDesde>${number}</CbteDesde><CbteHasta>${number}</CbteHasta><Resultado>A</Resultado><CAE>${cae}</CAE><CAEFchVto>20991231</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult>`
    : `<FEXAuthorizeResult><FEXResultAuth><Id>${requestId}</Id><Cbte_tipo>${type}</Cbte_tipo><Punto_vta>${pointOfSale}</Punto_vta><Cbte_nro>${number}</Cbte_nro><Cae>${cae}</Cae><Fch_venc_Cae>20991231</Fch_venc_Cae><Resultado>A</Resultado><Reproceso>${repeated ? 'S' : 'N'}</Reproceso></FEXResultAuth>${FEX_OK}</FEXAuthorizeResult>`;
}

function rejected(operation: Emission, { number, requestId }: ArcaEmission, code: number): string {
  const text = `Rechazo de prueba ${code}`;

  return operation === 'FECAESolicitar'
    ? `<FECAESolicitarResult><FeCabResp><Resultado>R</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><CbteDesde>${number}</CbteDesde><CbteHasta>${number}</CbteHasta><Resultado>R</Resultado><Observaciones><Obs><Code>${code}</Code><Msg>${text}</Msg></Obs></Observaciones><CAE></CAE></FECAEDetResponse></FeDetResp></FECAESolicitarResult>`
    : `<FEXAuthorizeResult><FEXResultAuth><Id>${requestId}</Id><Cbte_nro>${number}</Cbte_nro><Cae></Cae><Resultado>R</Resultado></FEXResultAuth><FEXErr><ErrCode>${code}</ErrCode><ErrMsg>${text}</ErrMsg></FEXErr></FEXAuthorizeResult>`;
}

/** Lo ultimo publicado antes de `day` o, con `includesDay`, hasta ese dia. */
function lastQuotation(rates: Readonly<Record<string, number>>, day: string, includesDay: boolean) {
  const date = Object.keys(rates)
    .filter((published) => published < day || (includesDay && published === day))
    .toSorted()
    .at(-1);

  return date === undefined ? undefined : { date, rate: rates[date]! };
}

/** `today`, el dia de ARCA (`yyyymmdd`): sin el, no controla el vencimiento de pago. */
export function createArcaLedger(today: () => string = () => ''): ArcaLedger {
  const kept = new Map<string, Kept>();
  const authorizations: Array<ArcaEmission & { readonly cae: string }> = [];
  const received: ArcaEmission[] = [];
  let repeats = false;
  let rates: Readonly<Record<string, number>> | undefined;

  const earliest = (date: string) => (date < today() ? date : today());

  /** El rechazo de una en dolares con una cotizacion que no es la que corresponde. */
  function rateRejection(operation: Emission, xml: string, { date }: ArcaEmission): number | undefined {
    const [currency, rate] =
      operation === 'FECAESolicitar' ? (['MonId', 'MonCotiz'] as const) : (['Moneda_Id', 'Moneda_ctz'] as const);

    if (!rates || readTag(xml, currency) !== 'DOL') {
      return undefined;
    }

    const isSameCurrency = readTag(xml, 'CanMisMonExt') === 'S';
    const isService = readTag(xml, 'Tipo_expo') === SERVICES_EXPORT;
    const isBilling = operation === 'FECAESolicitar';
    // En A, B y C, solo con `CanMisMonExt` cuenta la fecha del comprobante: si no, la vigente.
    const day = isBilling && !isSameCurrency ? today() : earliest(date);

    if (Number(readTag(xml, rate)) === lastQuotation(rates, day, !isBilling && !isSameCurrency && !isService)?.rate) {
      return undefined;
    }

    if (isBilling) {
      return isSameCurrency ? 10_038 : 10_119;
    }

    return isService ? 2053 : isSameCurrency ? 1604 : 1667;
  }

  function quotationAnswer(operation: string, xml: string): string | undefined {
    if (!rates) {
      return undefined;
    }

    if (operation === 'FEXGetPARAM_MON_CON_COTIZACION') {
      const found = lastQuotation(rates, earliest(readTag(xml, 'Fecha_CTZ')), true);
      const row = found
        ? `<ClsFEXResponse_Mon_CON_Cotizacion><Mon_Id>DOL</Mon_Id><Mon_ctz>${found.rate}</Mon_ctz><Fecha_ctz>${formatArcaDateAsArgentineDate(found.date)}</Fecha_ctz></ClsFEXResponse_Mon_CON_Cotizacion>`
        : '';

      return `<${operation}Result><FEXResultGet>${row}</FEXResultGet>${FEX_OK}</${operation}Result>`;
    }

    if (operation !== 'FEParamGetCotizacion') {
      return undefined;
    }

    // Pedida a un dia, solo la de ese; sin dia, la vigente, que es la del dia habil anterior.
    const day = readTag(xml, 'FchCotiz');
    const found = day ? rates[day] && { date: day, rate: rates[day] } : lastQuotation(rates, today(), false);

    return `<${operation}Result>${
      found
        ? `<ResultGet><MonId>DOL</MonId><MonCotiz>${found.rate}</MonCotiz><FchCotiz>${found.date}</FchCotiz></ResultGet>`
        : '<Errors><Err><Code>602</Code><Msg>Sin Resultados</Msg></Err></Errors>'
    }</${operation}Result>`;
  }

  const keyOf = (emission: Emission, { number, pointOfSale, type }: VoucherKey) =>
    [emission, type, pointOfSale, number].join(' ');

  function find(emission: Emission, key: VoucherKey): Kept | undefined {
    return (
      kept.get(keyOf(emission, key)) ??
      (key.number === LAST_NUMBER
        ? {
            ...key,
            cae: '74000000000041',
            date: LAST_DATE,
            requestId: LAST_REQUEST_ID,
            xml: previousVoucher(emission, key),
          }
        : undefined)
    );
  }

  function last(emission: Emission, key: VoucherKey): Kept {
    let number = LAST_NUMBER;

    while (find(emission, { ...key, number: number + 1 })) {
      number += 1;
    }

    return find(emission, { ...key, number })!;
  }

  function usedRequest(operation: Emission, emission: ArcaEmission): Kept | undefined {
    if (operation !== 'FEXAuthorize') {
      return undefined;
    }

    return emission.requestId === LAST_REQUEST_ID
      ? find(operation, { ...emission, number: LAST_NUMBER })
      : [...kept.values()].find(({ requestId }) => requestId === emission.requestId);
  }

  function authorize(operation: Emission, xml: string, rejection: number | undefined): string {
    const emission = readEmission(operation, xml);
    const previous = last(operation, emission);
    const same = find(operation, emission);

    received.push(emission);

    if (rejection !== undefined) {
      return rejected(operation, emission, rejection);
    }

    const used = usedRequest(operation, emission);

    if (used) {
      return authorized(operation, used, used.cae, true);
    }

    if (repeats && same && authorizations.some(({ cae }) => cae === same.cae)) {
      return authorized(operation, emission, same.cae, true);
    }

    if (emission.number !== previous.number + 1 || emission.date < previous.date) {
      return rejected(operation, emission, NOT_NEXT[operation]);
    }

    const dueDate = operation === 'FECAESolicitar' && FCE_INVOICES.has(emission.type) && readTag(xml, 'FchVtoPago');

    if (dueDate && (dueDate < emission.date || dueDate < today())) {
      return rejected(operation, emission, DUE_DATE_PASSED);
    }

    const wrongRate = rateRejection(operation, xml, emission);

    if (wrongRate !== undefined) {
      return rejected(operation, emission, wrongRate);
    }

    const cae = `75${String(authorizations.length + 1).padStart(12, '0')}`;

    authorizations.push({ ...emission, cae });
    kept.set(keyOf(operation, emission), {
      ...emission,
      cae,
      xml: SENT_VOUCHERS.get(operation)!(xml).replace(/75123456789012/g, cae),
    });

    return authorized(operation, emission, cae, false);
  }

  return {
    answer(operation, xml, rejection) {
      if (operation === 'FEXGetLast_ID') {
        const ids = [...kept.values()].map(({ requestId }) => requestId);

        return `<FEXGetLast_IDResult><FEXResultGet><Id>${Math.max(LAST_REQUEST_ID, ...ids)}</Id></FEXResultGet>${FEX_OK}</FEXGetLast_IDResult>`;
      }

      if (!isNumbered(operation)) {
        return quotationAnswer(operation, xml);
      }

      if (isEmission(operation)) {
        return authorize(operation, xml, rejection);
      }

      const key = readEmission(operation, xml);
      const emission = emissionOf(operation);

      if (operation === 'FECompUltimoAutorizado') {
        return `<FECompUltimoAutorizadoResult><PtoVta>${key.pointOfSale}</PtoVta><CbteTipo>${key.type}</CbteTipo><CbteNro>${last(emission, key).number}</CbteNro></FECompUltimoAutorizadoResult>`;
      }

      if (operation === 'FEXGetLast_CMP') {
        return `<FEXGetLast_CMPResult><FEXResult_LastCMP><Cbte_nro>${last(emission, key).number}</Cbte_nro></FEXResult_LastCMP>${FEX_OK}</FEXGetLast_CMPResult>`;
      }

      const voucher = find(emission, key);

      // Sin el, la respuesta de siempre: no existe.
      return voucher && VOUCHER_QUERIES.get(operation)?.answer(voucher.xml);
    },
    authorizations,
    keep(service, key, voucher) {
      const emission = service === 'wsfe' ? 'FECAESolicitar' : 'FEXAuthorize';

      kept.set(keyOf(emission, key), {
        ...key,
        cae: String(voucher.CodAutorizacion ?? voucher.Cae),
        date: String(voucher.CbteFch ?? voucher.Fecha_cbte),
        requestId: Number(voucher.Id ?? 0),
        xml: fieldsToXml(voucher),
      });
    },
    quote: (published) => {
      rates = published;
    },
    received,
    repeatCae: () => {
      repeats = true;
    },
  };
}
