import type { Command } from 'commander';

import type { Clock } from '../../lib/time/clock';
import type { BillingDefaults } from '../../modules/billing/billing.defaults';
import type { BillingFlags } from '../../modules/billing/billing.input';
import { type BillingInputPlan, resolveBillingInputPlan } from '../../modules/billing/billing.input-plan';
import { assertBillingSaveClientNotWithSavedClient } from '../../modules/billing/billing.save-client';
import { lookupBillingSavedClients, withSavedClientsByDocument } from '../../modules/billing/billing.saved-client';
import type { VoucherShortcut } from '../../modules/catalog/voucher-kind.types';
import type { StoredClient } from '../../modules/clients/client-store';
import { isSaveClientRequested } from '../../modules/clients/client-to-save';
import type { StoredItem } from '../../modules/items/item-store';
import { lookupSavedItems } from '../../modules/items/saved-items';
import { systemClock } from '../../services/time/system-clock';
import { attentionNoticesPanel, writeTerminalNotice } from '../../ui';
import { type BillingFile, readBillingFile } from '../billing-file';

import { readBillingFlags } from './billing.command.flags';

/** Lo escrito sin validar: los flags y lo de `--cargar` (cada ítem lo valida `parseBillingJsonInput`, en un lote por separado). */
interface BillingRead extends Partial<BillingFile> {
  readonly flags: BillingFlags;
}

/** Los comprobantes de un comando y el aviso de su planilla, si lo hay. */
export type BillingCommandPlan = BillingInputPlan & Pick<BillingFile, 'notice'>;

function readBillingCommand(command: Command, shortcut: VoucherShortcut, clock: Clock): BillingRead {
  const { cargar } = command.optsWithGlobals<Record<string, unknown>>();
  const flags = readBillingFlags(command);

  if (typeof cargar !== 'string' || !cargar) {
    return { flags };
  }

  const file = readBillingFile(cargar, shortcut, clock.now());
  const { notice } = file;

  if (notice !== undefined) {
    writeTerminalNotice(() => attentionNoticesPanel('Planilla', [{ text: notice }]));
  }

  return { flags, ...file };
}

function planOf(
  read: BillingRead,
  shortcut: VoucherShortcut,
  defaults: BillingDefaults,
  clock: Clock,
  saved: Pick<
    Parameters<typeof resolveBillingInputPlan>[0],
    'clientsForSaving' | 'collectErrors' | 'savedClients' | 'savedItems'
  > = {},
): BillingCommandPlan {
  const plan = resolveBillingInputPlan({
    ...saved,
    defaults,
    flags: read.flags,
    // Se lee una sola vez: "hoy" es el mismo día para todo el lote, aunque cruce la medianoche.
    now: read.now ?? clock.now(),
    rows: read.rows,
    shortcut,
    source: read.source,
  });

  return read.notice === undefined ? plan : { ...plan, notice: read.notice };
}

/**
 * Lee los flags y el archivo de `--cargar`; la mezcla con la config y las reglas son de `resolveBillingInputPlan`. Sin
 * la base de clientes: con `--cliente` o la clave `cliente`, `loadBillingCommandPlan`.
 *
 * @internal Exportado para los tests: el comando usa `loadBillingCommandPlan`.
 */
export function parseBillingCommandPlan(
  command: Command,
  shortcut: VoucherShortcut,
  defaults: BillingDefaults = {},
  clock: Clock = systemClock,
): BillingInputPlan {
  return planOf(readBillingCommand(command, shortcut, clock), shortcut, defaults, clock);
}

/** Cómo buscar los clientes y los ítems guardados de un comando (`savedClientsAccess`) y si el padrón puede completarlos. */
export interface BillingSavedClientsLookup {
  readonly find: (ref: string) => Promise<StoredClient>;
  /** Los ítems guardados: se leen solo si se nombra alguno. */
  readonly items?: () => Promise<readonly StoredItem[]>;
  /**
   * Los guardados, con `--guardar-cliente` o la clave `guardarCliente` (CLIENTES-1 PR 5): el alias de otro y la base
   * que no se puede leer cortan antes de ARCA. Sin esto, el alias se mira al guardar.
   */
  readonly list?: () => Promise<readonly StoredClient[]>;
  /** `canCompleteSavedClientFromPadron`. */
  readonly padron: boolean;
}

/**
 * Como `parseBillingCommandPlan`, con los clientes guardados de `--cliente` o de la clave `cliente` de cada comprobante
 * ya buscados (CLIENTES-1 PR 3). Sin ninguno, no llama a `find`. Con `collectErrors` (`--revisar`), el error de un
 * comprobante suelto queda en el plan, como el de un item de un lote.
 */
export async function loadBillingCommandPlan(
  command: Command,
  shortcut: VoucherShortcut,
  defaults: BillingDefaults,
  lookup: BillingSavedClientsLookup,
  clock: Clock = systemClock,
  options: { readonly collectErrors?: boolean } = {},
): Promise<BillingCommandPlan> {
  return loadBillingSourcePlan(
    readBillingCommand(command, shortcut, clock),
    shortcut,
    defaults,
    lookup,
    clock,
    options,
  );
}

/**
 * Lo de `loadBillingCommandPlan` con los flags y el JSON ya leídos: también "Cargar un archivo" del asistente, sin
 * flags y con el JSON del archivo, o con un comprobante del lote ya editado. Valida exactamente lo mismo que `--cargar`.
 */
export async function loadBillingSourcePlan(
  written: BillingRead,
  shortcut: VoucherShortcut,
  defaults: BillingDefaults,
  lookup: BillingSavedClientsLookup,
  clock: Clock = systemClock,
  options: { readonly collectErrors?: boolean } = {},
): Promise<BillingCommandPlan> {
  const read = written.rows
    ? { ...written, source: await withSavedClientsByDocument(written.source, written.flags, lookup.find) }
    : written;

  // Un cliente guardado y guardar el receptor son un error de entrada aunque el cliente no exista: antes de buscarlo (H3).
  assertBillingSaveClientNotWithSavedClient(read.flags, read.source);

  const savedClients = await lookupBillingSavedClients({
    find: lookup.find,
    flags: read.flags,
    padron: lookup.padron,
    source: read.source,
  });
  const savedItems = await lookupSavedItems({ flags: read.flags, list: lookup.items, source: read.source });
  const clientsForSaving =
    lookup.list && isSaveClientRequested(read.flags.guardarCliente, read.source) ? await lookup.list() : undefined;

  return planOf(read, shortcut, defaults, clock, { clientsForSaving, savedClients, savedItems, ...options });
}
