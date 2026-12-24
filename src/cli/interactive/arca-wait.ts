import { asQuery } from '../../lib/errors/query-error';
import type { EmissionInterruption } from '../../modules/emission/emission-interruption';
import type { EmissionOutcome } from '../../modules/emission/emission-outcome';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import {
  type DeliveryInterruption,
  finishCut,
  guardDelivery,
  guardEmission,
  interruptibleWait,
  isWaiting,
  ResentSignalError,
} from '../interruption';
import { withPendingSpinner } from '../pending-spinner';
import { createProgress } from '../progress';
import { isPromptCancellation } from '../prompt-cancellation';
import { withSpinner } from '../spinner';

import { showAssistantError } from './show-assistant-error';

/**
 * Las esperas a ARCA del asistente (ARQ-11). Es el unico archivo del asistente que importa el spinner (lo controla
 * ESLint): asi ninguna espera queda sin Ctrl+C.
 */

export interface ArcaWaitOptions {
  /** El spinner arranca recien si `run` sigue pendiente: lo que puede no consultar nada no parpadea. */
  readonly pending?: boolean;
  /** Si falla, el error queda marcado como de una consulta y no habla de emitir (`asQuery`). */
  readonly query?: boolean;
}

/**
 * Espera a ARCA con un spinner (sin texto, sin spinner). Ctrl+C la corta enseguida: vuelve al menu como un Ctrl+C en una
 * pregunta y corta las consultas que `run` tenga en curso (`withCancellableQueries`). `run` solo trae datos: no escribe
 * nada, porque lo que haga despues de cortada no se ve. `signal` es para lo que no pasa por el SDK, como un `fetch`;
 * `setText` le cambia el texto al spinner (por ejemplo, si se espera a la base de esta computadora).
 */
export function waitForArca<T>(
  text: string | null,
  run: (signal: AbortSignal, setText: (text: string) => void) => Promise<T>,
  { pending = false, query = false }: ArcaWaitOptions = {},
): Promise<T> {
  const wait = (setText: (text: string) => void): Promise<T> =>
    interruptibleWait((signal) =>
      withCancellableQueries(signal, () => (query ? asQuery(() => run(signal, setText)) : run(signal, setText))),
    );

  // Adentro de otra espera ya gira su spinner: dos a la vez se pisan.
  if (isWaiting()) {
    return wait(() => undefined);
  }

  return pending
    ? withPendingSpinner(text, wait)
    : withSpinner(text, (spinner) =>
        wait((next) => {
          if (spinner) {
            spinner.text = next;
          }
        }),
      );
}

/**
 * Espera algo de esta computadora que ya está en curso y no se corta (lo que sigue guardándose al cerrar el asistente),
 * con un spinner que arranca solo si tarda (`setText` le cambia el texto). No es una espera a ARCA: Ctrl+C no se ataja
 * y corta ARCLI como siempre.
 */
export function waitForLocalSaves<T>(text: string, run: (setText: (text: string) => void) => Promise<T>): Promise<T> {
  return withPendingSpinner(text, run);
}

/**
 * Emite como los comandos (`guardEmission`), con el spinner (`setSpinnerText` le cambia el texto: por ejemplo, si se
 * espera a la base de esta computadora para guardar): con algo enviado, Ctrl+C espera la respuesta y lo avisa;
 * con dos, deja de esperar y el proceso corta recien con el error escrito (que no se sabe si se emitio). Sin nada
 * enviado, corta las consultas y vuelve al menu como un Ctrl+C en una pregunta. `deliver` escribe el resultado y genera
 * el PDF; un error que lance, como el de la emision, sigue de largo hasta el menu.
 */
export async function emitWaitingForArca<R>(
  text: string,
  emit: (
    interruption: EmissionInterruption,
    setSpinnerText: (text: string) => void,
    /** Para lo que pregunta en el medio: saca el spinner y lo vuelve a poner. */
    progress: ReturnType<typeof createProgress>,
  ) => Promise<EmissionOutcome<R>>,
  deliver: (outcome: EmissionOutcome<R>, delivery: DeliveryInterruption) => Promise<void>,
): Promise<void> {
  const progress = createProgress(false);
  const stop = progress.stop;

  progress.show(text);

  let failure: { readonly error: unknown } | undefined;

  try {
    await guardEmission(
      { beforeNotice: stop, cancelBeforeSending: true, json: false, onCut: stop },
      (interruption, queries) => withCancellableQueries(queries, () => emit(interruption, progress.setText, progress)),
      async (outcome, delivery) => {
        stop();
        await deliver(outcome, delivery);
      },
    );
  } catch (error) {
    failure = { error };
  } finally {
    stop();
  }

  // Con todo escrito: con una sola señal se dejan de atajar, con dos se corta el proceso. Antes de cortar se escribe el
  // error, que ya no llega al menu.
  const resent = await finishCut(async () => {
    if (failure && !isPromptCancellation(failure.error)) {
      await showAssistantError(failure.error);
    }
  });

  if (resent) {
    throw new ResentSignalError(resent);
  }

  if (failure) {
    throw failure.error;
  }
}

/**
 * Entrega algo ya emitido (el email de un comprobante de la lista) como `email enviar`: Ctrl+C corta el envío y, a
 * diferencia del comando, el asistente sigue. Otra señal termina el proceso, con el resultado ya escrito. `deliver` no
 * lanza.
 */
export async function deliverWaiting(deliver: (delivery: DeliveryInterruption) => Promise<void>): Promise<void> {
  await guardDelivery(deliver, { cancelBeforeSending: true });

  const resent = await finishCut();

  if (resent) {
    throw new ResentSignalError(resent);
  }
}
