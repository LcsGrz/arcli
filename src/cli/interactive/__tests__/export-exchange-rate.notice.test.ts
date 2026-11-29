import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BILLS_EXPORT_TYPE, type ExportType, SERVICES_EXPORT_TYPE } from '../../../modules/export/export.types';
import { fieldLens } from '../../../modules/interactive/steps/lens';
import { stripAnsi } from '../../../ui';
import { exportExchangeRateStep } from '../steps/export';

import { withoutTerminal } from './screens';
import { EXPORT_EURO_QUOTATION_RATE, EXPORT_QUOTATION_RATE } from './screens.fixtures';

/*
 * TUI-29 PR 3, criterio 9: el aviso de la cotizacion que exige ARCA (`skipNotice` de la cotizacion de la E). Fuera de
 * "No, editar datos" sale siempre que la cotizacion es fija; al editar (`{ before }`, el estado que llego a
 * "¿Emitimos?"), solo si cambio el tipo de cotizacion fija (servicios o la misma moneda) o la moneda. Lo que se mira es
 * lo que sale en la terminal.
 */

interface State {
  readonly currencyCode: string;
  readonly exchangeRate?: number;
  readonly exportType: ExportType;
  readonly sameCurrency?: boolean;
}

const step = exportExchangeRateStep<State>({
  dependsOn: [],
  exchangeRate: fieldLens('exchangeRate'),
  rules: () => {
    throw new Error('El aviso no valida la cotizacion.');
  },
  suggestion: async (state) => ({
    rate: state.currencyCode === 'DOL' ? EXPORT_QUOTATION_RATE : EXPORT_EURO_QUOTATION_RATE,
    source: 'arca',
  }),
  voucher: (state) => state,
});

/**
 * `skipNotice` con el contexto de la firma nueva (`{ before }` al editar, `{}` fuera). Hasta implementarlo la firma es
 * `(state)` y el contexto no se usa.
 */
const skipNotice = step.skipNotice as unknown as (state: State, context: { readonly before?: State }) => Promise<void>;

/** Los avisos "Cotización: …" que escribio `skipNotice`, sin color ni saltos de linea. */
async function noticesOf(state: State, context: { readonly before?: State }): Promise<string[]> {
  const printed: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    printed.push(String(chunk));

    return true;
  });

  try {
    await skipNotice(state, context);
  } finally {
    write.mockRestore();
  }

  return stripAnsi(printed.join('')).match(/Cotización: [\d.,]+ por [A-Z]{3}/g) ?? [];
}

const servicesInDollars: State = { currencyCode: 'DOL', exportType: SERVICES_EXPORT_TYPE, sameCurrency: true };

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('el aviso de la cotización fija de la E (TUI-29 PR 3, criterio 9)', () => {
  it('fuera de la edición, sale con la cotización y la moneda', async () => {
    expect(await noticesOf(servicesInDollars, {})).toEqual(['Cotización: 1.174,60 por USD']);
  });

  // Tests primero (TUI-29): pasa a it() al implementarlo.
  it.fails(
    'al editar, con el mismo tipo de cotización fija y la misma moneda, no se repite aunque cambie cómo te pagan',
    async () => {
      expect(await noticesOf({ ...servicesInDollars, sameCurrency: false }, { before: servicesInDollars })).toEqual([]);
    },
  );

  it('al editar, con otra moneda, sale de nuevo con la nueva', async () => {
    expect(await noticesOf({ ...servicesInDollars, currencyCode: '060' }, { before: servicesInDollars })).toEqual([
      'Cotización: 1.350,25 por EUR',
    ]);
  });

  it('al editar, de servicios a bienes cobrados en la misma moneda (otro tipo de cotización fija), sale de nuevo', async () => {
    expect(
      await noticesOf({ ...servicesInDollars, exportType: BILLS_EXPORT_TYPE }, { before: servicesInDollars }),
    ).toEqual(['Cotización: 1.174,60 por USD']);
  });

  it('al editar, de una cotización que se preguntaba a una fija, sale', async () => {
    const before: State = { ...servicesInDollars, exportType: BILLS_EXPORT_TYPE, sameCurrency: false };

    expect(await noticesOf({ ...before, sameCurrency: true }, { before })).toEqual(['Cotización: 1.174,60 por USD']);
  });

  it('sin cotización fija (bienes cobrados en pesos), no sale aunque antes lo fuera', async () => {
    expect(
      await noticesOf(
        { ...servicesInDollars, exportType: BILLS_EXPORT_TYPE, sameCurrency: false },
        { before: servicesInDollars },
      ),
    ).toEqual([]);
  });
});
