import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  type ClientCapabilities,
  type ElicitRequestFormParams,
  inputRequired,
  type InputRequiredResult,
  inputResponse,
  type McpServer,
  type ServerContext,
} from '@modelcontextprotocol/server';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

import { createTaskQueue } from '../../lib/concurrency/task-queue';
import { InputValidationError } from '../../lib/errors/app-error';
import { issuerLabel, runIssuer, shownIssuer } from '../../lib/identity/run-issuer';
import { withIssuerFlag, withIssuerFlags } from '../../lib/shell/issuer-flag';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import type { McpConfirmation } from '../../modules/config/config.schemas';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { repeatedSalesQuestion } from '../../modules/pending/repeated-sale.presenter';
import { askInWindow, type WindowAnswer } from '../../services/process/ask-in-window';
import { systemClock } from '../../services/time/system-clock';
import { uiSymbol } from '../../ui/primitives';
import { mcpConfirmation } from '../config-service';

import { answer, type McpAnswer, personTerminal } from './mcp-answer';
import { sameIssuerNote } from './mcp-issuers';
import { type ChangeRow, isNoticeRow, type Review, type ReviewedChange, row } from './mcp-tool';
import { withoutAccounts, withoutPrivateData } from './shown-fields';

/*
 * El sí de la persona antes de guardar o de emitir, como lo haya elegido (`mcp.confirmacion`):
 *
 * - `dialogo`: en un cuadro del programa de IA (elicitation de MCP) o, si no muestra cuadros, en una ventana de ARCLI. La IA
 *   no lo contesta ni elige cuál.
 * - `chat`: la IA le muestra los datos y repite el pedido con el código que vino con ellos. ARCLI no ve la conversación.
 * - `comando`: no se hace nada desde acá; se da el comando.
 *
 * Sirve para cualquier herramienta que dé un `ReviewedChange`, y ninguna sabe cuál es.
 */

const QUESTION_KEY = 'confirmacion';

/** Con la casilla, se confirma con el sí marcado: aceptar el cuadro sin contestarlo no alcanza. */
const confirmed = z.object({ confirmar: z.literal(true) });

/**
 * Los programas donde se comprobó que un formulario sin campos lo contesta la persona: ahí van solo los dos botones. En los demás
 * va la casilla, porque hay programas que lo aceptan solos, sin mostrarlo (Codex, el motor de ChatGPT, con acceso total).
 */
const buttonsOnlyClient = z.object({ name: z.enum(['claude-code']) });

/** El botón del sí, si la herramienta no dice otro. */
const ACCEPT_LABEL = 'Sí, lo confirmo';

/** Lo que se espera a la persona: con el pedido abierto (en la ventana y en los programas de antes de la revisión 2026-07-28) y en el chat. */
const ANSWER_TIMEOUT_MINUTES = 10;
const ANSWER_TIMEOUT_MS = ANSWER_TIMEOUT_MINUTES * 60_000;

/** Lo más largo que se muestra de un texto que no se guarda. En el cuadro, lo que se guarda se ve siempre entero. */
const MAX_SHOWN_LENGTH = 500;

/** Los renglones de la ventana, contando los que se parten: con más, los botones pueden quedar fuera de la pantalla. */
const MAX_WINDOW_LINES = 30;
const WINDOW_LINE_LENGTH = 60;

const runByHand = (use = 'Si la persona lo quiere hacer igual') =>
  `${use}, pasale \`comando\` para que lo corra en ${personTerminal()}. No lo corras vos.`;

const NOT_SAVED = {
  cambio: 'Algo cambió después de mostrarlo. Pedilo de nuevo, para que la persona vea cómo queda.',
  cancelado: 'La persona no contestó.',
  fallo: 'El programa de IA no pudo mostrar el cuadro para confirmar.',
  rechazado: 'La persona no lo confirmó.',
  'sin-cuadro': 'Este programa de IA no muestra el cuadro para confirmar, y no se pudo abrir la ventana de ARCLI.',
} as const;

type NotSavedReason = keyof typeof NOT_SAVED;

/** `undefined` si la persona dijo que sí. */
const WINDOW_REJECTIONS: Readonly<Record<WindowAnswer, NotSavedReason | undefined>> = {
  no: 'rechazado',
  si: undefined,
  'sin-respuesta': 'cancelado',
  'sin-ventana': 'sin-cuadro',
};

/** Lo que se mostró: alcanza para saber si lo que se va a guardar es lo mismo y para dar el comando. */
interface Shown {
  readonly command: string;
  readonly commandNote?: string;
  readonly commandUse?: string;
  readonly fingerprint: string;
  /** Si el cuadro lleva la casilla: la respuesta se lee según lo que se mandó. */
  readonly hasCheckbox: boolean;
  /** Cómo se dice que no se hizo. */
  readonly undone: object;
}

/** Un dato en una línea: sin saltos ni caracteres invisibles, que podrían armar otro renglón o darlo vuelta. */
function plainLine(text: string): string {
  return text.replace(/[\p{C}\s]+/gu, ' ').trim();
}

/** `plainLine` con tope, para lo que no se guarda. */
function shortLine(text: string): string {
  const characters = [...plainLine(text)];

  return characters.length > MAX_SHOWN_LENGTH
    ? `${characters.slice(0, MAX_SHOWN_LENGTH).join('')}…`
    : characters.join('');
}

/** Con cuál se hace, si hay más de uno y no vale para todos. */
function changeIssuer({ everyIssuer }: ReviewedChange): string | undefined {
  const shown = everyIssuer ? undefined : shownIssuer();

  return shown && shortLine(issuerLabel(shown));
}

/** El texto del cuadro. La pregunta y el resumen, sin renglones vacíos: hay programas que muestran solo los tres primeros. */
function changeMessage(
  change: ReviewedChange,
  changedLines = ({ ahora, antes = '', dato }: ChangeRow) => [
    plainLine(dato),
    `  Antes: ${shortLine(antes)}`,
    `  Ahora: ${plainLine(ahora)}`,
  ],
): string {
  const { notes = [], question, rows, summary } = change;
  const issuer = changeIssuer(change);
  // Los tres renglones dicen con qué CUIT: si no lo dice la pregunta, el que le sigue.
  const [first, ...others] = summary;
  const head = issuer && !question.includes(issuer) ? [joinParts([`Con ${issuer}`, first]), ...others] : summary;

  return [
    shortLine(question),
    ...head.map(shortLine),
    '',
    // Con más de un CUIT, arriba de todo: al lado del entorno.
    ...(issuer ? [`Emisor: ${issuer}`] : []),
    ...rows.flatMap((each) =>
      each.antes === undefined ? [`${plainLine(each.dato)}: ${plainLine(each.ahora)}`] : changedLines(each),
    ),
    ...(notes.length > 0 ? ['', ...notes.map((note) => `- ${shortLine(note)}`)] : []),
  ].join('\n');
}

const SEE_ALL = {
  chat: 'pedile la vista previa completa a tu programa de IA',
  comando: 'corré en la terminal el comando que te pase tu programa de IA: los muestra y te pregunta antes de seguir',
  escrito: 'miralos en el comando que te pase tu programa de IA, que los trae escritos',
} as const;

/** El mismo texto, con cada cambio en un renglón y hasta donde entra: la pregunta y el resumen van primero, y siempre entran. */
function windowText(change: ReviewedChange): string {
  const lines = changeMessage(change, ({ ahora, antes = '', dato }) => [
    `${plainLine(dato)}: ${shortLine(antes)} ${uiSymbol('arrow')} ${plainLine(ahora)}`,
  ]).split('\n');
  let used = 0;
  const end = lines.findIndex((line) => {
    used += Math.max(1, Math.ceil(line.length / WINDOW_LINE_LENGTH));

    return used > MAX_WINDOW_LINES;
  });

  return end === -1
    ? lines.join('\n')
    : [
        ...lines.slice(0, end),
        '',
        `Hay más datos que no entran acá (${lines.length - end}). Para verlos, no confirmes y ${SEE_ALL[change.seeAll ?? 'escrito']}.`,
      ].join('\n');
}

function shownOf(change: ReviewedChange, hasCheckbox: boolean): Shown {
  const { attachment, args, file } = change.save;
  const { notes, question, rows, summary, version } = change;
  // Con el CUIT, también si hay uno solo: un sí dado para uno no vale para otro.
  const seen = JSON.stringify([runIssuer()?.cuit, question, summary, rows, notes, args, file, version]);

  return {
    // Con el CUIT de ahora: la respuesta puede llegar en un pedido con otro.
    command: withIssuerFlag(formatShellCommand(['arcli', ...change.command], process.platform)),
    commandNote: change.commandNote && withIssuerFlags(change.commandNote),
    commandUse: change.commandUse,
    fingerprint: createHash('sha256')
      .update(seen)
      .update(attachment ?? '')
      .digest('hex'),
    hasCheckbox,
    undone: change.undone ?? { guardado: false },
  };
}

/** Si algo cambió no va el comando: haría otra cosa que la que se mostró. */
const notSaved = (motivo: NotSavedReason, { command, commandNote, commandUse, undone }: Shown): McpAnswer =>
  answer({
    ...undone,
    ...(motivo === 'cambio'
      ? { mensaje: NOT_SAVED[motivo] }
      : {
          comando: command,
          mensaje: [NOT_SAVED[motivo], runByHand(commandUse), commandNote].filter(Boolean).join(' '),
        }),
    motivo,
  });

/** Lo mismo que el cuadro, para que la IA se lo muestre a la persona. Sin números de cuenta; en lo que escribe ARCLI, sin rutas. */
function changeData(change: ReviewedChange) {
  const { notes = [], question, rows, summary } = change;
  const datum = (text: string) => withoutAccounts(plainLine(text));
  const ownText = (text: string) => withoutPrivateData(plainLine(text));

  return {
    pregunta: datum(question),
    resumen: summary.map(datum),
    datos: [...row('Emisor', changeIssuer(change)), ...rows.filter((each) => !isNoticeRow(each))].map(
      ({ ahora, antes, dato }) => ({
        dato: datum(dato),
        ...(antes === undefined ? {} : { antes: datum(antes) }),
        valor: datum(ahora),
      }),
    ),
    avisos: rows.filter(isNoticeRow).map(({ ahora }) => ownText(ahora)),
    notas: notes.map(ownText),
  };
}

const SHOW_ALL =
  'Mostrale a la persona, como mejor se lea, `pregunta`, todos los `datos`, los `avisos` y las `notas`, sin cambiar ningún importe ni sacar nada.';

const OTHER_SALE = `Puede ser la misma venta que otra: preguntale «${repeatedSalesQuestion(1).message}» y que conteste eso; un sí a secas no alcanza.`;

/** Lo que se contesta sin hacer nada: los datos y el comando que hace eso mismo y, por chat, el código para repetirlo. */
function toConfirm(change: ReviewedChange, code?: string): McpAnswer {
  const { command, commandNote, commandUse, otherSale, sameCommand, undone = { guardado: false } } = change;
  const written = (args: readonly string[]) => formatShellCommand(['arcli', ...args], process.platform);
  // Con `sameCommand`, `command` es para otra cosa, y `commandNote` habla de ese.
  const note = sameCommand ? commandUse && `${commandUse}, \`${written(command)}\`.` : commandNote;
  const steps =
    code === undefined
      ? [
          'No se hizo nada: la persona eligió correr ella los comandos.',
          SHOW_ALL,
          otherSale && OTHER_SALE,
          `Pasale \`comando\` entero, para que lo corra en ${personTerminal()}. No lo corras vos ni lo pidas de nuevo.`,
        ]
      : [
          'Todavía no se hizo nada: falta que la persona lo confirme en el chat.',
          SHOW_ALL,
          otherSale && OTHER_SALE,
          `Después esperá su respuesta en un mensaje nuevo: lo que dijo antes no cuenta. Solo si dice claramente que sí, repetí este mismo pedido con \`codigoConfirmacion\`, que sirve una vez y por ${ANSWER_TIMEOUT_MINUTES} minutos.${sameIssuerNote()} Si dice que no, o quiere cambiar algo, no lo uses.`,
          `Si prefiere hacerlo ella, \`comando\` es para ${personTerminal()}. No lo corras vos.`,
        ];

  return answer({
    ...undone,
    motivo: code === undefined ? 'por-comando' : 'espera-confirmacion',
    mensaje: [...steps, note].filter(Boolean).join(' '),
    ...changeData(change),
    comando: written(sameCommand ?? command),
    ...(code === undefined ? {} : { codigoConfirmacion: code }),
  });
}

const formOf = (change: ReviewedChange, { hasCheckbox }: Shown): ElicitRequestFormParams => ({
  message: changeMessage(change),
  mode: 'form',
  requestedSchema: hasCheckbox
    ? {
        properties: { confirmar: { title: change.accept ?? ACCEPT_LABEL, type: 'boolean' } },
        required: ['confirmar'],
        type: 'object',
      }
    : { properties: {}, type: 'object' },
});

/** `undefined` si la persona dijo que sí. */
function rejectionOf(
  responses: Record<string, unknown> | undefined,
  { hasCheckbox }: Shown,
): NotSavedReason | undefined {
  const response = inputResponse(responses, QUESTION_KEY);

  if (response.kind !== 'elicit') {
    return 'fallo';
  }

  switch (response.action) {
    case 'accept':
      return hasCheckbox && !acceptedContent(responses, QUESTION_KEY, confirmed) ? 'rechazado' : undefined;
    case 'cancel':
      return 'cancelado';
    case 'decline':
      return 'rechazado';
  }
}

interface Steps {
  /** El `codigoConfirmacion` que mandó la IA. */
  readonly code: string | undefined;
  /** Mira qué cambiaría, sin guardar. */
  readonly review: () => Promise<Review>;
  readonly save: (change: ReviewedChange) => Promise<McpAnswer>;
}

export type Confirm = (context: ServerContext, steps: Steps) => Promise<InputRequiredResult | McpAnswer>;

/**
 * Pregunta y, con un sí, guarda. Antes de guardar vuelve a mirar: si no es lo mismo que se mostró, no guarda.
 *
 * Desde la revisión 2026-07-28 del protocolo, la pregunta es la respuesta del pedido y el programa lo repite con lo que
 * contestó la persona. En las anteriores se pregunta con el pedido abierto (`elicitInput`, y no el `inputRequired` que
 * el SDK traduce, porque si el cuadro falla contesta él, sin el comando). A un programa que no muestra cuadros se le abre
 * la ventana, también con el pedido abierto: si lo cancela o se cierra, la ventana se cierra.
 */
export function createConfirmation(server: McpServer): Confirm {
  /** Lo mostrado y sin contestar. Cada uno sirve una vez: repetir una respuesta no guarda de nuevo. */
  const pending = new Map<string, Shown>();
  /** Lo mismo, por chat. Aparte: el código no contesta un cuadro, ni al revés. */
  const codes = new Map<string, { readonly expiresAt: number; readonly shown: Shown }>();
  /**
   * De a una, mirar de nuevo y guardar: si llegan dos iguales a la vez, la segunda mira cuando la primera ya terminó y ve lo
   * que dejó.
   */
  const confirmations = createTaskQueue(1);
  /** De a una ventana: dos juntas se tapan. */
  const windows = createTaskQueue(1);

  const finish = async (
    shown: Shown,
    rejection: NotSavedReason | undefined,
    { review, save }: Omit<Steps, 'code'>,
  ): Promise<McpAnswer> => {
    if (rejection) {
      return notSaved(rejection, shown);
    }

    return confirmations.add(async () => {
      const change = await review();

      if ('nothing' in change) {
        return answer(change.nothing);
      }

      return shownOf(change, shown.hasCheckbox).fingerprint === shown.fingerprint
        ? save(change)
        : notSaved('cambio', shown);
    });
  };

  /** Lo que se mostró con ese código, que deja de servir. */
  const takeCode = (code: string, mode: McpConfirmation): Shown => {
    if (mode !== 'chat') {
      throw new InputValidationError(
        '`codigoConfirmacion` no sirve: la persona no confirma por chat.',
        undefined,
        'Pedilo de nuevo sin ese dato.',
      );
    }

    const taken = codes.get(code);

    codes.delete(code);

    if (!taken || systemClock.now().getTime() > taken.expiresAt) {
      throw new InputValidationError(
        'Ese `codigoConfirmacion` ya se usó, venció o no existe.',
        undefined,
        'Antes de pedirlo de nuevo, fijate si ya se hizo. Si no, pedilo sin ese dato y mostrale otra vez los datos a la persona.',
      );
    }

    return taken.shown;
  };

  return async ({ mcpReq }, steps) => {
    // En cada pedido: cambiarlo no pide abrir de nuevo el programa de IA.
    const mode = mcpConfirmation();

    if (steps.code !== undefined) {
      return finish(takeCode(steps.code, mode), undefined, steps);
    }

    const id = mcpReq.requestState<string>();

    if (id !== undefined) {
      const shown = pending.get(id);

      pending.delete(id);

      if (!shown) {
        throw new InputValidationError(
          'Esa confirmación ya se usó o no existe.',
          undefined,
          'Antes de pedirlo de nuevo, fijate si ya se hizo.',
        );
      }

      return finish(shown, rejectionOf(mcpReq.inputResponses, shown), steps);
    }

    const change = await steps.review();

    if ('nothing' in change) {
      return answer(change.nothing);
    }

    if (mode === 'comando') {
      return toConfirm(change);
    }

    if (mode === 'chat') {
      const code = randomUUID();

      codes.set(code, {
        expiresAt: systemClock.now().getTime() + ANSWER_TIMEOUT_MS,
        shown: shownOf(change, false),
      });

      return toConfirm(change, code);
    }

    // Los programas de la revisión nueva dicen en cada pedido qué saben hacer; los de antes, al conectarse.
    const envelope: Readonly<Record<string, unknown>> = mcpReq.envelope ?? {};
    const current = envelope[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- como abajo
    const client = current ? envelope[CLIENT_INFO_META_KEY] : server.server.getClientVersion();
    const shown = shownOf(change, !buttonsOnlyClient.safeParse(client).success);
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- es la de los programas de antes; los nuevos van por `current`
    const { elicitation } = current ?? server.server.getClientCapabilities() ?? {};

    // `elicitation: {}` es la forma vieja de decir que muestra formularios.
    if (!elicitation || (elicitation.url && !elicitation.form)) {
      const reply = await windows.add(() =>
        askInWindow({
          accept: change.accept ?? ACCEPT_LABEL,
          signal: mcpReq.signal,
          text: windowText(change),
          timeoutMs: ANSWER_TIMEOUT_MS,
        }),
      );

      return finish(shown, WINDOW_REJECTIONS[reply], steps);
    }

    const form = formOf(change, shown);

    if (current) {
      const requestState = randomUUID();

      pending.set(requestState, shown);

      return inputRequired({ inputRequests: { [QUESTION_KEY]: inputRequired.elicit(form) }, requestState });
    }

    const response = await server.server
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- solo llega acá un programa de antes
      .elicitInput(form, { relatedRequestId: mcpReq.id, signal: mcpReq.signal, timeout: ANSWER_TIMEOUT_MS })
      .catch(() => undefined);

    return finish(shown, rejectionOf({ [QUESTION_KEY]: response }, shown), steps);
  };
}
