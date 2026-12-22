import { describe, expect, it, vi } from 'vitest';

import { typedText, VALID, type Value, withoutSubject } from './input-parity.fixture';
import { type Entry, inputRules, type Rule } from './input-parity.rules';
import { useOnePathFixture } from './one-path.fixture';

/**
 * Una regla de entrada, un motivo: el mismo valor inválido por un flag, por el JSON de `--cargar`, por la pregunta del
 * asistente y, si la clave existe, por `config establecer`. Cada tabla da el motivo una sola vez, así que cambiarlo en
 * una sola entrada hace fallar las otras.
 *
 * Puede variar lo que nombra el dato (`--monto`, `montoTotal`, "El monto") y la ayuda que sigue al motivo ("Por ejemplo
 * …", "En PowerShell …"). El motivo, no.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);

const RULES = inputRules(useOnePathFixture());

interface Cell {
  readonly entry: Entry;
  readonly hoy: string | undefined;
  readonly motivo: string;
  readonly rule: Rule;
  readonly title: string;
  readonly value: Value;
}

function cellsOf(rule: Rule): Cell[] {
  return rule.rows.flatMap(({ hoy, motivo, value }) =>
    (Object.keys(rule.entries) as Entry[])
      .filter((entry) => entry !== 'json' || rule.jsonText || typeof value === 'number')
      .map((entry) => ({
        entry,
        hoy: hoy?.[entry],
        motivo,
        rule,
        title: `${JSON.stringify(value)} por ${entry}`,
        value,
      })),
  );
}

function messageOf({ entry, rule, value }: Cell): Promise<string> {
  const through = rule.entries[entry];

  if (!through) {
    throw new Error(`La regla no tiene la entrada ${entry}`);
  }

  return through(typedText(value), value);
}

function expectReason(message: string, { motivo, rule }: Cell): void {
  // Lo que sigue al motivo es ayuda de cada entrada: se compara hasta donde llega.
  expect(withoutSubject(message, rule.subject).slice(0, motivo.length)).toBe(motivo);
}

describe.each(Object.entries(RULES))('%s', (_name, rule) => {
  const cells = cellsOf(rule);
  const pending = cells.filter(({ hoy }) => hoy !== undefined);

  it.each(cells.filter(({ hoy }) => hoy === undefined))('$title da el motivo de la regla', async (cell) => {
    expectReason(await messageOf(cell), cell);
  });

  if (pending.length > 0) {
    // Tests primero: pasa a it() al implementarlo. Para eso, borrá la entrada de `hoy` en la fila.
    it.fails.each(pending)('$title da el motivo de la regla', async (cell) => {
      // Un error del guion no cuenta como la falla esperada.
      const message = await messageOf(cell).catch(String);

      // Con otro texto que el de hoy no hay aserción que falle: `it.fails` avisa que la fila quedó vieja.
      if (message === cell.hoy) {
        expectReason(message, cell);
      }
    });
  }
});

type Verdict = 'acepta' | 'rechaza';

interface AcceptanceRow {
  readonly dato: string;
  readonly hoy: Partial<Record<Entry, Verdict>>;
  readonly rule: string;
  readonly value: Value;
}

const ACCEPTS: Verdict = 'acepta';
const REJECTS: Verdict = 'rechaza';

async function verdictsOf({ hoy, rule, value }: AcceptanceRow): Promise<Partial<Record<Entry, Verdict>>> {
  const verdicts: Partial<Record<Entry, Verdict>> = {};

  for (const entry of Object.keys(hoy) as Entry[]) {
    const through = RULES[rule]?.entries[entry];

    if (!through) {
      throw new Error(`"${rule}" no tiene la entrada ${entry}`);
    }

    verdicts[entry] = (await through(typedText(value), value)) === VALID ? ACCEPTS : REJECTS;
  }

  return verdicts;
}

/** Un valor que vale o no vale en todas las entradas: la pregunta del asistente rechaza lo mismo que los comandos. */
const SAME_ACCEPTANCE: readonly AcceptanceRow[] = [
  {
    dato: 'una cantidad con más de 6 decimales',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'monto: la cantidad de un ítem (E)',
    value: 1.1234567,
  },
  {
    dato: 'un precio con más de 6 decimales',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'monto: el precio de un ítem (E)',
    value: 1.1234567,
  },
  {
    dato: 'una cotización de la E con más de 6 decimales',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'cotización (E)',
    value: 1200.1234567,
  },
  {
    dato: 'una cotización 1 en una E en dólares',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'cotización (E)',
    value: 1,
  },
  {
    dato: 'un total de más de 13 enteros',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'monto: el total (A, B, C)',
    value: 10_000_000_000_000,
  },
  {
    dato: 'una alícuota con un monto de más de 13 enteros',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'monto: el de cada alícuota (A, B)',
    value: 10_000_000_000_000,
  },
  {
    dato: 'un punto de venta de la E mayor a 99998',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'entero: el punto de venta (E)',
    value: 99_999,
  },
  {
    dato: 'un número de comprobante asociado de más de 8 dígitos',
    hoy: { asistente: REJECTS, flag: REJECTS, json: REJECTS },
    rule: 'entero: el número del comprobante asociado',
    value: 100_000_000,
  },
  ...['DNI del receptor', 'DNI del receptor al constatar'].flatMap((rule) => [
    ...['30.111.222', '30-111-222', '30 111 222', '05123456', '05.123.456'].map((value): AcceptanceRow => ({
      dato: `${rule}: ${value}`,
      hoy: { asistente: ACCEPTS, flag: ACCEPTS },
      rule,
      value,
    })),
    ...['030111222', '0.30.111.222'].map((value): AcceptanceRow => ({
      dato: `${rule}: ${value}, con un cero de más`,
      hoy: { asistente: REJECTS, flag: REJECTS },
      rule,
      value,
    })),
  ]),
];

describe('un valor vale o no vale en todas las entradas', () => {
  it.each(SAME_ACCEPTANCE)('$dato', async (row) => {
    expect(await verdictsOf(row)).toEqual(row.hoy);
  });
});

/** Un valor que una entrada acepta y otra no. Cuál tiene razón lo decide quien mantiene el proyecto, no el test. */
const DIFFERENT_ACCEPTANCE: readonly AcceptanceRow[] = [
  {
    dato: 'un punto de venta mayor a 99998',
    hoy: { asistente: REJECTS, config: ACCEPTS, flag: REJECTS, json: REJECTS },
    rule: 'entero: el punto de venta (A, B, C)',
    value: 99_999,
  },
];

describe('un valor que una entrada acepta y otra rechaza', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(DIFFERENT_ACCEPTANCE)('$dato vale o no vale en todas', async (row) => {
    // Un error del guion no cuenta como la falla esperada.
    const verdicts = await verdictsOf(row).catch(() => ({}));

    // Con otras respuestas que las de hoy no hay aserción que falle: `it.fails` avisa que la fila quedó vieja.
    if (JSON.stringify(verdicts) === JSON.stringify(row.hoy)) {
      expect(new Set(Object.values(verdicts)).size).toBe(1);
    }
  });
});

describe('las diferencias a propósito', () => {
  it.each<AcceptanceRow>([
    {
      dato: 'el importe exento en 0, que en un JSON generado es "no hay"',
      hoy: { asistente: REJECTS, flag: REJECTS, json: ACCEPTS },
      rule: 'monto: el importe exento (A, B)',
      value: 0,
    },
    {
      dato: '`mes-actual`, solo en desde y hasta de los comandos',
      hoy: { asistente: REJECTS, flag: ACCEPTS, json: ACCEPTS },
      rule: 'fecha desde del servicio (A, B, C)',
      value: 'mes-actual',
    },
    {
      dato: 'un monto con formato argentino, que en el JSON es un número',
      hoy: { asistente: ACCEPTS, flag: ACCEPTS, json: REJECTS },
      rule: 'monto: el total (A, B, C)',
      value: '1.500,50',
    },
    {
      dato: 'un CUIT con guiones, que en el JSON es un número',
      hoy: { asistente: ACCEPTS, flag: ACCEPTS, json: REJECTS },
      rule: 'CUIT del receptor',
      value: '30-70996581-2',
    },
    ...(['fecha del comprobante (A, B, C)', 'fecha del comprobante (E)'] as const).map((rule): AcceptanceRow => ({
      dato: `una ${rule} vacía, que en los comandos es la de hoy con un aviso hasta la 3.0.0`,
      hoy: { asistente: REJECTS, flag: ACCEPTS, json: ACCEPTS },
      rule,
      value: '',
    })),
  ])('$dato', async (row) => {
    expect(await verdictsOf(row)).toEqual(row.hoy);
  });

  it.each([
    ['monto: el total (A, B, C)', 'montoTotal'],
    ['monto: el precio de un ítem (E)', 'items[0].precioUnitario'],
    ['entero: el punto de venta (E)', 'puntoVenta'],
  ])('%s: un texto en el JSON dice que va un número, con la clave', async (rule, key) => {
    expect(await RULES[rule]?.entries.json?.('1500', '1500')).toBe(
      `En el JSON de \`--cargar\`: "${key}" tiene que ser un número y llegó el texto "1500". Escribilo sin comillas.`,
    );
  });
});
