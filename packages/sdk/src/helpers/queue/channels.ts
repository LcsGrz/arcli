import type { ArcaServices } from '../../arca/services/index.js';
import type { WriteOptions } from '../../arca/services/operation.js';
import type { FECAEDetRequest } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { findExport, issueExport } from '../exports/exports.js';
import { prepareExport } from '../exports/mapping.js';
import type { ResultadoExportacion, VentaExportacion } from '../exports/types.js';
import { findInvoice, type FoundInvoice } from '../invoices/find.js';
import { issue } from '../invoices/issue.js';
import { prepare, type Prepared } from '../invoices/mapping.js';
import type { Resultado, Venta } from '../invoices/types.js';
import { fromArcaDate } from '../validation/dates.js';

/** Con qué se mandó: el número y la fecha, y en exportación el ID. */
export interface Intento {
  readonly fecha: string;
  readonly id?: number;
  readonly numero: number;
}

/** `renovar`: ese intento ya no puede salir, y la venta va con otro número. */
type Step<Result> = Result | 'renovar';

export interface Channel<Sale, Result extends Resultado> {
  /** Qué pasó con un intento anterior. `libre`: ARCA no lo tiene, y se repite igual. */
  readonly check: (venta: Sale, intento: Intento) => Promise<Step<Result> | 'libre'>;
  /** El resultado en duda de un intento que no se pudo consultar. */
  readonly doubt: (venta: Sale, intento: Intento, error: ArcaError) => Result;
  /** Revisa la venta sin hablar con ARCA. Devuelve dónde se numera. */
  readonly prepare: (venta: Sale) => { readonly puntoVenta: number; readonly tipo: number };
  readonly send: (
    venta: Sale,
    options: WriteOptions,
    intento: Intento | undefined,
    beforeSending: (intento: Intento) => Promise<void>,
  ) => Promise<Step<Result>>;
}

interface Owner {
  readonly cuit: string;
  readonly key: string;
}

const NUMBER_OR_DATE = 10_016;
const EXPORT_NUMBER = 1535;
const EXPORT_DATE = 1500;

const hasReason = (result: Resultado, code: number): boolean =>
  result.estado === 'rechazado' && result.motivos.some(({ codigo }) => codigo === code);

/** Si se puso sola y pasó el plazo, va la de hoy: ARCA tampoco aceptaría la vieja si llegara tarde. */
const canRedate = (venta: { readonly fecha?: string }, intento: Intento, today: string): boolean =>
  venta.fecha === undefined && intento.fecha !== today;

type Field = readonly [sent: number | string | undefined, arca: number | string | undefined];

/** Lo que ARCA no informa viene vacío, en cero o `NULL`, y no cuenta como distinto. */
const isDifferent = ([sent, arca]: Field): boolean =>
  arca !== undefined && arca !== 0 && arca !== '' && arca !== 'NULL' && sent !== arca;

/** `otro` solo si seguro no es: un `otro` equivocado termina en una factura doble. */
function compareInvoice(sent: Omit<FECAEDetRequest, 'CbteDesde' | 'CbteHasta'>, found: FoundInvoice) {
  if (
    found.DocNro === undefined ||
    found.DocTipo === undefined ||
    found.ImpTotal === undefined ||
    found.MonId === undefined
  ) {
    return 'dudoso';
  }

  if (
    found.DocNro !== sent.DocNro ||
    found.DocTipo !== sent.DocTipo ||
    found.ImpTotal !== sent.ImpTotal ||
    found.MonId.trim() !== sent.MonId
  ) {
    return 'otro';
  }

  const [associated, foundAssociated] = [sent, found].map(({ CbtesAsoc }) =>
    (CbtesAsoc?.CbteAsoc ?? []).map(({ Nro, PtoVta, Tipo }) => `${Tipo}-${PtoVta}-${Nro}`).join(),
  );
  const fields: readonly Field[] = [
    [sent.CbteFch, found.CbteFch],
    [sent.Concepto, found.Concepto],
    [sent.CondicionIVAReceptorId, found.CondicionIVAReceptorId],
    [sent.FchServDesde, found.FchServDesde],
    [sent.FchServHasta, found.FchServHasta],
    [sent.FchVtoPago, found.FchVtoPago],
    [sent.ImpIVA, found.ImpIVA],
    [sent.ImpNeto, found.ImpNeto],
    [sent.ImpOpEx, found.ImpOpEx],
    [sent.ImpTotConc, found.ImpTotConc],
    [sent.ImpTrib, found.ImpTrib],
    [sent.MonCotiz, found.MonCotiz],
    [associated, foundAssociated],
  ];

  return (found.Resultado ?? 'A') !== 'A' || !found.CodAutorizacion || fields.some(isDifferent) ? 'dudoso' : 'propio';
}

export function invoiceChannel({ wsfe }: Pick<ArcaServices, 'wsfe'>, { cuit, key }: Owner): Channel<Venta, Resultado> {
  /** Lo mismo que se mandó aquella vez: con la misma fecha sale igual. */
  const again = (venta: Venta, { fecha }: Intento): Prepared => prepare({ ...venta, fecha }, cuit, Date.now());
  const baseOf = ({ comprobante, importes }: Prepared, { numero }: Intento) => ({
    comprobante: { ...comprobante, numero },
    importes,
    numero,
  });
  const doubt = (venta: Venta, intento: Intento, error: ArcaError): Resultado => ({
    ...baseOf(again(venta, intento), intento),
    error,
    estado: 'dudoso',
  });
  const check = async (venta: Venta, intento: Intento): Promise<Step<Resultado> | 'libre'> => {
    const prepared = again(venta, intento);
    const found = await findInvoice(wsfe, { ...prepared.comprobante, numero: intento.numero });

    if (!found) return 'libre';

    switch (compareInvoice(prepared.detail, found)) {
      case 'dudoso':
        return doubt(
          venta,
          intento,
          new ArcaError(
            'COMPROBANTE_PARECIDO',
            `ARCA tiene con el número ${intento.numero} uno parecido, pero no igual. Miralo antes de seguir.`,
            { enviado: true },
          ),
        );
      case 'otro':
        return 'renovar';
      case 'propio': {
        const expiration = fromArcaDate(found.FchVto);

        return {
          ...baseOf(prepared, intento),
          cae: found.CodAutorizacion ?? '',
          estado: 'aprobado',
          observaciones:
            prepared.detail.DocNro === 0
              ? [
                  {
                    codigo: 0,
                    mensaje:
                      'Estaba en duda y se reconoció por el número, la fecha y los importes. Como el receptor no está identificado, una venta igual emitida sin esta cola no se distingue.',
                  },
                ]
              : [],
          ...(expiration === undefined ? {} : { vencimientoCae: expiration }),
        };
      }
    }
  };

  return {
    check,
    doubt,
    prepare: (venta) => prepare(venta, cuit, Date.now()).comprobante,
    send: async (venta, options, intento, beforeSending) => {
      const prepared = intento ? again(venta, intento) : prepare(venta, cuit, Date.now());
      const { fecha } = prepared.comprobante;
      const result = await issue(wsfe, key, prepared, options, {
        beforeSending: async (numero) => beforeSending({ fecha, numero }),
        request: intento?.numero,
      });

      if (!hasReason(result, NUMBER_OR_DATE)) return result;

      // El 10016 es por el número o por la fecha: lo dice si el número está ocupado.
      const { numero } = result;

      if (!intento) {
        return (await findInvoice(wsfe, { ...prepared.comprobante, numero })) ? 'renovar' : result;
      }

      const seen = await check(venta, intento);

      if (seen !== 'libre') return seen;

      return canRedate(venta, intento, prepare(venta, cuit, Date.now()).comprobante.fecha) ? 'renovar' : result;
    },
  };
}

/** Acá ARCA reconoce el ID repetido antes de mirar la fecha o cualquier otro dato: no hace falta consultar antes. */
export function exportChannel(
  { wsfex }: Pick<ArcaServices, 'wsfex'>,
  { cuit, key }: Owner,
): Channel<VentaExportacion, ResultadoExportacion> {
  const toRequest = ({ fecha, id = 0, numero }: Intento) => ({ fecha, id, numero });

  return {
    check: async () => Promise.resolve('libre'),
    doubt: (venta, intento, error) => {
      const { comprobante, importes } = prepareExport({ ...venta, fecha: intento.fecha }, cuit, Date.now());
      const { numero } = intento;

      return {
        comprobante: { ...comprobante, numero },
        error,
        estado: 'dudoso',
        importes,
        numero,
        solicitud: toRequest(intento),
      };
    },
    prepare: (venta) => prepareExport(venta, cuit, Date.now()).comprobante,
    send: async (venta, options, intento, beforeSending) => {
      let result: ResultadoExportacion;

      try {
        result = await issueExport(wsfex, key, cuit, venta, options, {
          beforeSending,
          request: intento && toRequest(intento),
        });
      } catch (error) {
        // El ID lo usó otro, y de esta no hay ninguna.
        if (error instanceof ArcaError && error.codigo === 'SOLICITUD_USADA') return 'renovar';

        throw error;
      }

      const isLate =
        intento !== undefined &&
        hasReason(result, EXPORT_DATE) &&
        canRedate(venta, intento, prepareExport(venta, cuit, Date.now()).comprobante.fecha);

      if (isLate) return 'renovar';
      if (!hasReason(result, EXPORT_NUMBER)) return result;

      // El 1535 es por el número o por una fecha anterior a la última: lo dice si el número está ocupado.
      const { comprobante } = result;

      return (await findExport(wsfex, comprobante, {})) ? 'renovar' : result;
    },
  };
}
