import { clientCountryName } from '../../modules/clients/client-country';
import { clientDisplayName, formatClientDocument } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import { padEndVisible, uiSymbol, visibleWidth } from '../../ui';

import type { FilterListRow } from './filter-list';

/*
 * Las filas de los clientes guardados en las listas del asistente (CLIENTES-1 PR 4): "Buscar un cliente…" del menú
 * Clientes, "Cliente guardado…" al facturar y el nombre del cliente de la E. Cada fila, `acme  ACME S.A. · CUIT
 * 30-71222222-7`, y se busca como `arcli clientes <texto>`: razón social, fantasía, alias, documento (también sin
 * guiones) y email, sin tildes.
 */

/** Lo que sigue al nombre: el documento o, uno del exterior, su país. */
function identityOf(client: StoredClient): string | undefined {
  const document = formatClientDocument(client);

  if (document !== undefined || client.pais === undefined) {
    return document;
  }

  const country = clientCountryName(client);

  return country === undefined ? `Exterior (${client.pais})` : `Exterior ${uiSymbol('separator')} ${country}`;
}

/** Las filas, en el orden recibido (los más usados arriba), con el alias alineado en su columna. */
export function savedClientRows(clients: readonly StoredClient[]): Array<FilterListRow<StoredClient>> {
  const aliasWidth = Math.max(0, ...clients.map((client) => visibleWidth(client.alias ?? '')));

  return clients.map((client) => {
    const name = clientDisplayName(client);
    const identity = identityOf(client);
    const alias = aliasWidth === 0 ? '' : `${padEndVisible(client.alias ?? '', aliasWidth)}  `;

    return {
      // El alias va también acá, no solo en la fila: así escribirlo entero cuenta como esa fila (`isExactRow`) y Enter
      // elige al guardado en vez de "Usar lo escrito".
      keywords: [client.alias, client.nombreFantasia, client.numeroDocumento, ...(client.emails ?? [])]
        .filter((word) => word !== undefined)
        .join(' '),
      label: `${alias}${name}${identity === undefined ? '' : ` ${uiSymbol('separator')} ${identity}`}`,
      short: name,
      value: client,
    };
  });
}

/** Debajo de la lista de clientes. */
export const SAVED_CLIENTS_HELP = 'Escribí parte del nombre, el alias, el documento o el email.';
