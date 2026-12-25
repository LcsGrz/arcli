import { isQueryCancelled } from '../../lib/errors/query-cancelled';
import { type IssuedVoucher, reasonOf, type VoucherHistoryGateway } from '../vouchers/voucher-history';
import { type LocalLookupReport, saveArcaVoucher } from '../vouchers/voucher-lookup';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import {
  type AssociatedField,
  type AssociatedReference,
  compareAssociated,
  type ReadAssociated,
} from './billing.associated-lookup';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas; decisión 11): el asistente saca el asociado de una nota A,
 * B, C o FCE de lo guardado en esta computadora y lo verifica en ARCA antes de la vista previa. Si difiere en algo que
 * la nota usa, vale ARCA: se usa lo de ARCA y se guarda. Si ARCA no responde, sigue con lo guardado; la emisión igual
 * va a ARCA, que valida el asociado. La nota E no pasa por acá: sigue yendo directo a ARCA.
 */

/** Qué pasó al verificar en ARCA un asociado guardado, con cuál era. */
export type AssociatedVerification = AssociatedReference &
  (
    | { readonly kind: 'matched' }
    /** ARCA no lo tiene: la vista previa lo consulta como siempre y frena o avisa con sus reglas. */
    | { readonly kind: 'missing' }
    /** Difería en `fields`: se usa lo de ARCA y se guarda. */
    | { readonly fields: readonly AssociatedField[]; readonly kind: 'replaced' }
    /** ARCA no respondió o no se pudo leer: se usa lo guardado. `reason` es el motivo solo, para otra frase. */
    | { readonly kind: 'unverified'; readonly reason: string }
  );

export interface VerifiedAssociated {
  /** Lo que pasó al guardar lo traído de ARCA (solo en `replaced` con una base). */
  readonly local?: LocalLookupReport;
  /**
   * El asociado para la vista previa, ya sin `stored`: así no lo consulta de nuevo. Con `replaced`, lo de ARCA (la nota
   * se vuelve a armar con él). `undefined` con `missing`: la vista previa lo consulta y aplica sus reglas.
   */
  readonly read: ReadAssociated | undefined;
  /** Sin definir si no salió de lo guardado: no hay nada que verificar. */
  readonly verification?: AssociatedVerification;
}

/**
 * Verifica en ARCA, con una consulta, el asociado que el asistente sacó de lo guardado (`read.stored`). Lo que no salió
 * de la base vuelve igual, sin consultar. Si ARCA lo tiene distinto en algo que la nota usa (`compareAssociated`), vale
 * ARCA: devuelve lo de ARCA y lo guarda en `records`. Si ARCA no responde o no se puede leer, sigue con lo guardado.
 * Solo falla con la cancelación (Ctrl+C): lo demás vuelve como dato y los textos los arma quien llama (`describeAssociatedVerification`).
 */
export async function verifyStoredAssociated(options: {
  readonly gateway: Pick<VoucherHistoryGateway, 'getVoucher'>;
  readonly read: ReadAssociated;
  readonly records?: VoucherRecordStore;
}): Promise<VerifiedAssociated> {
  const { gateway, read, records } = options;

  if (!('voucher' in read) || !read.stored) {
    return { read };
  }

  const reference = { arcaType: read.arcaType, number: read.number, pointOfSale: read.pointOfSale };
  const trusted: ReadAssociated = { ...reference, voucher: read.voucher };
  let arca: IssuedVoucher | undefined;

  try {
    arca = await gateway.getVoucher(read.number, read.pointOfSale, read.arcaType);
  } catch (error) {
    // Ctrl+C no es que ARCA no respondió: se deja de esperar y la cancelación sigue de largo.
    if (isQueryCancelled(error)) {
      throw error;
    }

    return { read: trusted, verification: { ...reference, kind: 'unverified', reason: reasonOf(error) } };
  }

  if (!arca) {
    return { read: undefined, verification: { ...reference, kind: 'missing' } };
  }

  const fields = compareAssociated(read.voucher, arca);

  if (fields.length === 0) {
    return { read: trusted, verification: { ...reference, kind: 'matched' } };
  }

  const local = records ? await saveArcaVoucher(records, arca, reference) : undefined;

  return {
    ...(local ? { local } : {}),
    read: { ...reference, voucher: arca },
    verification: { ...reference, fields, kind: 'replaced' },
  };
}
