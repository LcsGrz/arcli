import type { ExportHabitual } from '../../modules/clients/client-habitual';
import type { StoredClient } from '../../modules/clients/client-store';
import { isForeignClient } from '../../modules/clients/saved-client';
import {
  type ExportFlowState,
  isSavedClientCountry,
  type SavedExportClientChoice,
  savedExportClientChoice,
} from '../../modules/interactive/export-input';
import { BACK } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';

import { SAVED_CLIENTS_HELP, savedClientRows } from './client-rows';
import { validateExportText } from './export-options';
import { askTextStep, chooseOrTypeStep } from './prompts';
import type { AssistantClients } from './saved-clients';
import type { ExportTables } from './steps/export';

/*
 * El cliente del exterior guardado en la factura E (CLIENTES-1 PR 4, docs/backlog/diseno-clientes-1-4.md §2, "La E"):
 * la pregunta del nombre con la lista de los guardados, y lo que se carga de él sin preguntar la primera vez.
 */

const CLIENT_NAME_QUESTION = 'Nombre o razón social del cliente del exterior:';

/** Lo del cliente guardado que no se pregunta, la primera vez (sin respuesta): queda editable. */
export const savedFor = (state: ExportFlowState, answered: unknown): SavedExportClientChoice | undefined =>
  answered === undefined ? state.savedClient : undefined;

/** Lo del cliente guardado que depende de su país (CUIT del país, ID impositivo): solo si el destino es ese. */
export const savedInCountry = (state: ExportFlowState, answered: unknown): SavedExportClientChoice | undefined =>
  isSavedClientCountry(state) ? savedFor(state, answered) : undefined;

/** Si cambia el cliente guardado elegido, lo que se cargó de él se vuelve a tomar del nuevo. */
export const CLIENT_DEPENDENCY = { fields: ['savedClient'], step: 'cliente' } as const;

/**
 * Si cambia un valor habitual del cliente elegido (otro cliente guardado, o uno escrito), el paso que lo precarga
 * (tipo, moneda, incoterm o forma de pago) olvida su respuesta y vuelve a precargar con el del nuevo. Otra moneda
 * habitual también vuelve a pedir los ítems, como cualquier cambio de moneda que olvida la respuesta.
 */
export const habitualDependency = (...keys: ReadonlyArray<keyof ExportHabitual>) =>
  ({ fields: keys.map((key) => `savedClientHabitual.${key}`), step: 'cliente' }) as const;

/** Si el destino deja de ser (o vuelve a ser) el país del cliente guardado, su CUIT del país y su ID se rehacen. */
export const SAVED_COUNTRY_DEPENDENCY = { fields: ['savedCountry'], step: 'pais' } as const;

/**
 * Los valores habituales de la E del cliente guardado elegido, como los usa `--cliente`: la moneda, el tipo, el incoterm
 * y la forma de pago arrancan marcados en sus preguntas, y el idioma va a los opcionales. Se cambian antes de emitir
 * sin tocar lo guardado.
 */
export const habitualOf = (state: Pick<ExportFlowState, 'savedClient'>): ExportHabitual =>
  state.savedClient?.habitual ?? {};

/** Los opcionales con el idioma habitual del cliente guardado elegido; sin él, los mismos. */
export function withHabitualLanguage(
  options: ExportFlowState['options'],
  savedClient: SavedExportClientChoice | undefined,
): ExportFlowState['options'] {
  const language = savedClient?.habitual.idioma;

  return language === undefined ? options : { ...options, language };
}

/**
 * El destino del cliente guardado, si está en la tabla de WSFEX. Si no está, lo avisa (una vez por pregunta) y el
 * destino se pregunta: el vínculo sigue, y `--pais-destino` va en el comando equivalente.
 */
export function savedDestination(state: ExportFlowState, answered: unknown): ExportFlowState['country'] | undefined {
  const saved = savedFor(state, answered);

  if (saved?.country) {
    return saved.country;
  }

  if (saved?.countryCode !== undefined) {
    writeTerminalOutput(
      noticePanel(
        `El país guardado de ${saved.name ?? saved.ref} (${saved.countryCode}) no está en la tabla de países de ARCA: elegí el destino.`,
        'warning',
      ),
    );
  }

  return undefined;
}

/**
 * El nombre del cliente del exterior. Con clientes del exterior guardados, la lista se filtra al escribir: elegir uno
 * carga su domicilio, país, CUIT del país e ID impositivo; "Usar lo escrito" sigue a mano. Sin guardados, la pregunta
 * de texto de siempre.
 */
export async function askClientName(
  clients: AssistantClients,
  tables: Pick<ExportTables, 'countries'>,
  previous: Partial<ExportFlowState> | undefined,
): Promise<typeof BACK | Partial<ExportFlowState>> {
  const foreign = (await clients.list()).filter(isForeignClient);

  if (foreign.length === 0) {
    const answer = await askTextStep(CLIENT_NAME_QUESTION, {
      previousAnswer: previous?.clientName,
      validate: validateExportText('clientName', 'El cliente'),
    });

    return answer === BACK ? BACK : { clientName: answer.trim(), savedClient: undefined };
  }

  const rows = savedClientRows(foreign);
  const previousClient = rows.find((row) => row.value.id === previous?.savedClient?.link.id)?.value;
  const answer = await chooseOrTypeStep<StoredClient | string>(CLIENT_NAME_QUESTION, rows, {
    help: `${SAVED_CLIENTS_HELP} Para otro, escribí su nombre.`,
    parse: (text) => text,
    // Lo escrito gana: "ACME" para un cliente nuevo no elige "ACME LLC" guardado. Una fila se elige con las flechas o
    // escribiéndola entera (revisión de #367).
    preferTyped: true,
    previous: previousClient ?? previous?.clientName,
    // Sin fila marcada: Enter sin escribir no elige al primero sin querer.
    requireChoice: 'Elegí uno de tus clientes o escribí el nombre del cliente.',
    validate: validateExportText('clientName', 'El cliente'),
  });

  if (answer === BACK || answer === undefined) {
    return BACK;
  }

  if (typeof answer === 'string') {
    return { clientName: answer.trim(), savedClient: undefined };
  }

  const choice = savedExportClientChoice(
    answer,
    tables.countries.find((country) => country.code === answer.pais),
  );

  return { clientName: choice.name ?? choice.ref, savedClient: choice };
}
