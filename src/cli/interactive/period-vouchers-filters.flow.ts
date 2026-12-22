import { parseCuit } from '../../lib/identity/cuit';
import { parseDni } from '../../lib/identity/dni';
import { parseClientRef } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import { voucherKindKeywords } from '../../modules/interactive/choices';
import { validatePointOfSale } from '../../modules/interactive/validators';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { type ClientFilter, resolveClientFilter } from '../../modules/period-vouchers/period-vouchers.client';
import { namedVoucherKind } from '../../modules/vouchers/voucher-types';

import { SAVED_CLIENTS_HELP, savedClientRows } from './client-rows';
import { HISTORY_VOUCHER_KINDS } from './history.flow';
import type { Filters, PeriodContext } from './period-vouchers.flow';
import type { Period } from './period-vouchers-period.flow';
import { chooseOrTypeStep, chooseStep } from './prompts';
import { isUnreadableClients, writeUnreadableClients } from './saved-clients';

/*
 * "Filtrar" de "Comprobantes de un período": tipo, punto de venta y cliente.
 */

async function askKind(current: number | undefined): Promise<Back | { readonly tipo?: number }> {
  const answer = await chooseStep<number | 'todos'>(
    '¿Qué comprobantes?',
    [
      { name: 'Todos', value: 'todos' },
      ...HISTORY_VOUCHER_KINDS.map(({ kind }) => ({
        keywords: voucherKindKeywords(kind),
        name: kind.displayName,
        value: kind.arcaType,
      })),
    ],
    current ?? 'todos',
    undefined,
    { filter: true },
  );

  return answer === BACK ? BACK : { tipo: answer === 'todos' ? undefined : answer };
}

/** Los puntos de venta con algo guardado en el período, o el que se escriba. */
async function askSalesPoint(
  context: PeriodContext,
  period: Period,
  current: number | undefined,
): Promise<Back | { readonly puntoVenta?: number }> {
  const { records } = await context.load(period, {});
  const found = [...new Set(records.map(({ puntoVenta }) => puntoVenta))].toSorted((left, right) => left - right);
  const answer = await chooseOrTypeStep<number>(
    '¿De qué punto de venta?',
    found.map((puntoVenta) => ({ label: String(puntoVenta), value: puntoVenta })),
    {
      emptyLabel: 'Todos',
      optional: true,
      parse: Number,
      previous: current,
      validate: validatePointOfSale,
    },
  );

  return answer === BACK ? BACK : { puntoVenta: answer };
}

const READING_CLIENTS = 'Leyendo los clientes guardados...';

async function listClients({ clients, reading }: PeriodContext): Promise<readonly StoredClient[]> {
  try {
    return await reading(READING_CLIENTS, () => clients.list());
  } catch (error) {
    if (!isUnreadableClients(error)) {
      throw error;
    }

    writeUnreadableClients(error);

    return [];
  }
}

/** Un cliente guardado, o el CUIT, CUIL o DNI de cualquiera, como `--cliente`. */
async function askClient(
  context: PeriodContext,
  current: ClientFilter | undefined,
): Promise<Back | { readonly cliente?: ClientFilter }> {
  const saved = await listClients(context);
  const isKnown = (ref: string) => {
    const { kind, value } = parseClientRef(ref);

    return (
      saved.some((client) => client.alias === value) ||
      (kind === 'document' && (parseCuit(value).ok || parseDni(value).ok))
    );
  };
  const answer = await chooseOrTypeStep<StoredClient | string>('¿De qué cliente?', savedClientRows(saved), {
    emptyLabel: 'Todos',
    help: saved.length > 0 ? SAVED_CLIENTS_HELP : undefined,
    // Sin clientes guardados es una pregunta de texto.
    hint: '(CUIT, CUIL o DNI; Enter para ver todos)',
    optional: true,
    parse: (text) => text,
    previous: saved.find((client) => client.id === current?.id) ?? current?.numeroDocumento,
    validate: (text) => (isKnown(text) ? true : 'No es un cliente guardado ni un CUIT, CUIL o DNI válido.'),
  });

  if (answer === BACK) {
    return BACK;
  }

  if (answer === undefined) {
    return { cliente: undefined };
  }

  if (typeof answer !== 'string') {
    const { alias, id, nombre, numeroDocumento } = answer;

    return { cliente: { alias, id, nombre, numeroDocumento } };
  }

  return { cliente: await context.reading(READING_CLIENTS, () => resolveClientFilter(answer, context.clients.find)) };
}

type FilterField = 'cliente' | 'puntoVenta' | 'tipo';

/** "¿Qué filtramos?": cada filtro dice cómo está y "Todos" lo saca. Volver desde su pregunta vuelve acá. */
export async function askFilter(context: PeriodContext, period: Period, filters: Filters): Promise<Back | Filters> {
  let field: FilterField | undefined;

  for (;;) {
    const { cliente, puntoVenta, tipo } = filters;
    const answer = await chooseStep<FilterField>(
      '¿Qué filtramos?',
      [
        { name: `Tipo: ${tipo === undefined ? 'todos' : namedVoucherKind(tipo).displayName}`, value: 'tipo' },
        { name: `Punto de venta: ${puntoVenta ?? 'todos'}`, value: 'puntoVenta' },
        {
          name: `Cliente: ${cliente ? (cliente.alias ?? cliente.nombre ?? cliente.numeroDocumento) : 'todos'}`,
          value: 'cliente',
        },
      ],
      field,
    );

    if (answer === BACK) {
      return BACK;
    }

    field = answer;

    const chosen =
      field === 'tipo'
        ? await askKind(tipo)
        : field === 'puntoVenta'
          ? await askSalesPoint(context, period, puntoVenta)
          : await askClient(context, cliente);

    if (chosen !== BACK) {
      return { ...filters, ...chosen };
    }
  }
}
