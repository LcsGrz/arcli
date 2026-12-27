import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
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

import { answer, type McpAnswer, personTerminal } from './mcp-answer';
import type { Review, ReviewedChange } from './mcp-tool';

/*
 * El sí de la persona antes de guardar o de emitir, en un cuadro del programa de IA (elicitation de MCP). La IA no lo contesta: lo
 * muestra y lo contesta el programa. Sirve para cualquier herramienta que dé un `ReviewedChange`.
 */

const QUESTION_KEY = 'confirmacion';

/** Se confirma con el sí marcado: aceptar el cuadro sin contestarlo no alcanza. */
const confirmed = z.object({ confirmar: z.literal(true) });

/** Lo que se espera a la persona en los programas de antes de la revisión 2026-07-28, que dejan el pedido abierto. */
const ANSWER_TIMEOUT_MS = 10 * 60_000;

/** Lo más largo que se muestra de un texto que no se guarda. Lo que se guarda se ve siempre entero. */
const MAX_SHOWN_LENGTH = 500;

const runByHand = (use = 'Si la persona lo quiere hacer igual') =>
  `${use}, pasale \`comando\` para que lo corra en ${personTerminal()}. No lo corras vos.`;

const NOT_SAVED = {
  cambio: 'Algo cambió después de mostrarlo. Pedilo de nuevo, para que la persona vea cómo queda.',
  cancelado: 'La persona cerró el cuadro sin contestar.',
  fallo: 'El programa de IA no pudo mostrar el cuadro para confirmar.',
  rechazado: 'La persona no lo confirmó.',
  'sin-cuadro': 'Este programa de IA no muestra el cuadro para confirmar.',
} as const;

type NotSavedReason = keyof typeof NOT_SAVED;

/** Lo que se mostró: alcanza para saber si lo que se va a guardar es lo mismo y para dar el comando. */
interface Shown {
  readonly command: string;
  readonly commandNote?: string;
  readonly commandUse?: string;
  readonly fingerprint: string;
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

/** El texto del cuadro. */
function changeMessage({ everyIssuer, notes = [], question, rows }: ReviewedChange): string {
  const issuer = everyIssuer ? undefined : shownIssuer();

  return [
    shortLine(question),
    '',
    // Con más de un CUIT, arriba de todo: al lado del entorno.
    ...(issuer ? [`Emisor: ${shortLine(issuerLabel(issuer))}`] : []),
    ...rows.flatMap(({ ahora, antes, dato }) =>
      antes === undefined
        ? [`${plainLine(dato)}: ${plainLine(ahora)}`]
        : [plainLine(dato), `  Antes: ${shortLine(antes)}`, `  Ahora: ${plainLine(ahora)}`],
    ),
    ...(notes.length > 0 ? ['', ...notes.map((note) => `- ${shortLine(note)}`)] : []),
  ].join('\n');
}

function shownOf(change: ReviewedChange): Shown {
  const { attachment, args, file } = change.save;
  const { notes, question, rows, version } = change;
  // Con el CUIT, también si hay uno solo: un sí dado para uno no vale para otro.
  const seen = JSON.stringify([runIssuer()?.cuit, question, rows, notes, args, file, version]);

  return {
    // Con el CUIT de ahora: la respuesta puede llegar en un pedido con otro.
    command: withIssuerFlag(formatShellCommand(['arcli', ...change.command], process.platform)),
    commandNote: change.commandNote && withIssuerFlags(change.commandNote),
    commandUse: change.commandUse,
    fingerprint: createHash('sha256')
      .update(seen)
      .update(attachment ?? '')
      .digest('hex'),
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

const formOf = (change: ReviewedChange): ElicitRequestFormParams => ({
  message: changeMessage(change),
  mode: 'form',
  requestedSchema: {
    properties: { confirmar: { title: change.accept ?? 'Sí, lo confirmo', type: 'boolean' } },
    required: ['confirmar'],
    type: 'object',
  },
});

/** `undefined` si la persona dijo que sí. */
function rejectionOf(responses: Record<string, unknown> | undefined): NotSavedReason | undefined {
  if (acceptedContent(responses, QUESTION_KEY, confirmed)) {
    return undefined;
  }

  const response = inputResponse(responses, QUESTION_KEY);

  if (response.kind !== 'elicit') {
    return 'fallo';
  }

  return response.action === 'cancel' ? 'cancelado' : 'rechazado';
}

interface Steps {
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
 * el SDK traduce, porque si el cuadro falla contesta él, sin el comando).
 */
export function createConfirmation(server: McpServer): Confirm {
  /** Lo mostrado y sin contestar. Cada uno sirve una vez: repetir una respuesta no guarda de nuevo. */
  const pending = new Map<string, Shown>();
  /**
   * De a una, mirar de nuevo y guardar: si llegan dos iguales a la vez, la segunda mira cuando la primera ya terminó y ve lo
   * que dejó.
   */
  const confirmations = createTaskQueue(1);

  const finish = async (
    shown: Shown,
    responses: Record<string, unknown> | undefined,
    { review, save }: Steps,
  ): Promise<McpAnswer> => {
    const rejection = rejectionOf(responses);

    if (rejection) {
      return notSaved(rejection, shown);
    }

    return confirmations.add(async () => {
      const change = await review();

      if ('nothing' in change) {
        return answer(change.nothing);
      }

      return shownOf(change).fingerprint === shown.fingerprint ? save(change) : notSaved('cambio', shown);
    });
  };

  return async ({ mcpReq }, steps) => {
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

      return finish(shown, mcpReq.inputResponses, steps);
    }

    const change = await steps.review();

    if ('nothing' in change) {
      return answer(change.nothing);
    }

    const shown = shownOf(change);
    // Los programas de la revisión nueva dicen en cada pedido qué saben hacer; los de antes, al conectarse.
    const envelope: Readonly<Record<string, unknown>> = mcpReq.envelope ?? {};
    const current = envelope[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- es la de los programas de antes; los nuevos van por `current`
    const { elicitation } = current ?? server.server.getClientCapabilities() ?? {};

    // `elicitation: {}` es la forma vieja de decir que muestra formularios.
    if (!elicitation || (elicitation.url && !elicitation.form)) {
      return notSaved('sin-cuadro', shown);
    }

    const form = formOf(change);

    if (current) {
      const requestState = randomUUID();

      pending.set(requestState, shown);

      return inputRequired({ inputRequests: { [QUESTION_KEY]: inputRequired.elicit(form) }, requestState });
    }

    const response = await server.server
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- solo llega acá un programa de antes
      .elicitInput(form, { relatedRequestId: mcpReq.id, signal: mcpReq.signal, timeout: ANSWER_TIMEOUT_MS })
      .catch(() => undefined);

    return finish(shown, { [QUESTION_KEY]: response }, steps);
  };
}
