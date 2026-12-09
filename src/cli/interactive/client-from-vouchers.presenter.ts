import { formatArcaDateAsArgentineDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { InputIssuesError } from '../../lib/errors/app-error';
import type { ClientCandidate, ClientFromVoucherResult } from '../../modules/clients/client-from-vouchers';
import { clientDisplayName, formatClientDocument } from '../../modules/clients/client-rules';
import type { ClientData } from '../../modules/clients/client-store';
import { clientVoucherName } from '../../modules/clients/clients.presenter';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../../modules/config/config.schemas';
import { attentionNoticesPanel, sheetPanel, uiSymbol } from '../../ui';

/*
 * Lo que se ve en "Agregar desde tus comprobantes" (Clientes en el asistente): cada receptor en la lista para elegir,
 * lo que dice si no hay a quién agregar, y qué se guardó y qué no. En texto y con paneles de `ui`, sin preguntar nada:
 * las preguntas son del asistente (`client-from-vouchers.flow.ts`).
 */

const separator = () => ` ${uiSymbol('separator')} `;

const vouchersCount = (count: number) => (count === 1 ? '1 comprobante' : `${count} comprobantes`);

/** Con qué se nombra al receptor: la razón social o el nombre que quedó en su último comprobante, o su documento. */
export function clientCandidateName(candidate: ClientCandidate): string {
  return clientDisplayName(candidate.data);
}

/** `CUIT 30-71222222-7`, o `Exterior · país 212` para uno sin documento (la E). */
function identityOf(data: Pick<ClientData, 'numeroDocumento' | 'pais' | 'tipoDocumento'>): string | undefined {
  const document = formatClientDocument(data);

  if (document !== undefined) {
    return document;
  }

  return data.pais === undefined ? undefined : `Exterior${separator()}país ${data.pais}`;
}

/**
 * Una fila de la lista: el nombre y cuántos comprobantes tiene (`ACME S.A. · 5 comprobantes`) y, debajo, su documento
 * (si no es ya el nombre) y su último comprobante, de donde salen los datos (`CUIT 30-71222222-7 · Último: Factura A
 * del 01/12/2026`). `short` es lo que queda escrito al elegirlo: solo el nombre.
 */
export function clientCandidateChoice(candidate: ClientCandidate): {
  readonly description: string;
  readonly name: string;
  readonly short: string;
} {
  const name = clientCandidateName(candidate);
  const identity = identityOf(candidate.data);
  const { fecha, tipo } = candidate.ultimo;
  const latest = `Último: ${clientVoucherName(tipo)} del ${formatArcaDateAsArgentineDate(isoDateToArcaDate(fecha))}`;

  return {
    description: [identity === name ? undefined : identity, latest]
      .filter((part) => part !== undefined)
      .join(separator()),
    name: `${name}${separator()}${vouchersCount(candidate.cantidad)}`,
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
    : `No hay a quién agregar desde ${where}: no hay ninguno guardado en esta computadora, o son a consumidor final sin identificar.`;
}

/** Los datos de un cliente como los nombra el asistente, en lugar del flag de `clientes agregar` que nombra el error. */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  alias: 'el alias',
  cuil: 'el CUIL',
  cuit: 'el CUIT',
  'cuit-pais': 'el CUIT del país',
  dni: 'el DNI',
  domicilio: 'el domicilio',
  'id-impositivo': 'el ID impositivo',
  nombre: 'la razón social',
  'pais-destino': 'el país',
};

/**
 * Por qué no se guardó uno: el mensaje del error (o cada problema, si es de la entrada) sin la sugerencia, que habla de
 * comandos. Un flag de `clientes agregar` en el mensaje se dice como el dato (`` `--cuit` `` es "el CUIT"): en el
 * asistente no se nombran flags.
 */
function failureReason(error: unknown): string {
  const message =
    error instanceof InputIssuesError && error.issues.length > 0
      ? error.issues.map((issue) => `${issue.label}: ${issue.mensaje}`).join('; ')
      : error instanceof Error
        ? error.message.trim()
        : String(error);
  const named = message.replace(/`--([a-z-]+)`/g, (_flag, name: string) => FIELD_NAMES[name] ?? 'un dato');

  // Después del nombre y dos puntos, en minúscula; una sigla (`CUIT …`) queda como está.
  const lower = /^\p{Lu}\p{Ll}/u.test(named) ? `${named.charAt(0).toLowerCase()}${named.slice(1)}` : named;

  return lower.replace(/\.$/, '');
}

/**
 * Los que quedaron guardados, en un panel con el pie "Guardado": el nombre y el documento de cada uno. Sin ninguno,
 * `undefined`.
 */
export function formatClientsSavedFromVouchers(results: readonly ClientFromVoucherResult[]): string | undefined {
  const created = results.flatMap((result) => (result.kind === 'created' ? [result.client] : []));

  if (created.length === 0) {
    return undefined;
  }

  const lines = created.map((client) => {
    const name = clientDisplayName(client);
    const identity = identityOf(client);

    return `${uiSymbol('bullet')} ${identity === undefined || identity === name ? name : `${name}${separator()}${identity}`}`;
  });

  return sheetPanel(created.length === 1 ? 'Cliente agregado' : `${created.length} clientes agregados`, lines, {
    footer: created.length === 1 ? 'GUARDADO' : 'GUARDADOS',
    footerTone: 'success',
  });
}

/**
 * Los que no se pudieron guardar (ya guardado por otro ARCLI en el medio, un dato inválido, la base), en un panel de
 * atención, cada uno con su motivo. Sin ninguno, `undefined`.
 */
export function formatClientsFailedFromVouchers(results: readonly ClientFromVoucherResult[]): string | undefined {
  const failed = results.flatMap((result) => (result.kind === 'failed' ? [result] : []));

  if (failed.length === 0) {
    return undefined;
  }

  return attentionNoticesPanel(failed.length === 1 ? 'No se guardó' : 'No se guardaron', [
    {
      items: failed.map(({ candidate, error }) => `${clientCandidateName(candidate)}: ${failureReason(error)}.`),
      text: failed.length === 1 ? 'Este quedó sin guardar:' : 'Estos quedaron sin guardar:',
    },
  ]);
}

/** Los avisos del padrón de los guardados, cada uno una sola vez: en testing, "no se consulta el padrón" es de todos. */
export function clientsFromVouchersPadronWarnings(results: readonly ClientFromVoucherResult[]): readonly string[] {
  return [...new Set(results.flatMap((result) => (result.kind === 'created' ? result.warnings : [])))];
}
