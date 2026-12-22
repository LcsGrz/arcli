import { isValidArcaDate } from '../../lib/dates/arca-date';
import { arcaRewrite, isAllLostInArca } from '../../lib/text/arca-rewrite';
import { normalizeSearchText, sameSearch } from '../../lib/text/search';
import { CONSUMER_DOCUMENT_NUMBER, CONSUMER_DOCUMENT_TYPE_CODE } from '../billing/arca-codes';
import type { VoucherRequest } from '../billing/voucher-request';
import { isSameExportClient } from '../export/export.same';
import type { ExportIssuedVoucher, ExportVoucherPayload } from '../export/export.types';
import type { IssuedVoucher } from '../vouchers/voucher-history';
import { toCents, toSixDecimals } from '../vouchers/voucher-record.values';

/*
 * Si el comprobante que ARCA tiene en un número es el que se mandó con ese número. No dice si conviene reenviar: un
 * `otro` significa que la solicitud ya no puede salir, así que ante la duda nunca es `otro`.
 */

/** `propio`: es el que se mandó. `otro`: el número lo ocupa otro comprobante. `dudoso`: lo decide una persona. */
type VoucherMatchOutcome = 'dudoso' | 'otro' | 'propio';

type WsfeMatchField =
  | 'associatedPeriod'
  | 'associatedVouchers'
  | 'concept'
  | 'currency'
  | 'date'
  | 'exchangeRate'
  | 'exemptAmount'
  | 'ivaAliquots'
  | 'ivaAmount'
  | 'netAmount'
  | 'optionals'
  | 'paymentDueDate'
  | 'receiver'
  | 'receiverIvaCondition'
  | 'result'
  | 'sameCurrency'
  | 'servicePeriod'
  | 'taxesAmount'
  | 'total'
  | 'untaxedAmount';

type ExportMatchField =
  | 'activities'
  | 'associatedVouchers'
  | 'client'
  | 'clientAddress'
  | 'clientCountryCuit'
  | 'clientTaxId'
  | 'country'
  | 'currency'
  | 'date'
  | 'exchangeRate'
  | 'exportType'
  | 'incoterm'
  | 'items'
  | 'language'
  | 'paymentTerms'
  | 'permits'
  | 'requestId'
  | 'result'
  | 'sameCurrency'
  | 'total';

type VoucherMatchField = ExportMatchField | WsfeMatchField;

/** Lo que se mandó y lo que ARCA devolvió para ese mismo número, tipo y punto de venta. */
export type VoucherMatchInput =
  | {
      readonly arca: ExportIssuedVoucher;
      /**
       * Se mandó más de una vez, quizá con otro Id de solicitud (`previousId`, si se sabe). Entonces un Id distinto no es
       * un indicio de que sea de otro: puede ser una solicitud anterior, que llegó tarde.
       */
      readonly resent?: { readonly previousId?: number };
      readonly sent: ExportVoucherPayload;
      readonly service: 'wsfex';
    }
  | { readonly arca: IssuedVoucher; readonly sent: VoucherRequest; readonly service: 'wsfe' };

export interface VoucherMatch {
  /** Lo que ARCA informa distinto de lo que se mandó. */
  readonly differences: readonly VoucherMatchField[];
  /** Lo que se mandó y ARCA no informa, o de un nombre solo `¿`: no cuenta como diferencia. */
  readonly notCompared: readonly VoucherMatchField[];
  readonly outcome: VoucherMatchOutcome;
  /**
   * Consumidor final sin identificar que no es `otro`: una venta igual de otro programa con el mismo número no se
   * distingue de la propia, así que quien lo use tiene que avisar.
   */
  readonly unidentifiedReceiver: boolean;
}

/** `true` si coincide, `false` si difiere y `undefined` si ARCA no lo informa. */
type Same = boolean | undefined;

interface MatchRule<Sent, Arca, Field> {
  readonly field: Field;
  /** Una diferencia `decide` que es `otro`; un `indicio` solo es `dudoso`, y dos son `otro`. Sin definir, `dudoso`. */
  readonly principal?: 'decide' | 'indicio';
  /** Sin este dato no se puede decir que es `propio`. */
  readonly required?: true;
  readonly same: (sent: Sent, arca: Arca) => Same;
}

/** Lo que no se mandó y ARCA tampoco informa coincide. */
function compare<T>(sent: T | undefined, arca: T | undefined, same: (left: T, right: T) => boolean = Object.is): Same {
  if (arca === undefined) {
    return sent === undefined ? true : undefined;
  }

  return sent !== undefined && same(sent, arca);
}

/** Con una parte distinta difiere, aunque de otra no se sepa. */
const all = (...parts: readonly Same[]): Same =>
  parts.includes(false) ? false : parts.includes(undefined) ? undefined : true;

const compareCents = (sent: number, arca: number | undefined) =>
  compare(sent, arca, (left, right) => toCents(left) === toCents(right));
const compareRate = (sent: number, arca: number | undefined) =>
  compare(sent, known(arca), (left, right) => toSixDecimals(left) === toSixDecimals(right));
const compareCurrency = (sent: string, arca: string | undefined) =>
  compare(sent, knownText(arca), (left, right) => left.trim().toUpperCase() === right.trim().toUpperCase());
const compareDate = (sent: string | undefined, arca: string | undefined) => compare(knownDate(sent), knownDate(arca));
/** Igual, o igual salvo por las letras que ARCA cambia por `¿` (`arcaRewrite`). */
const compareText = (sent: string | undefined, arca: string | undefined, same = sameSearch) =>
  compare(knownText(sent), knownText(arca), (left, right) => same(left, right) || same(arcaRewrite(left), right));

/**
 * El nombre del cliente. Si ARCA no guardó ninguna de sus letras (`¿¿¿¿`), coincide con el de cualquiera del mismo
 * largo: sin el mismo Id de solicitud no se sabe.
 */
const compareClient = (sent: ExportVoucherPayload, arca: ExportIssuedVoucher): Same => {
  const same = compareText(sent.Cliente, arca.clientName, isSameExportClient);

  return same && isAllLostInArca(arca.clientName) && sent.Id !== arca.requestId ? undefined : same;
};

/** Listas en cualquier orden. ARCA omite las vacías: sin filas no se sabe si no tiene o si no lo informa. */
const compareRows = (sent: readonly string[] = [], arca: readonly string[] = []): Same =>
  arca.length === 0
    ? compare<string>(sent[0], undefined)
    : JSON.stringify(sent.toSorted()) === JSON.stringify(arca.toSorted());

/** Sin `CanMisMonExt` es que no. */
const compareSameCurrency = (sent: 'N' | 'S' | (string & {}) | undefined, arca: boolean | undefined) =>
  arca === undefined ? compare(sent, undefined) : (sent === 'S') === arca;

/** El 0 donde ningún valor real es 0 (cotización, país, CUIT, condición de IVA…): ARCA no lo informa. */
const known = (value: number | undefined) => value || undefined;
const knownText = (value: string | undefined) => value?.trim() || undefined;
/** Vacía, `0`, `00000000` o `NULL` no es una fecha. */
const knownDate = (value: string | undefined) => (value && isValidArcaDate(value) ? value : undefined);

const rowKey = (...parts: ReadonlyArray<number | string>) => JSON.stringify(parts);

/** El `Resultado` de la consulta. No se manda: sin él no hay nada que comparar. Uno que no es `A` no está autorizado. */
const isApproved = (_sent: unknown, { result }: { readonly result?: string }): boolean =>
  result === undefined || result === 'A';

type WsfeRule = MatchRule<VoucherRequest, IssuedVoucher, WsfeMatchField>;

/** El valor, o `undefined` si el gateway lo completó porque ARCA no lo informó. */
function informed<Key extends NonNullable<IssuedVoucher['uninformed']>[number]>(
  arca: IssuedVoucher,
  key: Key,
): IssuedVoucher[Key] | undefined {
  return arca.uninformed?.includes(key) ? undefined : arca[key];
}

function compareAssociatedVouchers(sent: VoucherRequest, arca: IssuedVoucher): Same {
  const sentRows = (sent.CbtesAsoc ?? []).map((row) => ({
    cuit: Number(row.Cuit),
    date: row.CbteFch,
    key: rowKey(row.Tipo, row.PtoVta, row.Nro),
  }));
  const arcaRows = new Map(
    (arca.associatedVouchers ?? []).map((row) => [rowKey(row.arcaType, row.pointOfSale, row.number), row]),
  );
  const same = compareRows(
    sentRows.map(({ key }) => key),
    [...arcaRows.keys()],
  );

  // El CUIT y la fecha son opcionales en el WSDL: solo difieren si están de los dos lados.
  return (
    same &&
    sentRows.every(({ cuit, date, key }) => {
      const row = arcaRows.get(key);

      return (
        (!cuit || compare(cuit, known(Number(row?.cuit ?? 0))) !== false) &&
        (!knownDate(date) || compareDate(date, row?.date) !== false)
      );
    })
  );
}

/** En el orden en que salen las diferencias. ARCA no recibe el nombre ni el domicilio: no se pueden comparar. */
const WSFE_RULES: readonly WsfeRule[] = [
  {
    field: 'receiver',
    principal: 'decide',
    required: true,
    same: (sent, arca) =>
      all(
        compare(sent.DocTipo, informed(arca, 'documentTypeCode')),
        compare(sent.DocNro, informed(arca, 'documentNumber')),
      ),
  },
  {
    field: 'total',
    principal: 'decide',
    required: true,
    same: (sent, arca) => compareCents(sent.ImpTotal, informed(arca, 'total')),
  },
  {
    field: 'currency',
    principal: 'decide',
    required: true,
    same: (sent, arca) => compareCurrency(sent.MonId, arca.currency),
  },
  { field: 'result', same: isApproved },
  { field: 'date', same: (sent, arca) => compareDate(sent.CbteFch, arca.date) },
  { field: 'concept', same: (sent, arca) => compare(sent.Concepto, known(arca.concept)) },
  { field: 'netAmount', same: (sent, arca) => compareCents(sent.ImpNeto, informed(arca, 'netAmount')) },
  { field: 'ivaAmount', same: (sent, arca) => compareCents(sent.ImpIVA, informed(arca, 'ivaAmount')) },
  { field: 'exemptAmount', same: (sent, arca) => compareCents(sent.ImpOpEx, informed(arca, 'exemptAmount')) },
  { field: 'untaxedAmount', same: (sent, arca) => compareCents(sent.ImpTotConc, informed(arca, 'untaxedAmount')) },
  { field: 'taxesAmount', same: (sent, arca) => compareCents(sent.ImpTrib, informed(arca, 'taxesAmount')) },
  { field: 'exchangeRate', same: (sent, arca) => compareRate(sent.MonCotiz, arca.exchangeRate) },
  { field: 'sameCurrency', same: (sent, arca) => compareSameCurrency(sent.CanMisMonExt, arca.sameCurrency) },
  {
    field: 'receiverIvaCondition',
    same: (sent, arca) => compare(sent.CondicionIVAReceptorId, known(arca.receiverIvaConditionCode)),
  },
  {
    field: 'servicePeriod',
    same: (sent, arca) =>
      all(compareDate(sent.FchServDesde, arca.serviceFrom), compareDate(sent.FchServHasta, arca.serviceTo)),
  },
  { field: 'paymentDueDate', same: (sent, arca) => compareDate(sent.FchVtoPago, arca.paymentDueDate) },
  {
    field: 'ivaAliquots',
    same: (sent, arca) =>
      compareRows(
        sent.Iva?.map((row) => rowKey(row.Id, toCents(row.BaseImp), toCents(row.Importe))),
        arca.ivaAliquots?.map((row) => rowKey(row.id, toCents(row.base), toCents(row.amount))),
      ),
  },
  { field: 'associatedVouchers', same: compareAssociatedVouchers },
  {
    field: 'associatedPeriod',
    same: (sent, arca) =>
      all(
        compareDate(sent.PeriodoAsoc?.FchDesde, arca.associatedPeriod?.from),
        compareDate(sent.PeriodoAsoc?.FchHasta, arca.associatedPeriod?.to),
      ),
  },
  {
    field: 'optionals',
    same: (sent, arca) =>
      compareRows(
        sent.Opcionales?.map((row) => rowKey(row.Id, row.Valor.trim())),
        arca.optionals?.map((row) => rowKey(row.id, row.value.trim())),
      ),
  },
];

type ExportRule = MatchRule<ExportVoucherPayload, ExportIssuedVoucher, ExportMatchField>;

const requestIdRule = (resent: { readonly previousId?: number } | undefined): ExportRule => ({
  field: 'requestId',
  principal: resent ? undefined : 'indicio',
  same: (sent, { requestId }) =>
    (requestId !== undefined && requestId === resent?.previousId) || compare(sent.Id, requestId),
});

/** `FEXGetCMP` devuelve textos libres: se comparan como los busca ARCLI, sin mayúsculas, tildes ni espacios de más. */
const itemKey = (
  item: Readonly<Record<'quantity' | 'total' | 'unit' | 'unitPrice', number>> & {
    readonly code?: string;
    readonly description: string;
  },
) =>
  rowKey(
    item.code?.trim() ?? '',
    normalizeSearchText(item.description).trim().split(/\s+/).join(' '),
    toSixDecimals(item.quantity),
    toSixDecimals(item.unitPrice),
    toCents(item.total),
    item.unit,
  );

/** Los ítems, con los textos mandados como los deja `asStored`. */
const compareItems = (
  sent: ExportVoucherPayload['Items']['Item'],
  arca: ExportIssuedVoucher['items'],
  asStored: (text: string) => string = (text) => text,
) =>
  compareRows(
    sent.map((item) =>
      itemKey({
        code: asStored(item.Pro_codigo),
        description: asStored(item.Pro_ds),
        quantity: item.Pro_qty,
        total: item.Pro_total_item,
        unit: item.Pro_umed,
        unitPrice: item.Pro_precio_uni,
      }),
    ),
    arca?.map(itemKey),
  );

/**
 * No se comparan `Permiso_existente` (el gateway no lo lee), `Incoterms_Ds` (ARCA contesta `0` sin incoterm) ni
 * `Fecha_pago`, `Obs`, `Obs_comerciales` y el CUIT del asociado: el gateway los lee, pero son para el PDF, y para
 * reconocer el comprobante alcanza con los de abajo.
 */
const EXPORT_RULES: readonly ExportRule[] = [
  // Un indicio, junto con el Id: ARCA puede devolver cambiado un carácter del nombre, y una solicitud rehecha lleva otro
  // Id. Un `otro` equivocado termina en una factura doble.
  {
    field: 'client',
    principal: 'indicio',
    required: true,
    same: compareClient,
  },
  {
    field: 'country',
    principal: 'decide',
    required: true,
    same: (sent, arca) => compare(sent.Dst_cmp, known(arca.destinationCountry)),
  },
  {
    field: 'total',
    principal: 'decide',
    required: true,
    same: (sent, arca) => compareCents(sent.Imp_total, known(arca.total)),
  },
  {
    field: 'currency',
    principal: 'decide',
    required: true,
    same: (sent, arca) => compareCurrency(sent.Moneda_Id, arca.currencyCode),
  },
  { field: 'result', same: isApproved },
  { field: 'date', same: (sent, arca) => compareDate(sent.Fecha_cbte, arca.date) },
  { field: 'exchangeRate', same: (sent, arca) => compareRate(sent.Moneda_ctz, arca.exchangeRate) },
  { field: 'sameCurrency', same: (sent, arca) => compareSameCurrency(sent.CanMisMonExt, arca.sameCurrency) },
  { field: 'exportType', same: (sent, arca) => compare<number>(sent.Tipo_expo, arca.exportType) },
  { field: 'clientAddress', same: (sent, arca) => compareText(sent.Domicilio_cliente, arca.clientAddress) },
  { field: 'clientTaxId', same: (sent, arca) => compareText(sent.Id_impositivo, arca.clientTaxId) },
  {
    field: 'clientCountryCuit',
    same: (sent, arca) => compare(sent.Cuit_pais_cliente, known(arca.clientCountryCuit)),
  },
  { field: 'incoterm', same: (sent, arca) => compareText(sent.Incoterms, arca.incoterm) },
  { field: 'paymentTerms', same: (sent, arca) => compareText(sent.Forma_pago, arca.paymentTerms) },
  { field: 'language', same: (sent, arca) => compare(sent.Idioma_cbte, known(arca.language)) },
  {
    field: 'activities',
    same: (sent, arca) =>
      compareRows(
        sent.Actividades?.Actividad.map(({ Id }) => rowKey(Id)),
        arca.activities.map((id) => rowKey(id)),
      ),
  },
  {
    field: 'permits',
    same: (sent, arca) =>
      compareRows(
        sent.Permisos?.Permiso.map((row) => rowKey(row.Id_permiso.trim(), row.Dst_merc)),
        arca.permits?.map((row) => rowKey(row.permit, row.destination ?? '')),
      ),
  },
  {
    field: 'associatedVouchers',
    same: (sent, { associatedVoucher }) =>
      compareRows(
        sent.Cmps_asoc?.Cmp_asoc.map((row) => rowKey(row.Cbte_tipo, row.Cbte_punto_vta, row.Cbte_nro)),
        associatedVoucher && [
          rowKey(associatedVoucher.arcaType, associatedVoucher.pointOfSale, associatedVoucher.number),
        ],
      ),
  },
  {
    field: 'items',
    same: (sent, arca) =>
      compareItems(sent.Items.Item, arca.items) || compareItems(sent.Items.Item, arca.items, arcaRewrite),
  },
];

function applyRules<Sent, Arca, Field extends VoucherMatchField>(
  rules: ReadonlyArray<MatchRule<Sent, Arca, Field>>,
  sent: Sent,
  arca: Arca,
): Omit<VoucherMatch, 'unidentifiedReceiver'> {
  const results = rules.map((rule) => ({ ...rule, result: rule.same(sent, arca) }));
  const different = results.filter(({ result }) => result === false);
  const unknown = results.filter(({ result }) => result === undefined);
  const isOther =
    different.some(({ principal }) => principal === 'decide') ||
    different.filter(({ principal }) => principal === 'indicio').length > 1;
  const outcome = isOther
    ? 'otro'
    : different.length > 0 || unknown.some(({ required }) => required)
      ? 'dudoso'
      : 'propio';

  return { differences: different.map(({ field }) => field), notCompared: unknown.map(({ field }) => field), outcome };
}

/**
 * Compara lo que se mandó con lo que ARCA tiene en ese número. `otro` si difiere el receptor, el total o la moneda; en
 * la E, si difiere el país, el total o la moneda, o el cliente y el Id de solicitud a la vez. `propio` si coincide todo
 * lo que ARCA informa (en los textos de la E, salvo por las letras que cambia por `¿`). `dudoso` en el resto: difiere
 * otra cosa, el resultado no es `A`, ARCA no informa el receptor, el total o la moneda, o del nombre solo quedaron `¿` y no informa el Id.
 *
 * Lo que tiene que cuidar quien la use:
 * - `propio` no asegura que ARCA haya informado el CAE: hay que mirarlo antes de cerrar la venta;
 * - dos ventas iguales al mismo cliente dan `propio` las dos: hay que controlar que ese CAE no sea ya de otra;
 * - el reintento de una E puede llevar otro Id de solicitud: con `resent`, la anterior no da `otro`.
 */
export function matchVoucher(input: VoucherMatchInput): VoucherMatch {
  if (input.service === 'wsfex') {
    const rules = [requestIdRule(input.resent), ...EXPORT_RULES];

    return { ...applyRules(rules, input.sent, input.arca), unidentifiedReceiver: false };
  }

  const { arca, sent } = input;
  const match = applyRules(WSFE_RULES, sent, arca);

  return {
    ...match,
    unidentifiedReceiver:
      match.outcome !== 'otro' &&
      sent.DocTipo === CONSUMER_DOCUMENT_TYPE_CODE &&
      sent.DocNro === CONSUMER_DOCUMENT_NUMBER,
  };
}
