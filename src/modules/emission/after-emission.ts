import type { ClientData } from '../clients/client-store';
import {
  type ClientSavePorts,
  createClientSaver,
  type EmittedClientSave,
  isVoucherLinkable,
  savedClientLinkOf,
} from '../clients/client-to-save';
import type { SavedClientLink } from '../clients/saved-client';
import { markSavedClientUse } from '../clients/saved-client-use';
import type { ItemStore } from '../items/item-store';
import { markSavedItemsUse } from '../items/saved-items-use';
import type { PendingSaveReport } from '../pending/pending-recorder';
import {
  createLocalRecorder,
  type LocalRecorder,
  type LocalRecorderOptions,
  type LocalSaveReport,
} from '../vouchers/voucher-record-saving';
import type { VoucherRecord, VoucherRecordStore } from '../vouchers/voucher-record-store';

/*
 * Lo que sigue al CAE, igual en todas las familias. Nunca tira: lo que falla vuelve como dato, porque lo emitido ya no
 * cambia. Va en `onAnswered` de `emitBatch`, afuera de la carrera con `abandoned`: esperar a la base nunca deja sin
 * confirmar algo que ya tiene CAE.
 */

/** Los guardados de una corrida (un comprobante o un lote): recuerdan si la base dejó de poder usarse. */
interface EmissionSavers {
  readonly clients: Parameters<typeof markSavedClientUse>[0];
  readonly items?: Pick<ItemStore, 'touch'>;
  readonly recorder: LocalRecorder;
  readonly saveClient: ReturnType<typeof createClientSaver>;
}

/** Uno por corrida. Con Ctrl+C (`abandoned`) se dejan de esperar el comprobante y el receptor; el último uso, no. */
export function createEmissionSavers({
  abandoned,
  clients,
  onSaving,
  records,
  savedItems,
}: LocalRecorderOptions & {
  readonly clients?: ClientSavePorts['clients'] & EmissionSavers['clients'];
  readonly records?: VoucherRecordStore;
  readonly savedItems?: EmissionSavers['items'];
}): EmissionSavers {
  return {
    clients,
    items: savedItems,
    recorder: createLocalRecorder(records, { abandoned, onSaving }),
    saveClient: createClientSaver({ clients, vouchers: records }, { abandoned, onSaving }),
  };
}

/** Lo que pasó después del CAE con un comprobante. */
export interface AfterEmission {
  /** Solo si se pidió guardar el receptor y hay CAE. */
  readonly clientSave?: EmittedClientSave;
  readonly localRecord?: LocalSaveReport;
  /** Por qué no se pudo anotar el último uso de los ítems guardados. */
  readonly itemsUseFailure?: unknown;
  /** Por qué no se pudo anotar el último uso del cliente guardado. */
  readonly useFailure?: unknown;
}

/**
 * Guarda el comprobante, después el receptor como cliente y al final anota el último uso del cliente y de los ítems guardados. El
 * receptor, solo si el comprobante quedó guardado: se vincula por su CAE. El último uso, aunque no haya quedado. Sin
 * CAE no se guarda nada: `buildRecord` devuelve `undefined`.
 */
export async function saveAfterEmission(
  { clients, items: itemStore, recorder, saveClient }: EmissionSavers,
  {
    buildClient,
    buildRecord,
    cae,
    items,
    savedClient,
  }: {
    /** El receptor, si se pidió guardarlo (`--guardar-cliente`). */
    readonly buildClient?: () => ClientData;
    readonly buildRecord: () => VoucherRecord | undefined;
    readonly cae: string | null;
    readonly items?: Parameters<typeof markSavedItemsUse>[1];
    readonly savedClient?: SavedClientLink;
  },
): Promise<AfterEmission> {
  const localRecord = await recorder.save(buildRecord);
  let clientSave: EmittedClientSave | undefined;

  if (buildClient && cae) {
    clientSave = isVoucherLinkable(localRecord)
      ? await saveClient(buildClient, cae)
      : { result: { kind: 'voucher-not-saved' } };
  }

  return {
    clientSave,
    localRecord,
    useFailure: await markSavedClientUse(clients, savedClient, cae),
    itemsUseFailure: await markSavedItemsUse(itemStore, items, cae),
  };
}

/** Los resultados con lo que pasó con cada uno después del CAE y en la cola de pendientes, en el mismo orden. */
export function withAfterEmission<
  R extends {
    readonly localRecord?: LocalSaveReport;
    readonly pendingRecord?: PendingSaveReport;
    readonly savedClient?: SavedClientLink;
    readonly savedClientSave?: EmittedClientSave;
    readonly savedClientUseFailed?: unknown;
    readonly savedItemsUseFailed?: unknown;
  },
>(results: readonly R[], saved: ReadonlyMap<R, AfterEmission>, pendingReports: ReadonlyMap<R, PendingSaveReport>): R[] {
  return results.map((result) => {
    const after = saved.get(result);
    const pendingRecord = pendingReports.get(result);

    // Una vista previa del lote queda tal cual.
    if (!after && !pendingRecord) {
      return result;
    }

    const { clientSave, itemsUseFailure, localRecord, useFailure } = after ?? {};
    const link = savedClientLinkOf(clientSave);

    return {
      ...result,
      ...(localRecord && { localRecord }),
      ...(pendingRecord && { pendingRecord }),
      ...(link && { savedClient: link }),
      ...(clientSave && { savedClientSave: clientSave }),
      ...(useFailure !== undefined && { savedClientUseFailed: useFailure }),
      ...(itemsUseFailure !== undefined && { savedItemsUseFailed: itemsUseFailure }),
    };
  });
}
