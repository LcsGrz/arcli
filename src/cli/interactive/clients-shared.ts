import { ivaConditionCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../modules/billing/billing.labels';
import { type BillingIvaCondition, billingIvaConditionSchema } from '../../modules/billing/billing.schemas';
import type { ClientCountries } from '../../modules/clients/client-input';
import type { ClientPadronOptions } from '../../modules/clients/client-padron';
import { normalizeClientEmail } from '../../modules/clients/client-rules';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { Taxpayer } from '../../modules/padron/padron';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { systemClock } from '../../services/time/system-clock';
import { attentionNoticesPanel, writeTerminalError } from '../../ui';
import type { CliLocalRuntime } from '../arca-runtime';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import type { LocalClients } from '../local-clients';
import { openLocalVoucherRecords } from '../local-records';

import { waitForArca } from './arca-wait';
import type { Choice } from './prompts';
import type { InteractiveSession } from './session';

/*
 * Lo común del menú "Clientes" del asistente (CLIENTES-1 PR 4): la base de una entrada al menú, los avisos y lo que
 * comparten agregar y editar (el padrón, la tabla de países, las condiciones y los emails).
 */

/** Después de una opción: seguir en el menú Clientes, o volver al principal (se emitió una factura). */
export type ClientsOutcome = 'menu' | 'seguir';

/** Los títulos de los avisos, como en `arcli clientes`. */
export const PADRON_WARNINGS = 'Padrón';
export const LOCAL_DATA_WARNINGS = 'Datos locales';

export function writeClientWarnings(title: string, warnings: readonly string[]): void {
  if (warnings.length > 0) {
    writeTerminalError(() => attentionNoticesPanel(title, warnings));
  }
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
          throw lookup.error;
        }

        if (lookup && 'taxpayer' in lookup) {
          return lookup.taxpayer ?? null;
        }

        return waitForArca('Consultando el padrón...', () =>
          new ArcaPadronGateway(context.session().arca).getTaxpayer(cuit),
        );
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
