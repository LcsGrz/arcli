import { AppError } from '../../lib/errors/app-error';
import { upperFirst } from '../../lib/text/title-case';
import { ivaConditionCode } from '../../modules/catalog/arca-codes';
import { formatIvaConditionLabel } from '../../modules/catalog/labels';
import { type BillingIvaCondition, billingIvaConditionSchema } from '../../modules/catalog/voucher-values';
import type { ClientCountries } from '../../modules/clients/client-input';
import type { ClientPadronOptions } from '../../modules/clients/client-padron';
import { normalizeClientEmail } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import { formatClientAsText } from '../../modules/clients/clients.presenter';
import type { BankAccount } from '../../modules/config/bank-accounts';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { Taxpayer } from '../../modules/padron/padron';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { systemClock } from '../../services/time/system-clock';
import { attentionNoticesPanel, noticePanel, writeTerminalError, writeTerminalOutput } from '../../ui';
import type { CliLocalRuntime } from '../arca-runtime';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import type { LocalClients } from '../local-clients';
import { openLocalVoucherRecords } from '../local-records';

import { waitForArca } from './arca-wait';
import { nameClientFields } from './client-from-vouchers.presenter';
import { waitForPadron } from './padron-wait';
import { type Choice, isPromptCancellation } from './prompts';
import { isUnreadableClients } from './saved-clients';
import type { InteractiveSession } from './session';

/*
 * Lo común del menú "Clientes" del asistente (CLIENTES-1 PR 4): la base de una entrada al menú, los avisos y lo que
 * comparten agregar y editar (el padrón, la tabla de países, las condiciones y los emails).
 */

/** Después de una opción: seguir en el menú Clientes, o volver al principal (se emitió una factura). */
export type ClientsOutcome = 'menu' | 'seguir';

/** Los títulos de los avisos, en `arcli clientes` y en el menú Clientes. */
export const PADRON_WARNINGS = 'Padrón';
export const LOCAL_DATA_WARNINGS = 'Datos locales';

/**
 * Los avisos en texto, en un panel de atención con de qué son (`Padrón`, `Datos locales`): en stderr, así stdout
 * queda con la ficha. Alineados a la izquierda: suelen ser de varias líneas, con qué hacer.
 */
export function writeClientWarnings(title: string, warnings: readonly string[]): void {
  if (warnings.length > 0) {
    writeTerminalError(() => attentionNoticesPanel(title, warnings));
  }
}

/**
 * Lo que sale en texto de agregar o actualizar: la ficha (con el pie `GUARDADO` si se guardó algo) y los avisos del
 * padrón y de las copias diarias, cada uno con su título.
 */
export function writeClientResult(
  clients: Pick<LocalClients, 'takeBackupWarnings'>,
  result: { readonly client: StoredClient; readonly warnings: readonly string[] },
  { bankAccounts, saved }: { readonly bankAccounts: readonly BankAccount[]; readonly saved: boolean },
): void {
  writeTerminalOutput(formatClientAsText(result.client, { bankAccounts, saved }));
  writeClientWarnings(PADRON_WARNINGS, result.warnings);
  writeClientWarnings(LOCAL_DATA_WARNINGS, clients.takeBackupWarnings());
}

/** La config, el entorno y el CUIT, sin certificado: la agenda funciona sin él (revisión de #367). */
export type ClientsRuntime = Pick<CliLocalRuntime, 'config' | 'cuit' | 'environment'>;

/**
 * La base de clientes del menú: una por vez que se entra, con las copias que no se pudieron hacer como avisos. La
 * sesión de ARCA (certificado incluido) se arma recién al emitir, consultar el padrón o la tabla de países.
 */
export interface ClientsContext {
  readonly clients: LocalClients;
  readonly runtime: ClientsRuntime;
  readonly session: () => InteractiveSession;
}

/**
 * La base de comprobantes del entorno, para el menú Clientes: los últimos de la ficha (`findByReceiver`) y los
 * receptores de "Agregar desde tus comprobantes" (`listReceivers`). Un error de la base sale como `LOCAL_DATA_ERROR` de
 * la base de comprobantes (no de la de clientes). Sin CUIT en la config no hay base: ninguno.
 */
export function localVoucherRecords(
  runtime: ClientsRuntime,
): Pick<VoucherRecordStore, 'findByReceiver' | 'listReceivers'> {
  const { cuit } = runtime;
  const store = cuit === undefined ? undefined : openLocalVoucherRecords({ ...runtime, cuit });
  const read = async <T>(run: (opened: VoucherRecordStore) => Promise<T>, none: T): Promise<T> => {
    try {
      return store ? await run(store) : none;
    } catch (error) {
      throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment: runtime.environment });
    }
  };

  return {
    findByReceiver: (numeroDocumento, limit, clienteId) =>
      read((opened) => opened.findByReceiver(numeroDocumento, limit, clienteId), []),
    listReceivers: () => read((opened) => opened.listReceivers(), []),
  };
}

/** El padrón al agregar: lo que ya se consultó (en el asistente o en Consultas) se reusa, sin otra consulta. */
export function padronOptions(
  context: Pick<ClientsContext, 'runtime' | 'session'>,
  lookup: { readonly error?: unknown; readonly taxpayer?: null | Taxpayer } | undefined,
  enabled: boolean,
): ClientPadronOptions {
  return {
    clock: systemClock,
    enabled,
    environment: context.runtime.environment,
    gateway: () => ({
      getTaxpayer: async (cuit) => {
        if (lookup?.error !== undefined) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- es el error de la consulta, como llegó
          throw lookup.error;
        }

        if (lookup && 'taxpayer' in lookup) {
          return lookup.taxpayer ?? null;
        }

        return waitForPadron(context.session, cuit);
      },
    }),
  };
}

/** La tabla de países de ARCA, solo si el país se escribe por nombre (como `--pais-destino`). */
export function countriesOf(context: Pick<ClientsContext, 'session'>): ClientCountries {
  return () =>
    waitForArca('Consultando los países en ARCA...', () =>
      createExportVoucherGateway(context.session().runtime).getDestinationCountries(),
    );
}

/** Las condiciones de IVA, para elegir la de un cliente (todas: el cliente no tiene letra). */
export function ivaConditionChoices(): Array<Choice<BillingIvaCondition>> {
  return billingIvaConditionSchema.options.map((condition) => ({
    name: formatIvaConditionLabel(ivaConditionCode(condition)),
    value: condition,
  }));
}

/** Emails separados por coma o espacio, cada uno con forma de email. */
export function validateEmails(value: string): string | true {
  const wrong = splitEmails(value).find((email) => normalizeClientEmail(email) === undefined);

  return wrong === undefined ? true : `"${wrong}" no parece un email.`;
}

export const splitEmails = (value: string) => value.split(/[\s,;]+/).filter(Boolean);

/**
 * Los errores de `addClient` y `editClient` que no tienen que sacar del formulario: los de ARCLI (`AppError`), como un
 * dato que no es válido, un alias de otro, un país que no está en la tabla o el padrón que no respondió, que se arreglan
 * cambiando algo o probando de nuevo. Un error que no es de ARCLI (un bug), Ctrl+C, la base de clientes que no se puede
 * leer y el cliente que ya no está siguen de largo: volver al formulario no los arregla.
 */
export function isCorrectableClientError(error: unknown): error is AppError {
  return (
    error instanceof AppError &&
    !isPromptCancellation(error) &&
    !isUnreadableClients(error) &&
    error.code !== 'CANCELLED' &&
    error.code !== 'CLIENT_NOT_FOUND'
  );
}

/** El dato que nombra el error (`detalles.campo`: `alias`, `paisDestino`, `padron`…), para dejar el cursor ahí. */
export function clientErrorField(error: AppError): string | undefined {
  const field = error.details?.campo;

  return typeof field === 'string' ? field : undefined;
}

/**
 * El error de un guardado que vuelve al formulario, en un aviso: con cada dato como se ve en la pantalla ("el CUIT del
 * país", no `--cuit-pais`) y la sugerencia sin las oraciones que mandan a un comando, que en el asistente no se escribe.
 */
export function writeClientSaveError(error: AppError): void {
  const message = nameClientFields(error.message.trim());
  const suggestion = (error.suggestion ?? '')
    .split(/(?<=\.)\s+/)
    .filter((sentence) => sentence.trim() !== '' && !sentence.includes('`arcli'))
    .map(nameClientFields)
    .join(' ');
  const text = [upperFirst(message), suggestion].filter(Boolean).join(' ');

  writeTerminalOutput(noticePanel(text, 'warning'));
}
