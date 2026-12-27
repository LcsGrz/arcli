import { z } from 'zod';

import { arcaDateToIsoDate, formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { issuerJson } from '../../lib/identity/run-issuer';
import { defined } from '../../lib/objects/defined';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { billingPayloadRows } from '../../modules/billing/billing.display';
import { billingJsonInputSchema } from '../../modules/billing/billing.json-input';
import { PDF_DESCRIPTION_MAX } from '../../modules/billing/pdf-description';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import {
  conceptFromCode,
  isTaxIdDocumentType,
  ivaConditionFromCode,
  ivaRateFromId,
} from '../../modules/catalog/arca-codes';
import { getVoucherKindByArcaType, isWithheld, VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle, voucherPronoun } from '../../modules/catalog/voucher-names';
import {
  billingConceptValueSchema,
  billingDocumentTypeSchema,
  billingIvaConditionSchema,
} from '../../modules/catalog/voucher-values';
import type { SerializedClient } from '../../modules/clients/client-changes.presenter';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { assertSavedItemCurrencies } from '../../modules/items/saved-items';
import { shortId } from '../../modules/pending/pending-commands';
import type { serializePendings } from '../../modules/pending/pendings.presenter';
import { repeatedSalesQuestion } from '../../modules/pending/repeated-sale.presenter';
import { scheduledAlikeIn } from '../../modules/pending/scheduled.presenter';
import type { serializePeriodVouchers } from '../../modules/period-vouchers/period-vouchers.export';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import type { ScriptResult } from '../../services/process/run-node-script';
import { formatEmissionQuestion, formatScheduleQuestion } from '../emission-texts';

import { answer, CommandFailure, errorAnswer, maybeSent, type McpAnswer, personTerminal, readJson } from './mcp-answer';
import { sameIssuerNote } from './mcp-issuers';
import {
  isSchedule,
  lookAtSchedule,
  NOT_SCHEDULED,
  scheduleAnswer,
  scheduleArgs,
  scheduleCommand,
  scheduleInput,
  scheduleNotes,
  scheduleRows,
  scheduleText,
} from './mcp-schedule';
import {
  type ChangeRow,
  defineConfirmedTool,
  defineTool,
  environment,
  lineText,
  type McpTool,
  ownJson,
  type ReadArcli,
  row,
} from './mcp-tool';
import { fields, issuerFields, listOf, text, texts } from './shown-fields';
import { voucherFlags, type VoucherInput } from './voucher-flags';
import { itemRows, voucherItem, withShownItems } from './voucher-items';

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
    items: z.array(voucherItem).optional(),
    receptorDomicilio: lineText(200).optional(),
    receptorNombre: lineText(200).optional(),
  });

const input = {
  comprobante: voucherInput.describe(
    [
      'Los datos del comprobante. Lo que falte sale de la configuración de la persona.',
      'montoTotal: el total, con IVA incluido.',
      'items: en lugar de montoTotal (nunca los dos), los renglones del PDF con `descripcion`, `cantidad` y `precioUnitario` (con IVA incluido); el total es su suma. Uno guardado (herramienta `items`) va con `item` (su alias, descripción entera o id) y `cantidad`: lo demás sale de lo guardado. `precioUnitario`, ahí, solo para cobrar otro precio en este comprobante.',
      `concepto: ${billingConceptValueSchema.options.join(', ')}.`,
      `Para quién: cliente (uno guardado), o tipoDocumento (${billingDocumentTypeSchema.options.join(', ')}) con numeroDocumento. De un pasaporte con letras ARCA solo recibe los números: preguntale a la persona cuál usar.`,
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
  emisor: issuerFields,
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
  emisor: issuerFields,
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
  ...issuerJson(),
  emitido: 'no-se-sabe',
  ...(pendingId === undefined ? {} : { pendiente: pendingId }),
  mensaje: `${reason} Puede estar emitido: no lo pidas de nuevo ni lo emitas de otra forma. ${
    pendingId === undefined
      ? 'En unos minutos, buscalo con `pendientes`; si no está ahí, entre los `comprobantes` de hoy.'
      : 'En unos minutos, seguilo con `reintentar_pendiente` y el id de `pendiente`, que primero lo busca en ARCA.'
  }${sameIssuerNote()} Si la persona prefiere hacerlo ella, \`comando\` es para ${personTerminal()}. No lo corras vos.`,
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

/**
 * Lo mismo, para programarlo. Las fechas van como se escribieron: se cuentan desde el día en que sale, que ya está fijo, y
 * así queda guardado igual que con el comando.
 */
const scheduledVoucher = (...[comprobante, solicitud, fromPadron]: Parameters<typeof confirmedVoucher>): VoucherInput =>
  defined<VoucherInput>({
    ...confirmedVoucher(comprobante, solicitud, fromPadron),
    dia: comprobante.dia,
    fechaComprobante: undefined,
    servicioDesde: comprobante.servicioDesde,
    servicioHasta: comprobante.servicioHasta,
    vencimientoPago: comprobante.vencimientoPago,
  });

/** Lo que dice la casilla del sí. */
export const EMIT_LABEL = 'Sí, emitir';
/** La misma, si ya hay una igual que sale otro día, o si es para programar. */
const OTHER_SALE_LABEL = 'Sí, es otra venta';

export const ENVIRONMENT_TEXT: Readonly<Record<ArcliEnvironment, string>> = {
  produccion: 'PRODUCCIÓN. Es un comprobante de verdad',
  testing: 'testing. Es de prueba, sin validez fiscal',
};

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
    'Emite en ARCA un comprobante A, B o C (factura, nota o recibo) o, con `programar`, lo deja para que salga otro día. Antes, la persona ve la vista previa y la confirma en un cuadro. Usalo solo si pidió emitir o programar; si falta un dato, preguntáselo. De a uno: no hay lotes. La respuesta dice `emitido`: `si`, `no` o `no-se-sabe`. Con `no-se-sabe` no lo pidas de nuevo: seguilo con `reintentar_pendiente`. Con `programar` no se emite ahora: `emitido` es `no` y `programada: "si"` dice que quedó; está bien así, no lo emitas ni lo pidas de nuevo. No sirve para la Factura E ni para la Factura de Crédito Electrónica.',
  input: { entorno: environment, ...input, ...scheduleInput },
  level: 'emite',
  name: 'emitir_comprobante',
  review: async ({ comprobante, ...asked }, read) => {
    const { entorno, tipo } = asked;
    const schedules = isSchedule(asked);
    // Uno programado toma el precio de ese día.
    const { items, voucher } = await withShownItems(comprobante, read, { fixesPrices: !schedules });
    const look = schedules ? await lookAtSchedule(asked, voucher, read) : undefined;
    const { avisos, solicitud } = look
      ? { avisos: look.avisos, solicitud: look.vistaPrevia.solicitud }
      : await read({
          args: [tipo, '--previsualizar', `--${entorno}`, '--json'],
          environment: entorno,
          file: voucher,
          shown: ownJson<{ readonly avisos: readonly string[]; readonly solicitud: UnnumberedVoucherRequest }>(),
        });

    // Con el precio ya escrito, la vista previa no compara la moneda del guardado. `solicitud.MonId` es la que se emite.
    assertSavedItemCurrencies(items, solicitud.MonId);

    // El de la solicitud: con el mismo atajo puede ser el sujeto a retención.
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- la solicitud la armó ARCLI: su tipo existe
    const kind = getVoucherKindByArcaType(solicitud.CbteTipo)!;
    const unconfirmed = await findUnconfirmed(solicitud, entorno, read);

    if (unconfirmed) {
      return {
        nothing: unknownOutcome(
          entorno,
          `${look ? 'No se programó' : 'Este no se mandó'}: hay una venta igual que quedó sin confirmar.`,
          unconfirmed.id,
          look && { programada: 'no' },
        ),
      };
    }

    const issued = await findIssued(tipo, solicitud, entorno, read);
    const { fromPadron, receiver } = await findReceiver(comprobante, solicitud, entorno, read);
    const another = repeatedSalesQuestion(1);
    const scheduledAlike = avisos.map(scheduledAlikeIn).filter((alike) => alike !== undefined);
    // En la pregunta, y no solo en las filas: programadas las dos, el día que salen nada frena la segunda.
    const same = [...new Set([...(issued.length > 0 ? ['una venta igual emitida'] : []), ...scheduledAlike])];
    const withSame = (question: string) =>
      same.length > 0 ? `Ya hay ${same.join(' y ')}. ${another.message} ${question}` : question;
    const rows = [
      ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
      ...issuedRow(issued),
      ...row('Comprobante', kind.displayName),
      ...billingPayloadRows({
        payload: solicitud,
        receiver: { ivaConditionFromPadron: false, name: receiver.receptorNombre },
      }).flatMap(([dato, ahora]) => row(dato, ahora)),
      ...row('Domicilio', receiver.receptorDomicilio),
      ...itemRows(items, solicitud.MonId),
      // Con ítems la descripción no se usa: va el aviso de la vista previa.
      ...row('Descripción', look?.descripcion ?? (comprobante.items?.length ? undefined : comprobante.descripcion)),
      ...row(
        'Condición de venta',
        comprobante.condicionVenta === null ? 'ninguna' : (look?.condicionVenta ?? comprobante.condicionVenta),
      ),
      ...avisos.flatMap((aviso) => row('Aviso', aviso)),
    ];

    if (look) {
      return {
        accept:
          same.length > 0
            ? OTHER_SALE_LABEL
            : `Sí, programar${voucherPronoun(kind)}${asked.repetir === undefined ? '' : ' todos los meses'}`,
        answerOf: (result) => scheduleAnswer(entorno, look, result),
        command: [tipo, ...voucherFlags(comprobante, solicitud), ...scheduleCommand(asked, look), `--${entorno}`],
        notes: scheduleNotes(look),
        question: withSame(
          formatScheduleQuestion(entorno, `${formatVoucherWithArticle(kind)} ${scheduleText(asked, look)}`),
        ),
        rows: scheduleRows(look, rows),
        save: {
          args: scheduleArgs(asked, look),
          environment: entorno,
          file: {
            ...scheduledVoucher(voucher, solicitud, fromPadron),
            // La de la vista previa es de referencia: cada mes va la oficial, y con una escrita no se puede repetir.
            ...(asked.repetir === undefined ? {} : { cotizacionMoneda: undefined }),
          },
          shown: ownJson<object>(),
        },
        undone: { entorno, ...NOT_SCHEDULED },
      };
    }

    return {
      accept: scheduledAlike.length > 0 ? OTHER_SALE_LABEL : issued.length > 0 ? another.yes : EMIT_LABEL,
      answerOf: (result) => emissionAnswer(entorno, result),
      // Sin `--emitir`: en la terminal muestra la vista previa y pregunta, salvo con `emitir true` en la config.
      command: [tipo, ...voucherFlags(comprobante, solicitud), `--${entorno}`],
      commandNote:
        'Avisale que muestra la vista previa y pregunta, pero si su configuración tiene `emitir true`, lo emite sin preguntar.',
      question: withSame(formatEmissionQuestion(formatVoucherWithArticle(kind), entorno)),
      rows,
      save: {
        args: [tipo, '--emitir', `--${entorno}`, '--json'],
        environment: entorno,
        file: confirmedVoucher(voucher, solicitud, fromPadron),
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
