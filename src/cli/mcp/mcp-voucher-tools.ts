import { z } from 'zod';

import { arcaDateToIsoDate, formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { isUnreachableError } from '../../lib/errors/connection-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { defined } from '../../lib/objects/defined';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { billingPayloadRows } from '../../modules/billing/billing.display';
import { parseBillingItems } from '../../modules/billing/billing.items';
import { billingJsonInputSchema } from '../../modules/billing/billing.json-input';
import { PDF_DESCRIPTION_MAX } from '../../modules/billing/pdf-description';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import {
  conceptFromCode,
  isTaxIdDocumentType,
  ivaConditionFromCode,
  ivaRateFromId,
} from '../../modules/catalog/arca-codes';
import { toIsoCurrencyCode } from '../../modules/catalog/currency-codes';
import { getVoucherKindByArcaType, isWithheld, VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { billingConceptValueSchema, billingIvaConditionSchema } from '../../modules/catalog/voucher-values';
import type { SerializedClient } from '../../modules/clients/client-changes.presenter';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { describeBillingItem } from '../../modules/interactive/billing-items';
import { shortId } from '../../modules/pending/pending-commands';
import type { serializePendings } from '../../modules/pending/pendings.presenter';
import { repeatedSalesQuestion } from '../../modules/pending/repeated-sale.presenter';
import type { serializePeriodVouchers } from '../../modules/period-vouchers/period-vouchers.export';
import { itemJsonSchema, itemsFromJson } from '../../modules/vouchers/voucher-item.json-input';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import type { ScriptResult } from '../../services/process/run-node-script';
import { formatEmissionQuestion } from '../emission-texts';

import { answer, CommandFailure, errorAnswer, type McpAnswer, personTerminal, readJson } from './mcp-answer';
import {
  type ChangeRow,
  defineConfirmedTool,
  defineTool,
  environment,
  lineText,
  type McpTool,
  ownJson,
  type ReadArcli,
} from './mcp-tool';
import { fields, listOf, text, texts } from './shown-fields';
import { voucherFlags, type VoucherInput } from './voucher-flags';

/*
 * La vista previa y la emisión de un comprobante A, B o C. Emitir corre `arcli <tipo> --emitir` después de que la persona
 * confirma en el cuadro (mcp-confirmation.ts): acá se dice qué se muestra, qué se corre y cómo se lee lo que pasó.
 */

/** El atajo de un comprobante, con el nombre de cada uno en la descripción. */
export function shortcutOf(kinds: ReadonlyArray<{ readonly displayName: string; readonly shortcut: string }>) {
  const shortcuts = kinds.map(({ shortcut }) => shortcut);

  return z
    .enum(shortcuts, { error: `tiene que ser uno de estos: ${shortcuts.join(', ')}` })
    .describe(kinds.map(({ displayName, shortcut }) => `${shortcut}: ${displayName}`).join('; '));
}

// --- Entrada ----------------------------------------------------------------------------------------------------------

/** Un texto de un ítem: en un renglón, como los demás que salen en el PDF, y sin `|`. */
const itemText = (max: number) => lineText(max).refine((value) => !value.includes('|'), 'no puede llevar "|"');

/**
 * Las claves de `--cargar`, sin las que emiten, guardan, mandan un email o hacen un PDF, ni las de la FCE, que llevan la cuenta bancaria.
 * Los textos libres salen en el PDF: en un renglón y sin caracteres invisibles, como se ven en el cuadro.
 */
const voucherInput = billingJsonInputSchema
  .omit({
    aliasCbu: true,
    anulacion: true,
    asunto: true,
    cbu: true,
    cuenta: true,
    email: true,
    emitir: true,
    guardarCliente: true,
    pdf: true,
    previsualizar: true,
    transferencia: true,
  })
  .extend({
    cliente: lineText(100).optional(),
    condicionVenta: lineText(200).nullable().optional(),
    descripcion: lineText(PDF_DESCRIPTION_MAX).optional(),
    // Como `--item`: sin `|`, que separa las partes (así los escribe el comando que se le da a la persona).
    items: z
      .array(
        itemJsonSchema.extend({
          codigo: itemText(50).optional(),
          descripcion: itemText(PDF_DESCRIPTION_MAX),
          unidad: z.union([itemText(50), z.number()]).optional(),
        }),
      )
      .optional(),
    receptorDomicilio: lineText(200).optional(),
    receptorNombre: lineText(200).optional(),
  });

const input = {
  comprobante: voucherInput.describe(
    [
      'Los datos del comprobante. Lo que falte sale de la configuración de la persona.',
      'montoTotal: el total, con IVA incluido.',
      'items: en lugar de montoTotal (nunca los dos), los renglones del PDF con `descripcion`, `cantidad` y `precioUnitario` (con IVA incluido); el total es su suma.',
      `concepto: ${billingConceptValueSchema.options.join(', ')}.`,
      'Para quién: cliente (uno guardado), o tipoDocumento (cuit, cuil, dni, consumidor-final) con numeroDocumento.',
      `ivaReceptor: ${billingIvaConditionSchema.options.join(', ')}.`,
      'Las fechas, DD/MM/AAAA.',
      'En una nota: `comprobanteAsociado` con `atajo`, `numero` y `puntoVenta`, o `periodoAsociado` con `desde` y `hasta`.',
    ].join('\n'),
  ),
  tipo: shortcutOf(Object.values(VOUCHER_KIND_MAP).filter(({ isElectronicCredit }) => !isElectronicCredit)),
};

// --- Salida -----------------------------------------------------------------------------------------------------------

/** Lo que se le manda a ARCA, con sus nombres. Sin `Opcionales`: en una FCE trae el CBU y el alias. */
export const sentRequest = fields(
  ...(['CanMisMonExt', 'CbteFch', 'CbteTipo', 'Concepto', 'CondicionIVAReceptorId', 'DocNro', 'DocTipo'] as const),
  ...(['FchServDesde', 'FchServHasta', 'FchVtoPago', 'ImpIVA', 'ImpNeto', 'ImpOpEx', 'ImpTotConc'] as const),
  ...(['ImpTotal', 'ImpTrib', 'MonCotiz', 'MonId', 'PtoVta'] as const),
).extend({
  CbtesAsoc: listOf(fields('CbteFch', 'Cuit', 'Nro', 'PtoVta', 'Tipo')),
  Iva: listOf(fields('BaseImp', 'Id', 'Importe')),
  PeriodoAsoc: fields('FchDesde', 'FchHasta').optional(),
});

const preview = fields('atajo', 'comprobante', 'estado', 'previsualizacion', 'puntoVenta', 'tipoArca').extend({
  avisos: texts,
  solicitud: sentRequest,
  sugerencias: texts,
});

export const issuedVoucher = fields(
  'atajo',
  'caeVencimiento',
  'comprobante',
  'numero',
  'puntoVenta',
  'tipoArca',
).extend({
  avisos: texts,
  cae: z.string().nullable(),
  errores: listOf(fields('codigo').extend({ mensaje: text })),
  estado: z.string(),
  guardadoLocal: fields('guardado').nullable().optional(),
  observaciones: texts,
  pdf: z
    .object({ ruta: z.string().optional() })
    .transform(({ ruta }) => (ruta === undefined ? 'no se pudo hacer' : 'guardado'))
    .optional(),
  solicitud: sentRequest,
  sugerencias: texts,
});

// --- Lo que pasó ------------------------------------------------------------------------------------------------------

/**
 * Un error que pudo ser después de mandarlo. Los demás son de antes, y el de la llamada que emite sale siempre como
 * `EMISSION_UNCERTAIN`: por eso, si se cortó la conexión con otro código, tampoco se mandó.
 */
const maybeSent = ({ codigo, error }: { readonly codigo: string; readonly error?: string | null }) =>
  (['OUTPUT_WRITE_ERROR', 'UNEXPECTED_ERROR'] satisfies ErrorCode[] as string[]).includes(codigo) &&
  !isUnreachableError(new Error(error ?? ''));

const emissionError = z.object({
  codigo: z.string(),
  // En un dato mal escrito es una lista: solo importan los de `EMISSION_UNCERTAIN`.
  detalles: z.object({ cae: z.string().optional(), pendiente: z.string().optional() }).catch({}),
  error: text,
  sugerencia: text,
});

const pendingCommand = (entorno: ArcliEnvironment, id?: string) =>
  formatShellCommand(
    ['arcli', 'pendientes', ...(id === undefined ? [] : ['reintentar', shortId({ id })]), `--${entorno}`],
    process.platform,
  );

/** Puede estar emitido: lo único que sigue es buscarlo en ARCA. */
const unknownOutcome = (entorno: ArcliEnvironment, reason: string, pendingId?: string, detail: object = {}) => ({
  entorno,
  emitido: 'no-se-sabe',
  ...(pendingId === undefined ? {} : { pendiente: pendingId }),
  mensaje: `${reason} Puede estar emitido: no lo pidas de nuevo ni lo emitas de otra forma. ${
    pendingId === undefined
      ? 'En unos minutos, buscalo con `pendientes`; si no está ahí, entre los `comprobantes` de hoy.'
      : 'En unos minutos, seguilo con `reintentar_pendiente` y el id de `pendiente`, que primero lo busca en ARCA.'
  } Si la persona prefiere hacerlo ella, \`comando\` es para ${personTerminal()}. No lo corras vos.`,
  comando: pendingCommand(entorno, pendingId),
  ...detail,
});

/** Si se emitió, si no, o si no se sabe. Ante cualquier cosa que no se entienda, no se sabe. */
function emissionAnswer(entorno: ArcliEnvironment, { stderr, stdout }: ScriptResult): McpAnswer {
  // Primero lo que dijo ARCA: un CAE vale aunque después haya fallado otra cosa.
  const { data } = issuedVoucher.safeParse(readJson(stdout));

  if (data?.cae) {
    return answer({ entorno, emitido: 'si', ...data });
  }

  if (data?.estado === 'rechazado') {
    return answer({ entorno, emitido: 'no', mensaje: 'ARCA lo rechazó: no está emitido.', ...data });
  }

  const raw = readJson(stderr);
  const { data: failure } = emissionError.safeParse(raw);

  if (!failure || maybeSent(failure)) {
    return answer(unknownOutcome(entorno, 'ARCLI se cortó antes de decir qué pasó.'));
  }

  const { codigo, detalles, error, sugerencia } = failure;

  if (codigo !== ('EMISSION_UNCERTAIN' satisfies ErrorCode)) {
    return errorAnswer(raw, entorno, { emitido: 'no' });
  }

  // El freno de ventas repetidas: esta no se mandó, y la igual ya tiene CAE.
  if (detalles.cae) {
    return answer({
      entorno,
      emitido: 'no',
      codigo,
      mensaje: `${error} Preguntale a la persona si es otra venta: si dice que sí, pedilo de nuevo y lo confirma en el cuadro.`,
    });
  }

  return answer(
    unknownOutcome(entorno, error ?? '', detalles.pendiente, {
      codigo,
      // Sin pendiente, la sugerencia dice cómo buscar su número.
      ...(detalles.pendiente ? {} : { sugerencia }),
    }),
  );
}

// --- Emitir -----------------------------------------------------------------------------------------------------------

export type PendingJson = ReturnType<typeof serializePendings>['pendientes'][number];
type IssuedJson = Pick<
  ReturnType<typeof serializePeriodVouchers>['comprobantes'][number],
  'cae' | 'comprobante' | 'moneda' | 'numero' | 'numeroDocumento' | 'puntoVenta' | 'total'
>;

const dateText = (date: string | undefined) => (date ? formatArcaDateAsArgentineDate(date) : undefined);

/** Lo que dice si dos ventas son iguales, como `isEqualSale`: además del tipo y el punto de venta, a quién y por cuánto. */
const isSameSale = (
  { DocNro, ImpTotal, MonId }: UnnumberedVoucherRequest,
  sale: { readonly document: unknown; readonly moneda: string | null; readonly total: number | null },
) => Number(sale.document ?? 0) === DocNro && Math.abs(sale.total ?? 0) === ImpTotal && sale.moneda === MonId;

/** Los pendientes de un entorno, con todos sus datos: para mirarlos acá, no para mostrárselos a la IA. */
export const readPendingList = async (entorno: ArcliEnvironment, read: ReadArcli): Promise<readonly PendingJson[]> =>
  (
    await read({
      args: ['pendientes', `--${entorno}`, '--json'],
      environment: entorno,
      shown: ownJson<ReturnType<typeof serializePendings>>(),
    })
  ).pendientes;

/** Una venta igual que se mandó y no se sabe si salió. Una sin enviar o rechazada no está emitida. */
async function findUnconfirmed(
  solicitud: UnnumberedVoucherRequest,
  entorno: ArcliEnvironment,
  read: ReadArcli,
): Promise<PendingJson | undefined> {
  return (await readPendingList(entorno, read)).find(
    ({ estado, moneda, motivo, puntoVenta, receptor, tipoArca: type, total }) =>
      estado !== 'sin-enviar' &&
      motivo !== 'rechazado' &&
      type === solicitud.CbteTipo &&
      puntoVenta === solicitud.PtoVta &&
      isSameSale(solicitud, { document: receptor, moneda, total }),
  );
}

/** Las ventas iguales del mismo día ya emitidas y guardadas en esta computadora. */
async function findIssued(
  tipo: string,
  solicitud: UnnumberedVoucherRequest,
  entorno: ArcliEnvironment,
  read: ReadArcli,
): Promise<readonly IssuedJson[]> {
  const day = arcaDateToIsoDate(solicitud.CbteFch);
  const date = formatArcaDateAsArgentineDate(solicitud.CbteFch);
  const { comprobantes } = await read({
    args: [
      ...['comprobantes', tipo, `--desde=${date}`, `--hasta=${date}`, `--pv=${solicitud.PtoVta}`],
      ...[`--${entorno}`, '--json'],
    ],
    environment: entorno,
    shown: ownJson<ReturnType<typeof serializePeriodVouchers>>(),
  });

  return comprobantes.filter(
    ({ fecha, moneda, numeroDocumento, total }) =>
      fecha === day && isSameSale(solicitud, { document: numeroDocumento, moneda, total }),
  );
}

type Receiver = Pick<VoucherInput, 'receptorDomicilio' | 'receptorNombre'>;

/**
 * El nombre y el domicilio del receptor: lo que se escribió, lo del cliente guardado y, con un CUIT, lo que falte del
 * padrón. Si el padrón no contesta, sin eso. `fromPadron` es lo que hay que mandar escrito: lo demás ya lo tiene el
 * comando que emite.
 */
async function findReceiver(
  { cliente, receptorDomicilio, receptorNombre }: VoucherInput,
  { DocNro, DocTipo }: UnnumberedVoucherRequest,
  entorno: ArcliEnvironment,
  read: ReadArcli,
): Promise<{ readonly fromPadron: Receiver; readonly receiver: Receiver }> {
  const saved =
    cliente === undefined
      ? undefined
      : await read({
          args: ['clientes', 'ver', cliente, `--${entorno}`, '--json'],
          environment: entorno,
          shown: ownJson<SerializedClient>(),
        });
  const known = defined<Receiver>({
    receptorDomicilio: receptorDomicilio ?? saved?.domicilio ?? undefined,
    receptorNombre: receptorNombre ?? saved?.nombre ?? saved?.nombreFantasia ?? undefined,
  });

  if ((known.receptorDomicilio && known.receptorNombre) || !isTaxIdDocumentType(DocTipo)) {
    return { fromPadron: {}, receiver: known };
  }

  try {
    const { domicilio, nombre } = await read({
      args: ['padron', String(DocNro), `--${entorno}`, '--json'],
      environment: entorno,
      shown: ownJson<{ readonly domicilio: string | null; readonly nombre: string | null }>(),
    });
    const fromPadron = defined<Receiver>({
      receptorDomicilio: known.receptorDomicilio ? undefined : (domicilio ?? undefined),
      receptorNombre: known.receptorNombre ? undefined : (nombre ?? undefined),
    });

    return { fromPadron, receiver: { ...known, ...fromPadron } };
  } catch (error) {
    if (error instanceof CommandFailure) {
      return { fromPadron: {}, receiver: known };
    }

    throw error;
  }
}

/**
 * Lo confirmado, con lo que salió de la fecha, la config, el cliente guardado o el padrón ya escrito: si algo de eso cambia
 * o no contesta al emitir, sale lo que se vio.
 */
function confirmedVoucher(
  comprobante: VoucherInput,
  solicitud: UnnumberedVoucherRequest,
  fromPadron: Receiver,
): VoucherInput {
  const { comprobanteAsociado: associated, mismaMoneda, periodoAsociado: period } = comprobante;
  const isForeign = isForeignCurrency({ currencyCode: solicitud.MonId });
  const [rate] = solicitud.Iva ?? [];
  const [sent] = solicitud.CbtesAsoc ?? [];

  return defined<VoucherInput>({
    ...comprobante,
    ...fromPadron,
    // Con `alicuotas`, cada una ya está escrita. La C no informa IVA.
    alicuotaIva: rate && !comprobante.alicuotas ? ivaRateFromId(rate.Id) : comprobante.alicuotaIva,
    codigoMoneda: solicitud.MonId,
    comprobanteAsociado:
      associated &&
      defined({
        ...associated,
        fecha: associated.fecha && (dateText(sent?.CbteFch) ?? associated.fecha),
        tipo: sent && isWithheld(getVoucherKindByArcaType(sent.Tipo)) ? sent.Tipo : associated.tipo,
      }),
    concepto: conceptFromCode(solicitud.Concepto),
    // Con la misma moneda la pone ARCA, según la fecha.
    cotizacionMoneda: isForeign && !mismaMoneda ? solicitud.MonCotiz : comprobante.cotizacionMoneda,
    dia: undefined,
    fechaComprobante: dateText(solicitud.CbteFch),
    ivaReceptor: ivaConditionFromCode(solicitud.CondicionIVAReceptorId) ?? comprobante.ivaReceptor,
    periodoAsociado:
      period && solicitud.PeriodoAsoc
        ? { desde: dateText(solicitud.PeriodoAsoc.FchDesde), hasta: dateText(solicitud.PeriodoAsoc.FchHasta) }
        : period,
    puntoVenta: solicitud.PtoVta,
    servicioDesde: dateText(solicitud.FchServDesde),
    servicioHasta: dateText(solicitud.FchServHasta),
    vencimientoPago: dateText(solicitud.FchVtoPago),
  });
}

/** Un renglón del cuadro por ítem: "Ítem 1: Remera, 2 x $ 15.000 = $ 30.000". */
function itemRows({ items = [] }: VoucherInput, currency: string): ChangeRow[] {
  return parseBillingItems(itemsFromJson(items)).flatMap((item, index) => {
    const { detail, title, total } = describeBillingItem(item, toIsoCurrencyCode(currency));

    return row(`Ítem ${index + 1}`, `${title}, ${detail} = ${total}`);
  });
}

/** Lo que dice la casilla del sí. */
export const EMIT_LABEL = 'Sí, emitir';

export const ENVIRONMENT_TEXT: Readonly<Record<ArcliEnvironment, string>> = {
  produccion: 'PRODUCCIÓN. Es un comprobante de verdad',
  testing: 'testing. Es de prueba, sin validez fiscal',
};

/** Un dato del cuadro, si se sabe. */
export const row = (dato: string, ahora: string | null | undefined): ChangeRow[] => (ahora ? [{ ahora, dato }] : []);

function issuedRow(issued: readonly IssuedJson[]): ChangeRow[] {
  const last = issued.at(-1);

  return last
    ? row(
        'Ya emitida, con esta fecha',
        `${last.comprobante} ${formatVoucherNumber(last.puntoVenta, last.numero)} (CAE ${last.cae})${issued.length > 1 ? ` y ${issued.length - 1} más` : ''}`,
      )
    : [];
}

const emitVoucher = defineConfirmedTool({
  description:
    'Emite en ARCA un comprobante A, B o C (factura, nota o recibo). Antes, la persona ve la vista previa y la confirma en un cuadro. Usalo solo si pidió emitir; si falta un dato, preguntáselo. De a uno: no hay lotes. La respuesta dice `emitido`: `si`, `no` o `no-se-sabe`. Con `no-se-sabe` no lo pidas de nuevo: seguilo con `reintentar_pendiente`. No sirve para la Factura E ni para la Factura de Crédito Electrónica.',
  input: { entorno: environment, ...input },
  level: 'emite',
  name: 'emitir_comprobante',
  review: async ({ comprobante, entorno, tipo }, read) => {
    const { avisos, solicitud } = await read({
      args: [tipo, '--previsualizar', `--${entorno}`, '--json'],
      environment: entorno,
      file: comprobante,
      shown: ownJson<{ readonly avisos: readonly string[]; readonly solicitud: UnnumberedVoucherRequest }>(),
    });
    // El de la solicitud: con el mismo atajo puede ser el sujeto a retención.
    const kind = getVoucherKindByArcaType(solicitud.CbteTipo)!;
    const unconfirmed = await findUnconfirmed(solicitud, entorno, read);

    if (unconfirmed) {
      return {
        nothing: unknownOutcome(
          entorno,
          'Este no se mandó: hay una venta igual que quedó sin confirmar.',
          unconfirmed.id,
        ),
      };
    }

    const issued = await findIssued(tipo, solicitud, entorno, read);
    const { fromPadron, receiver } = await findReceiver(comprobante, solicitud, entorno, read);
    const question = formatEmissionQuestion(formatVoucherWithArticle(kind), entorno);
    const another = repeatedSalesQuestion(1);

    return {
      accept: issued.length > 0 ? another.yes : EMIT_LABEL,
      answerOf: (result) => emissionAnswer(entorno, result),
      // Sin `--emitir`: en la terminal muestra la vista previa y pregunta, salvo con `emitir true` en la config.
      command: [tipo, ...voucherFlags(comprobante, solicitud), `--${entorno}`],
      commandNote:
        'Avisale que muestra la vista previa y pregunta, pero si su configuración tiene `emitir true`, lo emite sin preguntar.',
      question: issued.length > 0 ? `Ya hay una venta igual emitida. ${another.message} ${question}` : question,
      rows: [
        ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
        ...issuedRow(issued),
        ...row('Comprobante', kind.displayName),
        ...billingPayloadRows({
          payload: solicitud,
          receiver: { ivaConditionFromPadron: false, name: receiver.receptorNombre },
        }).flatMap(([dato, ahora]) => row(dato, ahora)),
        ...row('Domicilio', receiver.receptorDomicilio),
        ...itemRows(comprobante, solicitud.MonId),
        // Con ítems la descripción no se usa: va el aviso de la vista previa.
        ...row('Descripción', comprobante.items?.length ? undefined : comprobante.descripcion),
        ...row('Condición de venta', comprobante.condicionVenta === null ? 'ninguna' : comprobante.condicionVenta),
        ...avisos.flatMap((aviso) => row('Aviso', aviso)),
      ],
      save: {
        args: [tipo, '--emitir', `--${entorno}`, '--json'],
        environment: entorno,
        file: confirmedVoucher(comprobante, solicitud, fromPadron),
        shown: issuedVoucher,
      },
      undone: { entorno, emitido: 'no' },
    };
  },
  title: 'Emitir un comprobante',
});

const previewVoucher = defineTool({
  command: ({ comprobante, tipo }) => ({ args: [tipo, '--previsualizar'], file: comprobante, shown: preview }),
  description:
    'Arma un comprobante A, B o C (factura, nota o recibo), lo valida y muestra lo que se le mandaría a ARCA. No emite nada: para eso está `emitir_comprobante`, que ya muestra la vista previa. No sirve para la Factura E ni para la Factura de Crédito Electrónica.',
  input,
  name: 'previsualizar_comprobante',
  title: 'Vista previa de un comprobante',
});

export const VOUCHER_TOOLS: readonly McpTool[] = [previewVoucher, emitVoucher];
