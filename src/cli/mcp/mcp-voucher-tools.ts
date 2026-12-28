import { z } from 'zod';

import type { ErrorCode } from '../../lib/errors/error-codes';
import { issuerJson } from '../../lib/identity/run-issuer';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isReferenceRateNotice } from '../../modules/billing/billing.currency';
import { billingJsonInputSchema } from '../../modules/billing/billing.json-input';
import { PDF_DESCRIPTION_MAX } from '../../modules/billing/pdf-description';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { voucherPronoun } from '../../modules/catalog/voucher-names';
import {
  billingConceptValueSchema,
  billingDocumentTypeSchema,
  billingIvaConditionSchema,
} from '../../modules/catalog/voucher-values';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { assertSavedItemCurrencies } from '../../modules/items/saved-items';
import { shortId } from '../../modules/pending/pending-commands';
import type { serializePendings } from '../../modules/pending/pendings.presenter';
import { repeatedSalesQuestion } from '../../modules/pending/repeated-sale.presenter';
import { scheduledAlikeIn } from '../../modules/pending/scheduled.presenter';
import type { ScriptResult } from '../../services/process/run-node-script';
import { whereText } from '../emission-texts';

import { confirmedVoucher, scheduledVoucher } from './confirmed-voucher';
import { answer, errorAnswer, maybeSent, type McpAnswer, personTerminal, readJson } from './mcp-answer';
import { sameIssuerNote } from './mcp-issuers';
import {
  isSchedule,
  lookAtSchedule,
  NOT_SCHEDULED,
  scheduleAmount,
  scheduleAnswer,
  scheduleArgs,
  scheduleCommand,
  scheduledComprobante,
  scheduleInput,
  scheduleNotes,
  scheduleRows,
  scheduleSummary,
  scheduleText,
} from './mcp-schedule';
import { amountText, emissionQuestion, emissionSummary, EMIT_LABEL } from './mcp-summary';
import {
  defineConfirmedTool,
  defineTool,
  environment,
  HOW_CONFIRMS,
  lineText,
  type McpTool,
  noticeRows,
  ownJson,
  type ReadArcli,
} from './mcp-tool';
import { fields, issuerFields, listOf, text, texts } from './shown-fields';
import { isSameSale, shownVoucher } from './shown-voucher';
import { voucherArgs } from './voucher-flags';
import { voucherItem, withShownItems } from './voucher-items';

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
export const voucherInput = billingJsonInputSchema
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
      mensaje: `${error} Preguntale a la persona si es otra venta: si dice que sí, pedilo de nuevo y lo confirma ahí.`,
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

/** Lo que dice la casilla del sí si ya hay una igual que sale otro día, o si es para programar. */
export const OTHER_SALE_LABEL = 'Sí, es otra venta';

const EMITS_BY_CONFIG =
  'muestra la vista previa y pregunta, pero si su configuración tiene `emitir true`, lo emite sin preguntar.';

const emitVoucher = defineConfirmedTool({
  description: `Emite en ARCA un comprobante A, B o C (factura, nota o recibo) o, con \`programar\`, lo deja para que salga otro día. Usalo solo si la persona pidió emitir o programar; si falta un dato, preguntáselo. Antes de llamarla para emitir, usá \`previsualizar_comprobante\` y mostrale en el chat sus \`datos\`, en una lista de un renglón por dato, con los avisos y cuáles no te dijo y salieron de su configuración (período, vencimiento, punto de venta). Para programar no: esa vista previa es con las fechas de hoy. No le pidas vos la confirmación antes: la pide esta herramienta, ${HOW_CONFIRMS}, y es la única que vale. De a uno: no hay lotes. La respuesta dice \`emitido\`: \`si\`, \`no\` o \`no-se-sabe\`. Con \`no-se-sabe\` no lo pidas de nuevo: seguilo con \`reintentar_pendiente\`. Con \`programar\` no se emite ahora: \`emitido\` es \`no\` y \`programada: "si"\` dice que quedó; está bien así, no lo emitas ni lo pidas de nuevo. No sirve para la Factura E ni para la Factura de Crédito Electrónica.`,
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

    const { fromPadron, issued, kind, receiver, rows } = await shownVoucher(
      { comprobante: look ? scheduledComprobante(comprobante, look) : comprobante, entorno, items, solicitud, tipo },
      read,
    );
    const scheduledAlike = [...new Set(avisos.map(scheduledAlikeIn).filter((alike) => alike !== undefined))];
    const isRepeated = issued.length > 0;
    const amount = look ? scheduleAmount(solicitud, look) : amountText(solicitud);
    const question = emissionQuestion(kind, entorno, {
      amount,
      isRepeated,
      scheduledAlike,
      when: look && scheduleText(asked, look),
    });
    const shown = {
      // Sin los que ya dice el cuadro arriba: una igual programada, y que la cotización es la de cuando sale.
      avisos: avisos.filter((aviso) => !scheduledAlikeIn(aviso) && !isReferenceRateNotice(aviso)).length,
      issued,
      items: items.length,
      name: receiver.receptorNombre,
      otherSale: scheduledAlike.length > 0 ? `Esta, ${whereText(entorno)} por ${amount}` : undefined,
    };
    const otherSale = isRepeated || scheduledAlike.length > 0;
    const allRows = [...(look ? scheduleRows(look) : []), ...rows, ...noticeRows(avisos)];

    if (look) {
      return {
        accept: otherSale
          ? OTHER_SALE_LABEL
          : `Sí, programar${voucherPronoun(kind)}${asked.repetir === undefined ? '' : ' todos los meses'}`,
        answerOf: (result) => scheduleAnswer(entorno, look, result),
        command: [...voucherArgs(tipo, comprobante, solicitud, entorno), ...scheduleCommand(asked, look)],
        notes: scheduleNotes(look),
        otherSale,
        question,
        rows: allRows,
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
        // En la terminal muestra la vista previa de ese día y pregunta siempre, también con `emitir true` en la config.
        seeAll: 'comando',
        summary: emissionSummary(solicitud, { ...shown, schedule: scheduleSummary(look) }),
        undone: { entorno, ...NOT_SCHEDULED },
      };
    }

    return {
      accept: scheduledAlike.length > 0 ? OTHER_SALE_LABEL : isRepeated ? repeatedSalesQuestion(1).yes : EMIT_LABEL,
      answerOf: (result) => emissionAnswer(entorno, result),
      command: voucherArgs(tipo, comprobante, solicitud, entorno),
      commandNote: `Avisale que ${EMITS_BY_CONFIG}`,
      otherSale,
      question,
      rows: allRows,
      save: {
        args: [tipo, '--emitir', `--${entorno}`, '--json'],
        environment: entorno,
        file: confirmedVoucher(voucher, solicitud, fromPadron),
        shown: issuedVoucher,
      },
      seeAll: 'chat',
      summary: emissionSummary(solicitud, shown),
      undone: { entorno, emitido: 'no' },
    };
  },
  title: 'Emitir un comprobante',
});

const previewVoucher = defineTool({
  command: ({ comprobante, entorno, tipo }) => ({
    args: [tipo, '--previsualizar'],
    file: comprobante,
    shown: preview.transform(({ solicitud, ...shown }) => ({
      ...shown,
      comando: formatShellCommand(
        [
          'arcli',
          ...voucherArgs(
            tipo,
            comprobante,
            { DocNro: Number(solicitud.DocNro), DocTipo: Number(solicitud.DocTipo) },
            entorno,
          ),
        ],
        process.platform,
      ),
      solicitud,
    })),
  }),
  complete: async ({ comprobante, entorno, tipo }, data, read) => {
    const { items } = await withShownItems(comprobante, read, { fixesPrices: false });
    const { solicitud } = ownJson<{ readonly solicitud: UnnumberedVoucherRequest }>().parse(data);
    const { rows } = await shownVoucher({ comprobante, entorno, items, solicitud, tipo }, read);

    return { datos: rows.map(({ ahora, dato }) => ({ dato, valor: ahora })), ...data };
  },
  description: `Arma un comprobante A, B o C (factura, nota o recibo), lo valida y muestra lo que se le mandaría a ARCA. No emite nada: para eso está \`emitir_comprobante\`, que ya muestra un resumen. Si la persona pide ver el detalle, o todo antes de emitir, usá esta y mostrale \`datos\`, que ya está escrito para ella, como una lista de un renglón por dato (\`dato: valor\`) y no como una tabla; y después los \`avisos\` y \`comando\`, que es para que lo corra en ${personTerminal()}: ${EMITS_BY_CONFIG} No lo corras vos. No sirve para la Factura E ni para la Factura de Crédito Electrónica.`,
  input,
  name: 'previsualizar_comprobante',
  title: 'Vista previa de un comprobante',
});

export const VOUCHER_TOOLS: readonly McpTool[] = [previewVoucher, emitVoucher];
