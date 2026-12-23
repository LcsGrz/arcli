import { InputValidationError } from '../../lib/errors/app-error';
import { parseStrictInteger } from '../../lib/numbers/strict-integer';
import { currencyCodeLengthReason } from '../../lib/text/currency-code';
import { billingCommandSchema, billingIvaRateSchema, IVA_RATE_HINT } from '../billing/billing.schemas';
import { saleConditionSchema } from '../catalog/sale-condition';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva, isFceInvoice } from '../catalog/voucher-kind-map';
import { type BankAccount, findBankAccount, requireBankAccount } from '../config/bank-accounts';
import { type ExportTextField, exportTextFieldError } from '../export/export.text-fields';
import { EXPORT_LANGUAGE_HINT, EXPORT_TYPE_VALUES, type ExportType } from '../export/export.types';

import { clientCommandRef, clientDisplayName } from './client-rules';
import type { ClientData, StoredClient } from './client-store';
import { isForeignClient } from './saved-client';

/**
 * Los valores habituales de un cliente guardado: lo que casi siempre se le factura, con las claves del JSON de
 * `--cargar` de su familia (`{ "abc": {…}, "e": {…} }` en `valores_por_defecto`). Al facturarle con `--cliente` entran
 * como una capa entre el archivo de `--cargar` y la config: flags > `--cargar` > cliente > config, clave por clave.
 * Reglas propias de ARCLI salvo las que nombran su fuente.
 */

/** A, B y C (también FCE, recibos y notas) o la E: un cliente del exterior se factura con la E. */
export type HabitualFamily = 'abc' | 'e';

/** Lo que guarda un cliente para A, B y C, con las claves de `--cargar`. */
export interface BillingHabitual {
  readonly alicuotaIva?: string;
  readonly codigoMoneda?: string;
  readonly concepto?: string;
  readonly condicionVenta?: string;
  /**
   * El nombre de una cuenta bancaria de la config (`cuentas`): la que va en una factura FCE en lugar de la
   * predeterminada. Se guarda el nombre, no el CBU; si la cuenta ya no está, facturarle una FCE es un error.
   */
  readonly cuenta?: string;
  readonly descripcion?: string;
}

/** Lo que guarda un cliente del exterior para la E, con las claves de `--cargar` de la E. */
export interface ExportHabitual {
  readonly codigoMoneda?: string;
  readonly descripcion?: string;
  readonly formaPago?: string;
  readonly idioma?: number;
  readonly incoterm?: string;
  readonly tipoExpo?: ExportType;
}

export type HabitualKey = keyof BillingHabitual | keyof ExportHabitual;

/** Las claves de cada familia, en el orden en que se muestran. */
export const HABITUAL_KEYS = {
  abc: ['concepto', 'descripcion', 'alicuotaIva', 'codigoMoneda', 'condicionVenta', 'cuenta'],
  e: ['tipoExpo', 'descripcion', 'codigoMoneda', 'idioma', 'incoterm', 'formaPago'],
} as const satisfies Record<HabitualFamily, readonly HabitualKey[]>;

/** Todas, sin repetir: las que `clientes editar` puede vaciar (`--sin-<flag>`). */
export const ALL_HABITUAL_KEYS: readonly HabitualKey[] = [...new Set([...HABITUAL_KEYS.abc, ...HABITUAL_KEYS.e])];

/** El flag de `clientes agregar` y `editar` de cada clave: el mismo nombre que al facturar. */
export const HABITUAL_FLAGS: Readonly<Record<HabitualKey, string>> = {
  alicuotaIva: '--alicuota',
  codigoMoneda: '--moneda',
  concepto: '--concepto',
  condicionVenta: '--condicion-venta',
  cuenta: '--cuenta',
  descripcion: '--descripcion',
  formaPago: '--forma-pago',
  idioma: '--idioma',
  incoterm: '--incoterm',
  tipoExpo: '--tipo-expo',
};

/** De qué familia son los valores habituales de un cliente: del exterior sin documento argentino, la E. */
export function habitualFamilyOf(client: Pick<ClientData, 'numeroDocumento' | 'pais'>): HabitualFamily {
  return isForeignClient(client) ? 'e' : 'abc';
}

function invalid(key: HabitualKey, message: string, suggestion?: string): InputValidationError {
  return new InputValidationError(message, { campo: key }, suggestion);
}

/**
 * Cómo se nombra cada valor en un mensaje del asistente, que no muestra flags (`parseHabitualInput` con `named`), y si
 * el nombre es femenino, para la concordancia.
 */
const HABITUAL_NAMES: Readonly<Record<HabitualKey, readonly [name: string, feminine: boolean]>> = {
  alicuotaIva: ['La alícuota', true],
  codigoMoneda: ['La moneda', true],
  concepto: ['El concepto', false],
  condicionVenta: ['La condición de venta', true],
  cuenta: ['La cuenta bancaria', true],
  descripcion: ['La descripción', true],
  formaPago: ['La forma de pago', true],
  idioma: ['El idioma', false],
  incoterm: ['El incoterm', false],
  tipoExpo: ['El tipo de exportación', false],
};

/** El sujeto de un mensaje: el flag entre backticks (el comando) o el nombre del valor (el asistente). */
interface Naming {
  readonly named: boolean;
}

const subjectOf = (key: HabitualKey, naming: Naming) =>
  naming.named ? HABITUAL_NAMES[key][0] : `\`${HABITUAL_FLAGS[key]}\``;

/** `vacío` con el flag, como siempre; con el nombre, el que concuerda (`La descripción no puede estar vacía`). */
const emptyWord = (key: HabitualKey, naming: Naming) => (naming.named && HABITUAL_NAMES[key][1] ? 'vacía' : 'vacío');

function text(key: HabitualKey, raw: string, naming: Naming): string {
  const trimmed = raw.trim();

  if (trimmed === '') {
    throw invalid(key, `${subjectOf(key, naming)} no puede estar ${emptyWord(key, naming)}.`);
  }

  return trimmed;
}

/**
 * Un valor escrito como lo guarda el cliente: con las mismas reglas que al facturar (concepto, alícuota y condición de
 * venta de `billingCommandSchema`; la moneda, como la de la config: un código de 3 caracteres), ya normalizado.
 */
function parseHabitualValue(key: HabitualKey, raw: string, naming: Naming = { named: false }): number | string {
  const subject = subjectOf(key, naming);

  switch (key) {
    case 'alicuotaIva': {
      const parsed = billingIvaRateSchema.safeParse(raw);

      if (!parsed.success) {
        throw invalid(key, `${subject} "${raw.trim()}" no es válida.`, `Usá ${IVA_RATE_HINT}.`);
      }

      return parsed.data;
    }
    case 'codigoMoneda': {
      const code = text(key, raw, naming).toUpperCase();
      const reason = currencyCodeLengthReason(code);

      if (reason) {
        throw invalid(
          key,
          `${subject} "${raw.trim()}" no es válida: ${reason}, como PES, DOL o USD.`,
          'Los ves con `arcli parametros monedas`.',
        );
      }

      return code;
    }
    case 'concepto': {
      const parsed = billingCommandSchema.shape.concept.safeParse(raw);

      if (!parsed.success) {
        throw invalid(key, `${subject} "${raw.trim()}" no existe.`, 'Usá productos, servicios o productos-servicios.');
      }

      return parsed.data;
    }
    case 'condicionVenta': {
      const parsed = saleConditionSchema.safeParse(raw);

      if (!parsed.success) {
        throw invalid(
          key,
          raw.trim() === '' ? `${subject} no puede estar vacía.` : `${subject} no puede tener más de 100 caracteres.`,
        );
      }

      return parsed.data;
    }
    case 'idioma': {
      const parsed = parseStrictInteger(raw.trim());

      if (parsed === undefined || parsed <= 0) {
        throw invalid(
          key,
          `${subject} "${raw.trim()}" no es válido.`,
          `Usá el código de ARCA: ${EXPORT_LANGUAGE_HINT}.`,
        );
      }

      return parsed;
    }
    case 'incoterm':
      return text(key, raw, naming).toUpperCase();
    case 'tipoExpo': {
      const parsed = parseStrictInteger(raw.trim());

      if (parsed === undefined || !(EXPORT_TYPE_VALUES as readonly number[]).includes(parsed)) {
        throw invalid(key, `${subject} "${raw.trim()}" no es válido: usá 1 (bienes), 2 (servicios) o 4 (otros).`);
      }

      return parsed;
    }
    case 'cuenta':
      // Solo que no esté vacía: el nombre (o el CBU) se busca en la config con `resolveHabitualBankAccount`. Uno
      // guardado que ya no está se sigue leyendo, para mostrarlo y que el error al facturar lo nombre.
      return text(key, raw, naming);
    case 'descripcion':
    case 'formaPago':
      return text(key, raw, naming);
  }
}

/** Lo que se escribió para los valores habituales: los valores nuevos, como texto, y los que se vacían. */
export interface HabitualInput {
  readonly clear?: readonly HabitualKey[];
  readonly values?: Partial<Readonly<Record<HabitualKey, string>>>;
}

/** Los valores habituales ya validados, sin la familia todavía (al editar sale del cliente con los cambios). */
export interface HabitualChanges {
  readonly clear: readonly HabitualKey[];
  readonly values: Partial<Readonly<Record<HabitualKey, number | string>>>;
}

/**
 * Valida lo escrito sin red. Un valor que se pasa y se vacía a la vez es un error, como los demás datos. Con `named`
 * (el asistente), los mensajes nombran el valor ("La moneda") en lugar del flag.
 */
export function parseHabitualInput(input: HabitualInput, naming: Naming = { named: false }): HabitualChanges {
  const clear = input.clear ?? [];
  const values = Object.fromEntries(
    Object.entries(input.values ?? {}).flatMap(([key, raw]) =>
      raw === undefined ? [] : [[key, parseHabitualValue(key as HabitualKey, raw, naming)]],
    ),
  ) as HabitualChanges['values'];
  const both = clear.find((key) => values[key] !== undefined);

  if (both !== undefined) {
    const flag = HABITUAL_FLAGS[both];

    throw invalid(both, `\`--sin-${flag.slice(2)}\` y \`${flag}\` juntos no: o se cambia o se vacía.`);
  }

  return { clear, values };
}

/** Si hay algo para cambiar. */
export const hasHabitualChanges = (changes: HabitualChanges): boolean =>
  changes.clear.length > 0 || Object.keys(changes.values).length > 0;

/**
 * Los textos de la E con su largo de WSFEX (`EXPORT_TEXT_LIMITS`: la descripción es el `Pro_ds`, 1770; la forma de
 * pago, `Forma_pago` C50); los de A, B y C solo van al PDF y su largo lo controla `billingCommandSchema`.
 */
const EXPORT_TEXT_FIELDS: Partial<Readonly<Record<HabitualKey, ExportTextField>>> = {
  descripcion: 'description',
  formaPago: 'paymentTerms',
};

/** El error de largo de un valor de la E, con las reglas de `fe`; `undefined` si entra o no es de la E. */
function familyLengthError(family: HabitualFamily, key: HabitualKey, value: number | string): string | undefined {
  const field = family === 'e' ? EXPORT_TEXT_FIELDS[key] : undefined;

  return field === undefined || typeof value !== 'string' ? undefined : exportTextFieldError(field, value);
}

const FAMILY_LABEL: Readonly<Record<HabitualFamily, string>> = {
  abc: 'de A, B y C',
  e: 'de la factura E',
};

/**
 * Los valores habituales que quedan: los nuevos en la familia del cliente sobre los que tenía, y los vaciados fuera de
 * las dos familias (un cliente que pasó a ser del exterior puede tener los de A, B y C). Un valor que no es de su
 * familia (`--incoterm` a un cliente de acá) es un error. Sin ninguno, `undefined`.
 */
export function applyHabitualChanges(
  current: ClientData['valoresPorDefecto'],
  family: HabitualFamily,
  changes: HabitualChanges,
): ClientData['valoresPorDefecto'] {
  const keys: readonly HabitualKey[] = HABITUAL_KEYS[family];
  const other = Object.keys(changes.values).find((key) => !keys.includes(key as HabitualKey)) as
    HabitualKey | undefined;

  if (other !== undefined) {
    const otherFamily: HabitualFamily = family === 'abc' ? 'e' : 'abc';

    throw invalid(
      other,
      `\`${HABITUAL_FLAGS[other]}\` es un valor habitual ${FAMILY_LABEL[otherFamily]}, y este cliente ${family === 'e' ? 'es del exterior: se le factura con la E' : 'no es del exterior'}.`,
      `Para este cliente van ${keys.map((key) => `\`${HABITUAL_FLAGS[key]}\``).join(', ')}.`,
    );
  }

  // Solo `abc` y `e`: el adaptador valida `valoresPorDefecto` con `z.strictObject({ abc, e })` (client-validation.ts),
  // así que no hay otra clave de primer nivel que conservar.
  const without = (values: Readonly<Record<string, unknown>> | undefined) =>
    Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => !changes.clear.includes(key as HabitualKey)));
  const next = {
    abc: without(current?.abc),
    e: without(current?.e),
  };

  for (const [key, value] of Object.entries(changes.values)) {
    const error = familyLengthError(family, key as HabitualKey, value);

    if (error) {
      throw invalid(key as HabitualKey, `${error} Acortá \`${HABITUAL_FLAGS[key as HabitualKey]}\`.`);
    }
  }

  next[family] = { ...next[family], ...changes.values };

  const result = Object.fromEntries(
    (Object.entries(next) as Array<[HabitualFamily, Record<string, unknown>]>).filter(
      ([, values]) => Object.keys(values).length > 0,
    ),
  );

  return Object.keys(result).length === 0 ? undefined : (result as ClientData['valoresPorDefecto']);
}

/**
 * Lo guardado de una familia, solo con las claves que esta versión conoce y con valores válidos: una clave que sumó
 * una versión más nueva, o un valor que no se puede leer, no se usa (no corta la factura).
 */
function storedHabitual(client: Pick<ClientData, 'valoresPorDefecto'>, family: HabitualFamily) {
  const stored = client.valoresPorDefecto?.[family] ?? {};

  return Object.fromEntries(
    (HABITUAL_KEYS[family] as readonly HabitualKey[]).flatMap((key) => {
      const value = stored[key];
      // Como se guardan: el idioma y el tipo, números; lo demás, texto. Otro tipo (un objeto, una lista, un booleano)
      // no se convierte a texto: no se usa.
      const expected = key === 'idioma' || key === 'tipoExpo' ? 'number' : 'string';

      if (typeof value !== expected) {
        return [];
      }

      try {
        const parsed = parseHabitualValue(key, String(value));

        return familyLengthError(family, key, parsed) === undefined ? [[key, parsed]] : [];
      } catch {
        return [];
      }
    }),
  );
}

export function billingHabitualOf(client: Pick<ClientData, 'valoresPorDefecto'>): BillingHabitual {
  return storedHabitual(client, 'abc') as BillingHabitual;
}

export function exportHabitualOf(client: Pick<ClientData, 'valoresPorDefecto'>): ExportHabitual {
  return storedHabitual(client, 'e') as ExportHabitual;
}

/** Lo habitual que no sirve para un comprobante: no se usa y se avisa. */
export type IgnoredHabitualKey = 'alicuotaIva';

/**
 * Los valores habituales de A, B y C que sirven para este comprobante. La C no informa IVA (WSFEv1 v4.7, 10071): su
 * alícuota no se usa, como la de la config, y queda en `ignored` para avisarlo. La cuenta bancaria solo va en la
 * factura FCE (los opcionales 2101 y 2102: 10169 en los demás, 10172 en las notas FCE): fuera de ella no se usa, sin
 * aviso, como la cuenta de la config. Sin `family`, la cuenta tampoco.
 */
export function billingHabitualFor(
  habitual: BillingHabitual,
  voucherKind:
    (Pick<VoucherKindDefinition, 'letter'> & Partial<Pick<VoucherKindDefinition, 'family'>>) | null | undefined,
): { readonly ignored: readonly IgnoredHabitualKey[]; readonly values: BillingHabitual } {
  const family = voucherKind?.family;
  const withAccount =
    habitual.cuenta === undefined || (family !== undefined && isFceInvoice({ family }))
      ? habitual
      : Object.fromEntries(Object.entries(habitual).filter(([key]) => key !== 'cuenta'));

  if (withAccount.alicuotaIva === undefined || !voucherKind || discriminatesIva(voucherKind.letter)) {
    return { ignored: [], values: withAccount };
  }

  const values = Object.fromEntries(Object.entries(withAccount).filter(([key]) => key !== 'alicuotaIva'));

  return { ignored: ['alicuotaIva'], values };
}

/**
 * `--cuenta <nombre|CBU>` de `clientes agregar` y `editar` (y el asistente): se guarda el **nombre** de una cuenta de
 * la config, con la búsqueda de `--cuenta` al facturar (`findBankAccount`: el nombre en minúsculas, un CBU guardado es
 * su cuenta). Una que no está es un error con la lista, como al facturar. Regla propia de ARCLI.
 */
export function resolveHabitualBankAccount(
  changes: HabitualChanges,
  family: HabitualFamily,
  accounts: readonly BankAccount[],
): HabitualChanges {
  const ref = changes.values.cuenta;

  // A uno del exterior, primero el error de familia (`applyHabitualChanges`): la cuenta no se busca.
  if (typeof ref !== 'string' || family === 'e') {
    return changes;
  }

  const account = requireBankAccount(accounts, ref, { field: 'cuenta' });

  return { ...changes, values: { ...changes.values, cuenta: account.nombre } };
}

/** Los clientes que tienen esa cuenta como habitual (por nombre o CBU, como la busca `--cuenta`). */
export function clientsWithHabitualAccount<T extends Pick<ClientData, 'valoresPorDefecto'>>(
  clients: readonly T[],
  account: BankAccount,
): T[] {
  return clients.filter((client) => {
    const { cuenta } = billingHabitualOf(client);

    return cuenta !== undefined && findBankAccount([account], cuenta) !== undefined;
  });
}

/**
 * Eliminar de la config una cuenta que es la habitual de algún cliente (decidido el 11/12): se elimina igual y se
 * avisa a quiénes, con cómo cambiársela. El cliente la conserva: al facturarle una FCE es el error de
 * `missingHabitualBankAccountError`, no la predeterminada en silencio. Un aviso por cuenta eliminada. El cliente va por
 * su alias (o su nombre) en el texto, y con `clientCommandRef` solo en el comando. `othersLeft`: quedan cuentas
 * guardadas; si no, no hay otra que elegir y solo se puede sacar (`--sin-cuenta`).
 */
export function removedHabitualAccountWarnings(
  clients: readonly StoredClient[],
  removed: readonly BankAccount[],
  { othersLeft }: { readonly othersLeft: boolean },
): string[] {
  return removed.flatMap((account) => {
    const owners = clientsWithHabitualAccount(clients, account);
    const [only, ...others] = owners;

    if (only === undefined) {
      return [];
    }

    const one = others.length === 0;
    const named = (client: StoredClient) => `"${client.alias ?? clientDisplayName(client)}"`;
    const whose = one ? `del cliente ${named(only)}` : `de los clientes ${owners.map(named).join(', ')}`;
    const edit = (flag: string) => `\`arcli clientes editar ${one ? clientCommandRef(only) : '<cliente>'} ${flag}\``;
    const fix = othersLeft
      ? `${one ? 'le' : 'les'} elijas otra con ${edit('--cuenta <nombre>')} (o se la saques con \`--sin-cuenta\`)`
      : `se la saques con ${edit('--sin-cuenta')}`;

    return [`La cuenta ${account.nombre} era la habitual ${whose}: sus FCE van a dar error hasta que ${fix}.`];
  });
}
