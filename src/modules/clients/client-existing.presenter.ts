import { formatCuit } from '../../lib/identity/format-cuit';
import { attentionPanel, formatTableRows } from '../../ui/components';
import {
  colorize,
  type KeyValueSection,
  panelContentWidth,
  renderKeyValueSections,
  uiSymbol,
  visibleWidth,
} from '../../ui/primitives';
import { ivaConditionLabel } from '../catalog/arca-codes';
import type { BankAccount } from '../config/bank-accounts';

import type { ExistingClient } from './client-actions';
import type { ClientDifference, ComparableClientField } from './client-existing';
import { HABITUAL_KEYS, type HabitualKey } from './client-habitual';
import { clientDisplayName } from './client-rules';
import type { ClientData } from './client-store';
import { formatClientCountry, formatHabitualValue, HABITUAL_LABELS } from './clients.presenter';

/*
 * Agregar un cliente que ya está guardado (`arcli clientes agregar` en una terminal y Clientes › Agregar del
 * asistente): el guardado y el nuevo lado a lado, solo con lo distinto. La pregunta la hace quien llama.
 */

/** El nombre de cada dato que se compara: los de "Editar" del asistente. */
export const COMPARABLE_FIELD_LABELS: Readonly<Record<ComparableClientField, string>> = {
  alias: 'Alias',
  condicionIva: 'Condición de IVA',
  contacto: 'Persona de contacto',
  cuitPais: 'CUIT del país',
  domicilio: 'Domicilio',
  emails: 'Emails',
  idImpositivo: 'ID impositivo',
  nombre: 'Razón social',
  nombreFantasia: 'Nombre de fantasía',
  notas: 'Notas',
  pais: 'País',
  telefono: 'Teléfono',
  valoresPorDefecto: 'Valores habituales',
};

/** Lo primero que se dice de uno que ya está. */
export function existingClientNotice(existing: Pick<ExistingClient, 'saved'>): string {
  const name = clientDisplayName(existing.saved);

  // "ACME S.A." ya cierra la oración: sin otro punto.
  return `Ese cliente ya está guardado como ${name}${name.endsWith('.') ? '' : '.'}`;
}

/** Los valores habituales en una línea: `Concepto: Servicios · Moneda: Pesos argentinos (ARS)`. */
function formatHabitual(values: ClientData['valoresPorDefecto'], bankAccounts?: readonly BankAccount[]): string {
  const of = (family: 'abc' | 'e') =>
    HABITUAL_KEYS[family].flatMap((key: HabitualKey) => {
      const value = (values?.[family] as Partial<Record<HabitualKey, number | string>> | undefined)?.[key];

      return value === undefined ? [] : [`${HABITUAL_LABELS[key]}: ${formatHabitualValue(key, value, bankAccounts)}`];
    });

  return [...of('abc'), ...of('e')].join(` ${uiSymbol('separator')} `);
}

/** Un dato como se lee, con el país del guardado por su nombre si lo tiene guardado. */
export function formatComparableValue(
  campo: ComparableClientField,
  value: ClientDifference['nuevo'],
  saved: Pick<ClientData, 'extras'> | undefined,
  bankAccounts?: readonly BankAccount[],
): string {
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);

  switch (campo) {
    case 'condicionIva':
      return ivaConditionLabel(value as number);
    case 'cuitPais':
      return formatCuit(text);
    case 'emails':
      return (value as readonly string[]).join(', ');
    case 'pais':
      return (
        formatClientCountry({ extras: saved?.extras, pais: value as number }, (code) => `${code} (código de ARCA)`) ??
        text
      );
    case 'valoresPorDefecto':
      return formatHabitual(value as ClientData['valoresPorDefecto'], bankAccounts);
    case 'alias':
    case 'contacto':
    case 'domicilio':
    case 'idImpositivo':
    case 'nombre':
    case 'nombreFantasia':
    case 'notas':
    case 'telefono':
      return text;
  }
}

/** Una diferencia en celdas: el dato, lo guardado (o que no tenía) y lo nuevo, en `highlight`. */
function differenceCells(existing: ExistingClient, bankAccounts?: readonly BankAccount[]) {
  return existing.differences.map((difference) => ({
    guardado:
      difference.guardado === undefined
        ? colorize('sin cargar', 'muted')
        : formatComparableValue(difference.campo, difference.guardado, existing.saved, bankAccounts),
    label: COMPARABLE_FIELD_LABELS[difference.campo],
    nuevo: colorize(formatComparableValue(difference.campo, difference.nuevo, undefined, bankAccounts), 'highlight'),
  }));
}

/**
 * Lo distinto, para mostrar debajo de "Ese cliente ya está guardado como …": una tabla con el dato, lo guardado y lo
 * nuevo si entra a lo ancho; si no, cada dato con lo guardado y lo nuevo debajo, como una fila partida en líneas.
 */
function differenceLines(
  existing: ExistingClient,
  bankAccounts: readonly BankAccount[] | undefined,
  newLabel: string,
): string[] {
  const cells = differenceCells(existing, bankAccounts);
  const table = formatTableRows(
    ['Dato', 'Guardado', newLabel],
    cells.map((cell) => [cell.label, cell.guardado, cell.nuevo]),
  );
  const width = panelContentWidth('standard');

  if ([table.header, ...table.rows].every((line) => visibleWidth(line) <= width)) {
    return [table.header, ...table.rows];
  }

  return renderKeyValueSections(
    cells.map((cell): KeyValueSection => ({
      rows: [
        ['Guardado', cell.guardado],
        [newLabel, cell.nuevo],
      ],
      title: cell.label,
    })),
    { preset: 'standard' },
  );
}

/**
 * Antes de preguntar si se actualiza uno que ya está: quién es y lo que el nuevo trae distinto del guardado, en un
 * panel de atención (actualizar reemplaza datos). Lo igual no se repite. Sin diferencias, quien llama dice que
 * coinciden en vez de esto.
 */
export function formatExistingClientAsText(
  existing: ExistingClient,
  bankAccounts?: readonly BankAccount[],
  /** De dónde viene lo nuevo: `Padrón de ARCA` en el asistente, que compara con el padrón. */
  newLabel = 'Nuevo',
): string {
  return attentionPanel('Actualizar cliente', [
    existingClientNotice(existing),
    '',
    ...differenceLines(existing, bankAccounts, newLabel),
  ]);
}

/** Cada dato distinto, para "Elegir qué datos actualizar": el nombre y lo nuevo. */
export function existingClientFieldChoices(
  existing: ExistingClient,
  bankAccounts?: readonly BankAccount[],
): ReadonlyArray<{ readonly campo: ComparableClientField; readonly label: string; readonly nuevo: string }> {
  return existing.differences.map((difference) => ({
    campo: difference.campo,
    label: COMPARABLE_FIELD_LABELS[difference.campo],
    nuevo: formatComparableValue(difference.campo, difference.nuevo, undefined, bankAccounts),
  }));
}
