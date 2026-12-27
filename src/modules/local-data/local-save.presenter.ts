import { basename } from 'node:path';

import { joinWithAnd } from '../../lib/text/join-with-and';
import { upperFirst } from '../../lib/text/title-case';
import type { AssociatedVerification } from '../billing/billing.associated-verify';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { getVoucherKindByArcaType } from '../catalog/voucher-kind-map';
import { formatVouchersWithArticle, formatVoucherWithArticle } from '../catalog/voucher-names';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import type { ExportExecutionResult } from '../export/export.types';
import type { PendingSaveReport } from '../pending/pending-recorder';
import type { LocalLookupReport } from '../vouchers/voucher-lookup';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import type { RecordCorrectionReport } from '../vouchers/voucher-record-correction';
import { isLasting, type LocalSaveFailureReason, type LocalSaveReport } from '../vouchers/voucher-record-saving';
import type { LocalDataRecovery, SaveSideEffects } from '../vouchers/voucher-record-store';

import { backupsCommandFor, restoreCommandFor } from './local-data-commands';
import type { LocalDatabaseRef } from './local-data-status';
import { LOCKED_NOTICE } from './locked-advice';

/*
 * LIBRO-1 (diseño 2.3): qué se le dice a quien emite sobre el guardado en esta computadora. Son textos sueltos: el
 * panel lo arma la app. Un guardado que falla no es un error (la emisión salió): es un aviso, sin código.
 */

/** Antes de eliminar un cliente o un ítem, en el comando y en el asistente: lo emitido y las copias no cambian. */
export const SAVED_REMOVAL_NOTE = 'Lo emitido no cambia. Las copias de esta computadora lo guardan hasta 7 días.';

/** Un comprobante emitido y lo que pasó al guardarlo. */
export interface LocalSaveSubject {
  readonly cae: string;
  /** El tipo para los comandos, si no es el atajo. */
  readonly commandType?: string;
  readonly environment: ArcliEnvironment;
  readonly number: number;
  /** Lo que no se pudo hacer en la cola de pendientes. */
  readonly pending?: PendingSaveReport;
  readonly pointOfSale: number;
  readonly report: LocalSaveReport;
  /** El atajo (`fc`, `fe`, `nce`). */
  readonly shortcut: string;
}

/** Lo de un A, B o C (también FCE, recibos y notas) que se intentó guardar. Sin CAE o sin base, `undefined`. */
export function localSaveOfBilling(result: BillingExecutionResult): LocalSaveSubject | undefined {
  const number = result.response.arcaNumber ?? result.voucherNumber;

  return result.localRecord && result.response.cae && number !== undefined
    ? {
        cae: result.response.cae,
        ...(result.commandType && { commandType: result.commandType }),
        environment: result.environment,
        number,
        pending: result.pendingRecord,
        pointOfSale: result.payload.PtoVta,
        report: result.localRecord,
        shortcut: result.voucherKind.shortcut,
      }
    : undefined;
}

/** Lo de la E y sus notas que se intentó guardar. Sin CAE o sin base, `undefined`. */
export function localSaveOfExport(result: ExportExecutionResult): LocalSaveSubject | undefined {
  return result.localRecord && result.response.cae
    ? {
        cae: result.response.cae,
        environment: result.environment,
        number: result.response.arcaNumber ?? result.payload.Cbte_nro,
        pending: result.pendingRecord,
        pointOfSale: result.payload.Punto_vta,
        report: result.localRecord,
        shortcut: result.voucherKind.shortcut,
      }
    : undefined;
}

/** Por qué no se pudo usar la base, para seguir a "no se pudo guardar en esta computadora: ". */
const FAILURE_TEXTS: Readonly<Record<LocalSaveFailureReason, string>> = {
  damaged: 'la base está dañada y no se pudo reponer',
  'disk-full': 'no hay lugar en el disco',
  interrupted: 'se cortó mientras se guardaba',
  'invalid-cuit': 'el CUIT de la configuración no es válido',
  locked: 'la base la está usando otro ARCLI',
  mismatch: 'la base de la carpeta de datos es de otro CUIT o de otro entorno',
  'newer-version': 'la base la actualizó un ARCLI más nuevo (actualizá ARCLI para usarla)',
  'path-too-long': 'la ruta de la carpeta de datos es demasiado larga para Windows',
  'read-only': 'no se puede escribir en la carpeta de datos',
  unavailable: 'no se pudo abrir la carpeta de datos',
  unexpected: 'falló algo inesperado',
};

/** El `motivo` de `guardadoLocal` en el `--json` de la emisión (decisión P1). */
const JSON_REASONS: Readonly<Record<LocalSaveFailureReason, string>> = {
  damaged: 'danada',
  'disk-full': 'disco-lleno',
  interrupted: 'interrumpido',
  'invalid-cuit': 'no-disponible',
  locked: 'base-tomada',
  mismatch: 'otra-base',
  'newer-version': 'version-nueva',
  'path-too-long': 'ruta-larga',
  'read-only': 'solo-lectura',
  unavailable: 'no-disponible',
  unexpected: 'inesperado',
};

/**
 * El motivo de una base que no se pudo usar en el `--json`, con el vocabulario de `guardadoLocal` (`danada`,
 * `base-tomada`, `otra-base`, …): también es el `problema` de cada base en el de `arcli datos` (DATOS-1).
 */
export function serializeLocalDataReason(reason: LocalSaveFailureReason): string {
  return JSON_REASONS[reason];
}

/** `guardadoLocal` en el `--json` de la emisión. */
export type LocalSaveJson = null | { readonly guardado: boolean; readonly motivo?: string };

/**
 * `guardadoLocal`: `null` si no había nada que guardar (vista previa, rechazo sin CAE) o no se intentó; `guardado`
 * dice si el comprobante quedó en la base y, si no, `motivo` dice por qué.
 */
export function serializeLocalSave(report: LocalSaveReport | undefined): LocalSaveJson {
  if (!report) {
    return null;
  }

  return report.kind === 'failed' || report.kind === 'skipped'
    ? { guardado: false, motivo: serializeLocalDataReason(report.reason) }
    : { guardado: true };
}

const unsaved = (report: LocalSaveReport): LocalSaveFailureReason | undefined =>
  report.kind === 'failed' || report.kind === 'skipped' ? report.reason : undefined;

/** Por qué no se guardó, para seguir a "no se pudo guardar en esta computadora: ". Con un CUIT inválido, cómo corregirlo. */
function failureText(reason: LocalSaveFailureReason, subjects: readonly LocalSaveSubject[]): string {
  return reasonText(
    reason,
    subjects.map(({ report }) => (report.kind === 'failed' ? report.cuit : undefined)).find(Boolean),
  );
}

/** Lo de `failureText` con el CUIT inválido ya sabido. */
export function reasonText(reason: LocalSaveFailureReason, cuit?: string): string {
  return reason === 'invalid-cuit'
    ? `el CUIT de la configuración${cuit ? ` (${cuit})` : ''} no es válido. Corregilo con \`arcli config establecer cuit <CUIT>\``
    : FAILURE_TEXTS[reason];
}

const consultCommand = (subject: LocalSaveSubject, number: number | string): string =>
  `\`arcli consultar ${subject.commandType ?? subject.shortcut} ${number} --pv ${subject.pointOfSale} --${subject.environment}\``;

const voucherLabel = (subject: LocalSaveSubject): string =>
  `${subject.shortcut} ${subject.number} del punto de venta ${subject.pointOfSale}`;

/**
 * La base de comprobantes dañada o que faltaba, repuesta al escribir (también al vincular un cliente, CLIENTES-1). Si
 * faltaba, la apartada que trae es una que ya había (quizá vieja) y no se nombra: lo de ahora no está ahí.
 */
export function recoveryText(recovered: LocalDataRecovery): string {
  const setAside = !recovered.missing && recovered.setAside && `\`${basename(recovered.setAside)}\``;
  const restored = recovered.restoredFrom
    ? `se repuso desde la copia \`${basename(recovered.restoredFrom)}\``
    : 'se empezó una nueva, vacía';

  if (!setAside) {
    return `La base no estaba: ${restored}.`;
  }

  // Lo que no está en la base nueva quedó en la apartada: lo de después de la copia, o todo si no había copia.
  const kept = recovered.restoredFrom ? 'Lo guardado después de esa copia' : 'Lo guardado antes';

  return `La base estaba dañada: quedó apartada como ${setAside} y ${restored}. ${kept} quedó en la apartada.`;
}

/**
 * La base de la cola de pendientes estaba dañada o faltaba (o su tabla, sin `recovered`) y se empezó otra: lo que tenía
 * sin confirmar ya no se ve.
 */
export function describeLostPendings(recovered?: LocalDataRecovery): LocalSaveNotice {
  const problem = recovered && !recovered.missing ? 'estaba dañada' : 'no estaba';
  const setAside =
    recovered?.setAside && !recovered.missing
      ? `: la anterior quedó apartada como \`${basename(recovered.setAside)}\``
      : '';

  return {
    text: `La base de comprobantes pendientes de esta computadora ${problem} y se empezó una nueva, vacía${setAside}. Si tenías alguno sin confirmar, revisalo en ARCA con \`arcli ultimos\` antes de repetirlo. Si tenías programados, también los de todos los meses, ya no van a salir: programalos de nuevo.`,
  };
}

/** `` `a` ``, `` `a` y `b` ``, `` `a`, `b` y `c` ``. */
function listNames(names: readonly string[]): string {
  const quoted = names.map((name) => `\`${name}\``);

  return joinWithAnd(quoted);
}

/**
 * A la base le faltaban tablas (alguien las borró) y al guardar se volvieron a crear vacías (`restoredTables`). En la
 * de comprobantes, lo que informa ARCA se completa al consultar cada comprobante; lo demás, y en las de clientes y
 * recibidos todo, solo volviendo a una copia.
 */
export function restoredTablesText(tables: readonly string[], database: LocalDatabaseRef): string {
  const plural = tables.length > 1;
  const base = database.base === 'clientes' ? 'clientes e ítems' : database.base;
  const what = plural
    ? `Faltaban las tablas ${listNames(tables)} en la base de ${base} y se volvieron a crear vacías.`
    : `Faltaba la tabla ${listNames(tables)} en la base de ${base} y se volvió a crear vacía.`;
  const copies = `mirá cuáles hay con ${backupsCommandFor(database)} y volvé a una con ${restoreCommandFor(database, '<copia>')}`;

  return database.base !== 'comprobantes'
    ? `${what} Lo que ${plural ? 'tenían' : 'tenía'} se recupera volviendo a una copia: ${copies}.`
    : `${what} Lo que informa ARCA se completa la próxima vez que consultes cada comprobante; lo demás se recupera volviendo a una copia: ${copies}.`;
}

/** La copia diaria que no se hizo después de guardar (comprobantes o clientes): lo guardado vale igual. */
export function describeBackupFailure(reason: LocalSaveFailureReason): string {
  return `Se guardó, pero no se pudo hacer la copia diaria: ${FAILURE_TEXTS[reason]}.`;
}

/** Lo que pasó además en la base al escribir (guardar o corregir): la base repuesta, las tablas repuestas y la copia. */
export function describeSideEffects(effects: SaveSideEffects, database: LocalDatabaseRef): string[] {
  return [
    ...(effects.recovered ? [recoveryText(effects.recovered)] : []),
    ...(effects.restoredTables ? [restoredTablesText(effects.restoredTables, database)] : []),
    ...(effects.backupFailed ? [describeBackupFailure(effects.backupFailed.reason)] : []),
  ];
}

/** Lo que pasó además al guardar, que no es una falla: la base repuesta, la copia que no se hizo y, en producción, ARCA. */
function sideNotices(subject: LocalSaveSubject): string[] {
  const { report } = subject;

  if (report.kind === 'failed' || report.kind === 'skipped') {
    return [];
  }

  const notices = describeSideEffects(report, { base: 'comprobantes', environment: subject.environment });

  // En testing ARCA reinicia la homologación y los números vuelven con otro CAE: sería ruido (decisión P7).
  if (subject.environment !== 'produccion') {
    return notices;
  }

  if (report.kind === 'replaced') {
    notices.push(
      `Al guardar ${voucherLabel(subject)}: ese número ya estaba guardado con otro CAE (${report.previousCae}). Vale el que dio ARCA (${subject.cae}); el anterior quedó marcado como reemplazado.`,
    );
  }

  if (report.kind === 'cae-on-other-number') {
    notices.push(
      `El CAE ${subject.cae} de ${voucherLabel(subject)} ya estaba guardado con el número ${report.saved.numero} del punto de venta ${report.saved.puntoVenta}: no se pisó. Revisalo con ${consultCommand(subject, subject.number)}.`,
    );
  }

  return notices;
}

/**
 * Con la base tomada, que puede haber otros ARCLI usándola (`LOCKED_NOTICE`, sin "reintentá": lo que falló es guardar,
 * no emitir), antes de decir cuándo se guarda; si no, nada.
 */
const fixFirst = (reason: LocalSaveFailureReason): string => (reason === 'locked' ? `${LOCKED_NOTICE} ` : '');

/**
 * Cuándo se guarda lo que no se pudo guardar: consultarlo lo trae de ARCA y lo guarda, pero con una falla que no se
 * arregla sola (`isLasting`: base tomada, solo lectura, disco lleno, CUIT inválido…) primero hay que arreglarla.
 */
function whenSaved(reason: LocalSaveFailureReason, plural: boolean, command: string): string {
  if (isLasting(reason)) {
    return `${fixFirst(reason)}Cuando lo arregles, se ${plural ? 'guardan al consultarlos' : 'guarda al consultarlo'} con ${command}.`;
  }

  return plural
    ? `Se guardan la próxima vez que los consultes con ${command}.`
    : `Se guarda la próxima vez que lo consultes con ${command}.`;
}

function failureNotice(subject: LocalSaveSubject, reason: LocalSaveFailureReason): string {
  return `El comprobante está emitido (CAE ${subject.cae}), pero no se pudo guardar en esta computadora: ${failureText(reason, [subject])}. No lo vuelvas a emitir. ${whenSaved(reason, false, consultCommand(subject, subject.number))}`;
}

/** Lo que no se pudo hacer en la cola con uno que tiene CAE: guardarlo antes de enviarlo, o cerrarlo después. */
function pendingNotices({ cae, pending }: LocalSaveSubject): string[] {
  if (pending?.closing === 'other-cae') {
    return [
      `El comprobante está emitido (CAE ${cae}), pero en esta computadora ya figuraba emitido con otro CAE: puede estar dos veces en ARCA. No lo vuelvas a emitir y revisá los dos.`,
    ];
  }

  if (pending?.closing === 'other-sale') {
    return [
      `ARCA tiene el comprobante (CAE ${cae}), pero otra venta de esta computadora usa ese mismo número y puede ser de ella, o la misma cargada dos veces. Revisá las dos antes de volver a emitir.`,
    ];
  }

  if (pending?.closing) {
    return [
      `El comprobante está emitido (CAE ${cae}), pero en esta computadora quedó anotado como pendiente: ${FAILURE_TEXTS[pending.closing]}. No lo vuelvas a emitir.`,
    ];
  }

  return pending?.before
    ? [`No se pudo guardar en esta computadora antes de enviar a ARCA: ${reasonText(pending.before)}. Se emitió igual.`]
    : [];
}

/** De `describeLocalSave`, los que hay que mirar ya: está emitido y acá no figura así, o puede estar dos veces en ARCA. */
export function urgentLocalSaveNotices(subject: LocalSaveSubject): string[] {
  const reason = unsaved(subject.report);

  return [
    ...(reason ? [failureNotice(subject, reason)] : []),
    ...(subject.pending?.closing ? pendingNotices(subject) : []),
  ];
}

/** Los avisos de un comprobante, para sus `avisos` del `--json`. Sin nada que avisar, vacío. */
export function describeLocalSave(subject: LocalSaveSubject): string[] {
  const reason = unsaved(subject.report);

  return [...(reason ? [failureNotice(subject, reason)] : sideNotices(subject)), ...pendingNotices(subject)];
}

/**
 * Los avisos de corregir lo guardado con lo que se escribió para el PDF (el asistente, después del CAE): si no se pudo,
 * qué quedó guardado; si se pudo, lo que pasó además en la base. Sin nada que avisar, vacío.
 */
export function describeRecordCorrection(report: RecordCorrectionReport, environment: ArcliEnvironment): string[] {
  if (report.kind === 'failed') {
    return [
      `El PDF está generado, pero lo que escribiste para él no se pudo guardar en esta computadora: ${reasonText(report.reason, report.cuit)}. En esta computadora el comprobante quedó como al emitir.`,
    ];
  }

  return describeSideEffects(report, { base: 'comprobantes', environment });
}

/** `42, 43 y 44`, en orden. */
function listNumbers(numbers: readonly number[]): string {
  const sorted = [...numbers].sort((left, right) => left - right).map(String);

  return joinWithAnd(sorted);
}

/** Un aviso para el panel: un texto y, si es de varios comprobantes, la lista. */
export interface LocalSaveNotice {
  readonly items?: readonly string[];
  readonly text: string;
}

/**
 * Los avisos de una corrida (uno suelto o un lote), para el panel de stderr: lo que no se guardó, una sola vez con la
 * lista, y lo demás sin repetir. Sin nada que avisar, vacío.
 */
export function describeLocalSaves(subjects: readonly LocalSaveSubject[]): LocalSaveNotice[] {
  const failed = subjects.flatMap((subject) => {
    const reason = unsaved(subject.report);

    return reason ? [{ reason, subject }] : [];
  });
  const others = [...new Set([...subjects.flatMap(sideNotices), ...subjects.flatMap(pendingNotices)])].map((text) => ({
    text,
  }));

  if (failed.length <= 1) {
    return [...failed.map(({ reason, subject }) => ({ text: failureNotice(subject, reason) })), ...others];
  }

  const groups = new Map<string, { reason: LocalSaveFailureReason; subjects: LocalSaveSubject[] }>();

  for (const { reason, subject } of failed) {
    const key = `${subject.environment} ${subject.commandType ?? subject.shortcut} ${subject.pointOfSale} ${reason}`;

    groups.set(key, { reason, subjects: [...(groups.get(key)?.subjects ?? []), subject] });
  }

  // Cada grupo nace con un comprobante: el `flatMap` vacío solo existe para el tipo.
  const lines = [...groups.values()].flatMap(({ reason, subjects: group }) => {
    const [first] = group;

    if (!first) {
      return [];
    }

    const numbers = listNumbers(group.map(({ number }) => number));

    return `${first.shortcut} ${numbers} del punto de venta ${first.pointOfSale}: ${failureText(reason, group)}. ${whenSaved(reason, true, consultCommand(first, '<número>'))}`;
  });

  return [
    {
      items: lines,
      text: 'Estos comprobantes están emitidos, pero no se pudieron guardar en esta computadora. No los vuelvas a emitir.',
    },
    ...others,
  ];
}

/** De qué comprobantes es una consulta: para los avisos que los nombran. */
export interface LocalLookupScope {
  readonly environment: ArcliEnvironment;
  readonly pointOfSale: number;
  /** El atajo con el que se consultó (`fc`, `fe`). */
  readonly shortcut: string;
  /**
   * El tipo de lo traído, para nombrarlo si no se pudo guardar: el aviso de una tanda de "Cargar más" puede salir
   * después, arriba de otra lista (`Las facturas C del punto de venta 3 (producción) que trajo ARCA…`).
   */
  readonly fetched?: Parameters<typeof formatVouchersWithArticle>[0];
}

/** Qué trajo ARCA y no se pudo guardar: lo de `scope.fetched`, o sin nombrarlo si se ve al lado de la consulta. */
function unsavedSubject(scope: LocalLookupScope): string {
  return scope.fetched
    ? `${upperFirst(formatVouchersWithArticle(scope.fetched))} del punto de venta ${scope.pointOfSale} (${formatEnvironmentLabel(scope.environment)}) que trajo ARCA no se pudieron guardar`
    : 'Lo que trajo ARCA no se pudo guardar';
}

/** Por qué no se pudo leer: dañada, sin decir que no se pudo reponer (leer no repone; guardar sí). */
const readFailureText = (reason: LocalSaveFailureReason): string =>
  reason === 'damaged' ? 'la base está dañada' : failureText(reason, []);

/**
 * Los avisos de la base en una consulta (`consultar`, `ultimos`): no la hacen fallar, pero se dice qué pasó. Lo que ARCA
 * trajo distinto de lo guardado se avisa como al emitir (solo en producción). Sin nada que avisar, vacío.
 */
export function describeLocalLookup(report: LocalLookupReport, scope: LocalLookupScope): LocalSaveNotice[] {
  // Si la lectura la encontró dañada y después guardar la repuso, alcanza con decir cómo se repuso.
  const readFailed = report.readFailed === 'damaged' && report.recovered ? undefined : report.readFailed;
  const texts = [
    ...(readFailed
      ? [`No se pudo leer lo guardado en esta computadora: ${readFailureText(readFailed)}. Se consultó a ARCA.`]
      : []),
    ...(report.recovered
      ? [`${recoveryText(report.recovered)}${report.readFailed ? ' Esta vez se consultó a ARCA.' : ''}`]
      : []),
    ...(report.saveFailed
      ? [
          `${unsavedSubject(scope)} en esta computadora: ${failureText(report.saveFailed, [])}. ${
            isLasting(report.saveFailed)
              ? `${fixFirst(report.saveFailed)}Cuando lo arregles, se guarda en la próxima consulta.`
              : 'Se vuelve a intentar en la próxima consulta.'
          }`,
        ]
      : []),
    ...(report.restoredTables
      ? [restoredTablesText(report.restoredTables, { base: 'comprobantes', environment: scope.environment })]
      : []),
    ...(report.backupFailed ? [describeBackupFailure(report.backupFailed.reason)] : []),
    ...(report.conflicts ?? []).flatMap(({ cae, number, outcome }) =>
      sideNotices({ ...scope, cae, number, report: outcome }),
    ),
  ];

  return texts.map((text) => ({ text }));
}

/** Lo guardado al emitir no se pudo leer para rehacer el PDF: no es lo mismo que no tenerlo. */
export function describeUnreadSavedData(reason: LocalSaveFailureReason): string {
  return `No se pudieron leer los datos guardados en esta computadora: ${readFailureText(reason)}. El PDF no lleva lo que se guardó al emitir.`;
}

/** `la factura B 00003-00000014`; uno que ARCLI no conoce, `el comprobante 00003-00000014`. */
function associatedLabel({ arcaType, number, pointOfSale }: AssociatedVerification): string {
  const kind = getVoucherKindByArcaType(arcaType);

  return `${kind ? formatVoucherWithArticle(kind) : 'el comprobante'} ${formatVoucherNumber(pointOfSale, number)}`;
}

/**
 * LIBRO-1 PR 3b (decisión 11): el aviso de la verificación en ARCA del asociado guardado de una nota, para la vista
 * previa del asistente. Si coincidía, o ARCA no lo tiene (la vista previa lo dice con sus reglas), nada.
 */
export function describeAssociatedVerification(verification: AssociatedVerification): string[] {
  const label = associatedLabel(verification);
  const subject = upperFirst(label);
  const saved = label.startsWith('la ') ? 'guardada' : 'guardado';

  switch (verification.kind) {
    case 'replaced':
      return [`${subject} ${saved} en esta computadora no coincide con ARCA; se usa lo de ARCA.`];
    case 'unverified':
      return [
        `No se pudo verificar en ARCA ${label} (${verification.reason.replace(/\.$/, '')}); se usa lo guardado en esta computadora.`,
      ];
    case 'matched':
    case 'missing':
      return [];
  }
}
