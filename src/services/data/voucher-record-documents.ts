import { createHash } from 'node:crypto';

import { withoutCredentials } from '../../modules/vouchers/voucher-record.values';
import type { RecordDocument, VoucherRecord } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection, SqliteParameters } from './sqlite-driver';

/**
 * Los crudos de un comprobante en `documentos` (LIBRO-1): JSON, sin el `Auth` (token y sign), y el mismo crudo de la
 * misma clase una sola vez (`documentos_sin_repetir`). Nunca se pisan ni se borran.
 */

/** La huella de un crudo: el mismo contenido de la misma clase es una fila (`documentos_sin_repetir`). */
function fingerprint(document: RecordDocument, content: string): string {
  return createHash('sha256')
    .update(`${document.operacion ?? ''}\n${content}`)
    .digest('hex');
}

/** Suma los documentos que no estaban, sin el `Auth`; devuelve cuántos sumó. */
export function insertDocuments(
  connection: SqliteConnection,
  record: VoucherRecord,
  context: { readonly now: string; readonly version: string },
): number {
  let added = 0;

  for (const document of record.documentos ?? []) {
    const contenido = JSON.stringify(withoutCredentials(document.contenido));
    const key: SqliteParameters = { cae: record.cae, clase: document.clase, huella: fingerprint(document, contenido) };

    if (connection.get('SELECT id FROM documentos WHERE cae = :cae AND clase = :clase AND huella = :huella', key)) {
      continue;
    }

    connection.run(
      `INSERT INTO documentos (cae, clase, operacion, contenido, huella, guardado_el, version_arcli)
      VALUES (:cae, :clase, :operacion, :contenido, :huella, :guardado_el, :version_arcli)`,
      {
        ...key,
        contenido,
        guardado_el: context.now,
        operacion: document.operacion ?? null,
        version_arcli: context.version,
      },
    );
    added += 1;
  }

  return added;
}
