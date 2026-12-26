import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { getVoucherKindByShortcut } from '../catalog/voucher-kind-map';

import type { BillingCommandInput } from './billing.schemas';

/**
 * Si el comprobante necesita el nombre de un receptor con pasaporte: en la B, que va al Libro IVA (campo 8), y no se
 * puede tomar después de un cliente guardado (`SaveClientSkipReason`). La C no va en ese libro.
 */
export function needsPassportName(
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
  documentType: BillingCommandInput['documentType'] | undefined,
): boolean {
  return voucherKind?.letter === 'b' && documentType === 'pasaporte';
}

/** Lo mismo, de un comprobante ya leído: ahí el nombre no es un dato solo del PDF. */
export function isPassportNameNeeded({
  documentType,
  shortcut,
}: Pick<BillingCommandInput, 'documentType' | 'shortcut'>): boolean {
  return needsPassportName(getVoucherKindByShortcut(shortcut) ?? undefined, documentType);
}

/** Propia: ARCA acepta la B sin el nombre, así que avisa y no frena. Sin `namesOptions` (el asistente), sin flags. */
export function passportWithoutNameWarnings(
  input: Pick<BillingCommandInput, 'documentType' | 'fromFile' | 'receiverName' | 'shortcut'>,
  { namesOptions }: { readonly namesOptions: boolean },
): string[] {
  if (!isPassportNameNeeded(input)) {
    return [];
  }

  if (input.receiverName?.trim()) {
    return [];
  }

  const option = input.fromFile?.includes('documentType') ? '`"receptorNombre"` en el JSON' : '`--receptor-nombre`';

  return [
    `Sin el nombre del receptor, después no vas a poder armar el Libro IVA de ese mes.${namesOptions ? ` Sumalo con ${option}.` : ' Agregalo antes de emitir.'}`,
  ];
}
