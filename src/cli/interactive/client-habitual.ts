import { errorText } from '../../lib/files/file-error';
import { pdfDescriptionError } from '../../modules/billing/pdf-description';
import { EXPORT_LANGUAGES } from '../../modules/catalog/export-values';
import { SALE_CONDITION_KEYS, SALE_CONDITION_LABELS } from '../../modules/catalog/sale-condition';
import {
  HABITUAL_KEYS,
  type HabitualFamily,
  type HabitualKey,
  parseHabitualInput,
} from '../../modules/clients/client-habitual';
import { HABITUAL_LABELS } from '../../modules/clients/clients.presenter';
import type { BankAccounts } from '../../modules/config/bank-accounts';
import { formatBankAccountOption } from '../../modules/config/config.presenter';
import { EXPORT_PAYMENT_TERMS_SUGGESTIONS } from '../../modules/export/export.payload';
import { conceptChoices, currencyChoices, exportTypeChoices, ivaRateChoices } from '../../modules/interactive/choices';
import { BACK, type Back } from '../../modules/interactive/wizard';

import { validateExportText } from './export-options';
import type { FilterListRow } from './filter-list';
import { askTextStep, type Choice, chooseManyStep, chooseOrTypeStep, chooseStep } from './prompts';

/*
 * Los valores habituales de un cliente en el menú Clientes: lo que casi siempre se le factura, con los mismos valores
 * que `arcli clientes agregar` y `editar` (`--concepto`, `--alicuota`, `--moneda`…). Cada respuesta pasa por
 * `parseHabitualInput`, la validación del comando. Al facturarle, llegan precargados y se cambian antes de emitir.
 */

/**
 * Las claves que el asistente ofrece para la familia del cliente, en el orden de la ficha. En la E, sin la descripción:
 * la E del asistente siempre lleva ítems, y con ítems no se usa (en `arcli fe` sin `--item`, sí: se carga con
 * `arcli clientes editar … --descripcion`). La cuenta bancaria, solo con cuentas guardadas: se elige de esa lista.
 */
const habitualKeysOf = (family: HabitualFamily, bankAccounts: BankAccounts): readonly HabitualKey[] =>
  family === 'e'
    ? HABITUAL_KEYS.e.filter((key) => key !== 'descripcion')
    : HABITUAL_KEYS.abc.filter((key) => key !== 'cuenta' || bankAccounts.accounts.length > 0);

/**
 * Las de Editar: las que ofrece el asistente y, además, las que el cliente ya tiene (la descripción de la E cargada con
 * el comando), para poder cambiarlas o borrarlas.
 */
export function editableHabitualKeys(
  family: HabitualFamily,
  saved: Partial<Readonly<Record<HabitualKey, string>>>,
  bankAccounts: BankAccounts,
): readonly HabitualKey[] {
  const offered = habitualKeysOf(family, bankAccounts);

  return HABITUAL_KEYS[family].filter((key) => offered.includes(key) || saved[key] !== undefined);
}

/** Las filas de "¿Qué valores habituales cargás?". */
function habitualKeyChoices(family: HabitualFamily, bankAccounts: BankAccounts): Array<Choice<HabitualKey>> {
  return habitualKeysOf(family, bankAccounts).map((key) => ({ name: HABITUAL_LABELS[key], value: key }));
}

/**
 * La validación del comando, como texto para la pregunta: el mensaje nombra el valor, no el flag. También los largos con
 * que se usan al facturar: la descripción del PDF y la forma de pago de la E (`Forma_pago`, WSFEX).
 */
function validateHabitual(key: HabitualKey, value: string): string | true {
  try {
    parseHabitualInput({ values: { [key]: value } }, { named: true });

    if (key === 'formaPago') {
      return validateExportText('paymentTerms')(value);
    }

    if (key === 'descripcion') {
      return pdfDescriptionError(value) ?? true;
    }

    return true;
  } catch (error) {
    return errorText(error);
  }
}

/** Lo que vacía un valor habitual al editar: en una lista, su fila. */
const CLEAR_LABEL = 'Borrar (queda sin cargar)';
/** No es un valor que se pueda guardar (ninguno de las listas tiene guiones así). */
const CLEAR = '--borrar--';

const LANGUAGE_CHOICES: ReadonlyArray<Choice<string>> = Object.entries(EXPORT_LANGUAGES).map(([value, name]) => ({
  name,
  value,
}));

/** Los valores habituales que se eligen de una lista de datos, que se filtra escribiendo. */
const DATA_LIST_KEYS: ReadonlySet<HabitualKey> = new Set(['alicuotaIva', 'cuenta', 'idioma']);

/**
 * Las opciones fijas de cada valor habitual que se elige de una lista. La cuenta, de las guardadas en la config (se
 * guarda su nombre, como `clientes editar --cuenta`): una que ya no está no tiene fila, y la lista arranca sin marcar.
 */
function fixedChoices(key: HabitualKey, bankAccounts: BankAccounts): ReadonlyArray<Choice<string>> | undefined {
  switch (key) {
    case 'cuenta':
      return bankAccounts.accounts.map((account) => ({
        name: formatBankAccountOption(account, account.cbu === bankAccounts.predeterminada?.cbu),
        value: account.nombre,
      }));
    case 'alicuotaIva':
      return ivaRateChoices();
    case 'concepto':
      return conceptChoices();
    case 'idioma':
      return LANGUAGE_CHOICES;
    case 'tipoExpo':
      return exportTypeChoices().map((choice) => ({ ...choice, value: String(choice.value) }));
    case 'codigoMoneda':
    case 'condicionVenta':
    case 'descripcion':
    case 'formaPago':
    case 'incoterm':
      return undefined;
  }
}

/** Las sugerencias de los que se eligen o se escriben. */
function suggestions(key: HabitualKey): ReadonlyArray<FilterListRow<string>> | undefined {
  switch (key) {
    case 'codigoMoneda':
      return currencyChoices().map(({ keywords, name, value }) => ({ keywords, label: name, value }));
    case 'condicionVenta':
      return SALE_CONDITION_KEYS.map((value) => ({ keywords: value, label: SALE_CONDITION_LABELS[value], value }));
    case 'formaPago':
      return EXPORT_PAYMENT_TERMS_SUGGESTIONS.map((value) => ({ label: value, value }));
    case 'alicuotaIva':
    case 'concepto':
    case 'cuenta':
    case 'descripcion':
    case 'idioma':
    case 'incoterm':
    case 'tipoExpo':
      return undefined;
  }
}

/**
 * La pregunta de un valor habitual, con el de antes marcado o escrito. Con `clearable` (al editar uno cargado), se
 * puede borrar: devuelve `null`. Lo que devuelve es el texto que recibe `addClient` o `editClient`.
 */
export async function askHabitualValue(
  key: HabitualKey,
  current: string | undefined,
  clearable: boolean,
  bankAccounts: BankAccounts,
): Promise<Back | null | string> {
  const message = `${HABITUAL_LABELS[key]} habitual:`;
  const fixed = fixedChoices(key, bankAccounts);

  if (fixed) {
    const choices: Array<Choice<string>> = [...fixed, ...(clearable ? [{ name: CLEAR_LABEL, value: CLEAR }] : [])];
    // Las cuentas y los tipos de ARCA son listas de datos: se filtran escribiendo. El concepto y el tipo de exportación,
    // preguntas con botones.
    const answer = await chooseStep(message, choices, current, undefined, { filter: DATA_LIST_KEYS.has(key) });

    return answer === CLEAR ? null : answer;
  }

  const rows = suggestions(key);

  if (rows) {
    const answer = await chooseOrTypeStep<string>(message, rows, {
      ...(clearable ? { emptyLabel: CLEAR_LABEL, optional: true } : {}),
      parse: (text) => text.trim(),
      // Texto libre (la condición de venta, la forma de pago); en la moneda, Enter elige la que coincide.
      preferTyped: key !== 'codigoMoneda',
      // Una moneda guardada con el código de ARCA (DOL) marca su fila (la de USD).
      previous: rows.find((row) => row.keywords?.split(' ').includes(current?.toUpperCase() ?? ''))?.value ?? current,
      validate: (text) => validateHabitual(key, text),
    });

    return answer === BACK ? BACK : (answer ?? null);
  }

  const answer = await askTextStep(key === 'incoterm' ? `${message.slice(0, -1)}, por ejemplo FOB:` : message, {
    hint: clearable ? '(vacío lo borra)' : undefined,
    previousAnswer: current,
    validate: (value) => (clearable && !value.trim() ? true : validateHabitual(key, value)),
  });

  if (answer === BACK) {
    return BACK;
  }

  return answer.trim() ? answer.trim() : null;
}

/**
 * "Valores habituales" de Agregar: cuáles cargar y la pregunta de cada uno, con lo respondido en una vuelta anterior
 * (`previous`) marcado y escrito. Sin ninguno marcado, nada; Esc en una pregunta vuelve a la anterior, y en la lista, a
 * "¿Qué datos agregás?".
 */
export async function askNewHabitual(
  family: HabitualFamily,
  bankAccounts: BankAccounts,
  previous: Partial<Readonly<Record<HabitualKey, string>>> = {},
): Promise<Back | Partial<Readonly<Record<HabitualKey, string>>>> {
  // Lo respondido en una vuelta anterior: marcado en la lista y escrito en cada pregunta.
  let answered = previous;

  for (;;) {
    const keys = await chooseManyStep(
      '¿Qué valores habituales cargás?',
      habitualKeyChoices(family, bankAccounts),
      Object.keys(answered) as HabitualKey[],
    );

    if (keys === BACK) {
      return BACK;
    }

    const values: Partial<Record<HabitualKey, string>> = Object.fromEntries(
      keys.flatMap((key) => (answered[key] === undefined ? [] : [[key, answered[key]]])),
    );
    let index = 0;

    while (index >= 0 && index < keys.length) {
      const key = keys[index] as HabitualKey;
      const answer = await askHabitualValue(key, values[key], false, bankAccounts);

      if (answer === BACK) {
        index -= 1;
        continue;
      }

      if (answer !== null) {
        values[key] = answer;
      }

      index += 1;
    }

    if (index >= 0) {
      return values;
    }

    answered = values;
  }
}
