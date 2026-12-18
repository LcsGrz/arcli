import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputIssuesError } from '../../lib/errors/app-error';
import type {
  ClientCandidate,
  ClientFromVoucherResult,
  ClientsFromVouchersOutcome,
} from '../../modules/clients/client-from-vouchers';
import { clientDisplayName, formatClientDocument } from '../../modules/clients/client-rules';
import type { ClientData } from '../../modules/clients/client-store';
import { clientVoucherName, formatForeign } from '../../modules/clients/clients.presenter';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../../modules/config/config.schemas';
import { padronFailureParts } from '../../modules/padron/padron';
import { type AttentionNotice, attentionNoticesPanel, sheetPanel, uiSymbol } from '../../ui';

/*
 * Lo que se ve en "Agregar desde tus comprobantes" (Clientes en el asistente): cada receptor en la lista para elegir,
 * lo que dice si no hay a quién agregar, y qué se guardó y qué no. En texto y con paneles de `ui`, sin preguntar nada:
 * las preguntas son del asistente (`client-from-vouchers.flow.ts`). Sin nombrar flags: es el asistente.
 */

const separator = () => ` ${uiSymbol('separator')} `;

/** Con qué se nombra al receptor: la razón social o el nombre que quedó en su último comprobante, o su documento. */
export function clientCandidateName(candidate: ClientCandidate): string {
  return clientDisplayName(candidate.data);
}

/** `CUIT 30-71222222-7`, o `Exterior · Estados Unidos (212)` (`formatForeign`) para uno sin documento (la E). */
function identityOf(data: ClientData): string | undefined {
  return formatClientDocument(data) ?? formatForeign(data);
}

/** `Nombre · CUIT 30-71222222-7`, o solo el nombre si es el documento o no hay. */
function withIdentity(data: ClientData): string {
  const name = clientDisplayName(data);
  const identity = identityOf(data);

  return identity === undefined || identity === name ? name : `${name}${separator()}${identity}`;
}

/**
 * Una fila de la lista: corta, para que entre en una terminal de 40 columnas con el cursor y la marca (el nombre y,
 * entre paréntesis, cuántos comprobantes tiene). La descripción, debajo de la lista para la fila marcada, dice el
 * último (de donde salen los datos) y el documento o el país: `El último, Factura A del 01/12/2026 · CUIT
 * 30-71222222-7`. `short` es lo que queda escrito al elegirlo: solo el nombre.
 */
export function clientCandidateChoice(candidate: ClientCandidate): {
  readonly description: string;
  readonly name: string;
  readonly short: string;
} {
  const name = clientCandidateName(candidate);
  const identity = identityOf(candidate.data);
  const { fecha, tipo } = candidate.ultimo;
  const latest = `El último, ${clientVoucherName(tipo)} del ${formatArgentineDate(fecha)}`;

  return {
    description: [latest, identity === name ? undefined : identity]
      .filter((part) => part !== undefined)
      .join(separator()),
    name: `${name} (${candidate.cantidad})`,
    short: name,
  };
}

/**
 * Sin a quién ofrecer: `none` (ningún comprobante guardado del entorno tiene un receptor que se pueda guardar) o
 * `all-saved` (todos ya son clientes). Los comprobantes son los del entorno de la sesión; los clientes, de los dos.
 */
export function clientCandidatesEmptyText(kind: 'all-saved' | 'none', environment: ArcliEnvironment): string {
  const where = `tus comprobantes de ${formatEnvironmentLabel(environment)}`;

  return kind === 'all-saved'
    ? `Los receptores de ${where} ya son todos clientes.`
    : `No hay a quién agregar desde ${where}: ninguno de los guardados en esta computadora es a un receptor con CUIT, CUIL o DNI, ni una factura E con el nombre del cliente.`;
}

/** En testing, antes de guardar: la agenda no es de prueba. */
export const TESTING_CLIENTS_NOTICE = 'Se guardan en tus clientes, que son los mismos en testing y en producción.';

/**
 * Los datos de un cliente como los nombra el asistente, en lugar del flag de `clientes agregar` o `editar` que nombra el
 * error.
 */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  alias: 'el alias',
  contacto: 'la persona de contacto',
  cuil: 'el CUIL',
  cuit: 'el CUIT',
  'cuit-pais': 'el CUIT del país',
  dni: 'el DNI',
  domicilio: 'el domicilio',
  email: 'el email',
  'id-impositivo': 'el ID impositivo',
  nombre: 'la razón social',
  'nombre-fantasia': 'el nombre de fantasía',
  notas: 'las notas',
  'pais-destino': 'el país',
  telefono: 'el teléfono',
};

/** Un texto de `addClient` o `editClient` con cada flag (`` `--cuit-pais` ``) cambiado por el dato ("el CUIT del país"). */
export function nameClientFields(text: string): string {
  return text.replace(/`--([a-z-]+)`/g, (_flag, name: string) => FIELD_NAMES[name] ?? 'un dato');
}

/**
 * Por qué no se guardó uno: el mensaje del error (o cada problema, si es de la entrada) sin la sugerencia, que habla de
 * comandos. Los errores de `addClient` son los de `clientes agregar` y nombran su flag (`` `--cuit` ``): acá se dice el
 * dato ("el CUIT"). El test de este archivo pasa por los errores que puede dar `addClient` y falla si queda un flag.
 *
 * @internal Exportado para los tests.
 */
export function failureReason(error: unknown): string {
  const message =
    error instanceof InputIssuesError && error.issues.length > 0
      ? error.issues.map((issue) => `${issue.label}: ${issue.mensaje}`).join('; ')
      : error instanceof Error
        ? error.message.trim()
        : String(error);
  const named = nameClientFields(message);
  // Después del nombre y dos puntos, en minúscula; una sigla (`CUIT …`) queda como está.
  const lower = /^\p{Lu}\p{Ll}/u.test(named) ? `${named.charAt(0).toLowerCase()}${named.slice(1)}` : named;

  return lower.replace(/\.$/, '');
}

/**
 * Los que quedaron guardados, en un panel con el pie "Guardado": el nombre y el documento (o el país) de cada uno. Sin
 * ninguno, `undefined`.
 */
export function formatClientsSavedFromVouchers(results: readonly ClientFromVoucherResult[]): string | undefined {
  const created = results.flatMap((result) => (result.kind === 'created' ? [result.client] : []));

  if (created.length === 0) {
    return undefined;
  }

  return sheetPanel(
    created.length === 1 ? 'Cliente agregado' : `${created.length} clientes agregados`,
    created.map((client) => `${uiSymbol('bullet')} ${withIdentity(client)}`),
    { footer: created.length === 1 ? 'GUARDADO' : 'GUARDADOS', footerTone: 'success' },
  );
}

/** `A`, `A y B`, `A, B y C`. */
function listNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

/**
 * Lo que no se guardó, en un panel de atención: cada uno con su motivo (también el del exterior que ya estaba) y, si la
 * base de clientes cortó la serie, un solo aviso con su motivo y cuáles quedaron sin guardar. Sin nada, `undefined`.
 */
export function formatClientsFailedFromVouchers(outcome: ClientsFromVouchersOutcome): string | undefined {
  const { baseFailure, results } = outcome;
  const items = results.flatMap((result) => {
    if (result.kind === 'already-saved') {
      return [`${clientCandidateName(result.candidate)}: ya está guardado como ${clientDisplayName(result.client)}.`];
    }

    return result.kind === 'failed' && result.error !== baseFailure
      ? [`${clientCandidateName(result.candidate)}: ${failureReason(result.error)}.`]
      : [];
  });
  const cut = results.flatMap((result) =>
    result.kind === 'skipped' || (result.kind === 'failed' && result.error === baseFailure)
      ? [clientCandidateName(result.candidate)]
      : [],
  );
  const notices: AttentionNotice[] = [
    ...(items.length === 0
      ? []
      : [{ items, text: items.length === 1 ? 'Este quedó sin guardar:' : 'Estos quedaron sin guardar:' }]),
    ...(baseFailure === undefined
      ? []
      : [
          {
            text: `No se pudo guardar en tus clientes: ${failureReason(baseFailure)}.${
              results.some((result) => result.kind === 'skipped')
                ? ` No se siguió con los demás: ${listNames(cut)} ${cut.length === 1 ? 'quedó' : 'quedaron'} sin guardar.`
                : ''
            }`,
          },
        ]),
  ];

  if (notices.length === 0) {
    return undefined;
  }

  return attentionNoticesPanel(items.length + cut.length === 1 ? 'No se guardó' : 'No se guardaron', notices);
}

/** Lo que hace "Actualizar desde el padrón" de la ficha, para decirlo antes de mandar ahí. */
const UPDATE_FROM_PADRON =
  'Cuando ARCA responda, podés completarlos desde la ficha de cada cliente (en "Buscar un cliente", "Editar" y "Actualizar desde el padrón"), que reemplaza la razón social, la condición de IVA y el domicilio por los del padrón.';

/**
 * Los avisos del padrón, sin repetir: en testing, uno para la serie (no se consulta); en producción, uno por cada CUIT
 * que no figura y, si el padrón falló, uno solo con el motivo y qué hacer en palabras del asistente. Con el servicio
 * sin autorizar no se manda a "Actualizar desde el padrón": fallaría igual.
 */
export function clientsFromVouchersPadronWarnings(outcome: ClientsFromVouchersOutcome): readonly string[] {
  const { padronFailure } = outcome;
  const testing = outcome.padronInTesting
    ? [
        'En testing no se consulta el padrón: sus datos son de prueba. Los que tienen CUIT se guardaron con los datos de su comprobante.',
      ]
    : [];
  const notFound = outcome.results.flatMap((result) =>
    result.kind === 'created' && result.padron === 'not-found'
      ? [
          `${formatClientDocument(result.client) ?? clientDisplayName(result.client)} no figura en el padrón de ARCA: se guardó con los datos de su comprobante.`,
        ]
      : [],
  );
  const notAuthorized = padronFailure instanceof AppError && padronFailure.code === 'PADRON_SERVICE_NOT_AUTHORIZED';
  const failure =
    padronFailure === undefined
      ? []
      : [
          `No se pudo consultar el padrón de ARCA: ${padronFailureParts(padronFailure).reason}. No se volvió a consultar: desde ahí, los que tienen CUIT se guardaron con los datos de su comprobante.${notAuthorized ? '' : ` ${UPDATE_FROM_PADRON}`}`,
        ];

  return [...testing, ...failure, ...notFound];
}
