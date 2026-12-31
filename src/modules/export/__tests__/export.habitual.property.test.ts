import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { isSameCurrency } from '../../catalog/currency-codes';
import { EXPORT_CREDIT_NOTE_KIND } from '../../catalog/export-kinds';
import { companyClient, foreignClient } from '../../clients/__tests__/client-store.fixtures';
import type { ClientData, StoredClient } from '../../clients/client-store';
import { resolveExportInput } from '../export.input';
import type { ExportFlagInput, ExportJsonInput } from '../export.json-input';
import type { ExportSavedClient } from '../export.saved-client';

/**
 * Los valores habituales de un cliente del exterior en la E: flags > `--cargar` > cliente > lo que completa
 * `ExportService` por defecto, clave por clave (descripción, moneda, tipo, idioma, incoterm y forma de pago).
 */

const NOW = new Date('2026-12-07T15:00:00Z');

function saved(data: ClientData): ExportSavedClient {
  const client: StoredClient = { ...data, createdAt: NOW.toISOString(), id: 'id-1', updatedAt: NOW.toISOString() };

  return { client, from: 'flag', kind: 'saved', ref: 'acme-us' };
}

const maybe = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });
const layer = fc.record({
  codigoMoneda: maybe(fc.constantFrom('DOL', 'EUR', '060')),
  descripcion: maybe(fc.constantFrom('Servicios de software', 'Consultoría')),
  formaPago: maybe(fc.constantFrom('Transferencia', 'Carta de crédito')),
  idioma: maybe(fc.constantFrom(1, 2, 3)),
  incoterm: maybe(fc.constantFrom('FOB', 'CIF', 'EXW')),
  tipoExpo: maybe(fc.constantFrom(1 as const, 2 as const, 4 as const)),
});

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

describe('valores habituales en la E (propiedades)', () => {
  it('cada clave sale del primer nivel que la tiene: flag, archivo, cliente', async () => {
    await fc.assert(
      fc.property(layer, layer, layer, (flags, file, client) => {
        const { input } = resolveExportInput({
          file: defined(file) as ExportJsonInput,
          flags: { cliente: 'acme-us', ...defined(flags) } as ExportFlagInput,
          now: NOW,
          savedClient: saved(foreignClient({ valoresPorDefecto: { e: defined(client) } })),
        });

        expect(input).toMatchObject({
          currencyCode: flags.codigoMoneda ?? file.codigoMoneda ?? client.codigoMoneda,
          description: flags.descripcion ?? file.descripcion ?? client.descripcion,
          exportType: flags.tipoExpo ?? file.tipoExpo ?? client.tipoExpo,
          incoterm: flags.incoterm ?? file.incoterm ?? client.incoterm,
          language: flags.idioma ?? file.idioma ?? client.idioma,
          paymentTerms: flags.formaPago ?? file.formaPago ?? client.formaPago,
        });
      }),
      { numRuns: 300 },
    );
  });
});

describe('la cotización del archivo y la moneda habitual en la E (propiedades)', () => {
  it('la moneda habitual cuenta como un flag: el archivo sin moneda trae la del dólar y con otra no va', async () => {
    await fc.assert(
      fc.property(
        maybe(fc.constantFrom('DOL', 'USD', 'EUR', '060')),
        maybe(fc.constantFrom('DOL', 'EUR')),
        maybe(fc.constantFrom('DOL', '060')),
        (habitual, fileCurrency, flagCurrency) => {
          const { input } = resolveExportInput({
            file: defined({ codigoMoneda: fileCurrency, cotizacionMoneda: 1000 }),
            flags: defined({ cliente: 'acme-us', codigoMoneda: flagCurrency }),
            now: NOW,
            savedClient: saved(
              foreignClient({ valoresPorDefecto: defined({ e: habitual && { codigoMoneda: habitual } }) }),
            ),
          });
          const currency = flagCurrency ?? (fileCurrency === undefined ? habitual : undefined);
          const discarded = currency !== undefined && !isSameCurrency(currency, fileCurrency ?? 'DOL');

          expect(input.currencyCode).toBe(flagCurrency ?? fileCurrency ?? habitual);
          expect(input.exchangeRate).toBe(discarded ? undefined : 1000);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('`fe --cargar f.json --cliente globex` con euros habituales y la cotización sola: va la oficial del euro', () => {
    const { input } = resolveExportInput({
      file: { cotizacionMoneda: 1000 },
      flags: { cliente: 'acme-us' },
      now: NOW,
      savedClient: saved(foreignClient({ valoresPorDefecto: { e: { codigoMoneda: 'EUR' } } })),
    });

    expect(input).toMatchObject({ currencyCode: 'EUR', exchangeRate: undefined });
  });
});

describe('valores habituales en la E: ejemplos', () => {
  const habitual = {
    e: { codigoMoneda: 'EUR', descripcion: 'Consultoría', idioma: 2, incoterm: 'FOB', tipoExpo: 1 as const },
  };

  it('`fe --cliente acme-us` sin nada más usa los habituales', () => {
    const { input } = resolveExportInput({
      flags: { cliente: 'acme-us' },
      now: NOW,
      savedClient: saved(foreignClient({ valoresPorDefecto: habitual })),
    });

    expect(input).toMatchObject({
      currencyCode: 'EUR',
      description: 'Consultoría',
      exportType: 1,
      incoterm: 'FOB',
      language: 2,
    });
  });

  it('con ítems la descripción habitual no va ni avisa', () => {
    const { input, warnings } = resolveExportInput({
      flags: { cliente: 'acme-us', items: [{ cantidad: 1, descripcion: 'Hora', precioUnitario: 10 }] },
      now: NOW,
      savedClient: saved(foreignClient({ valoresPorDefecto: habitual })),
    });

    expect(input.description).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('una nota E sin asociado también los usa', () => {
    const { input } = resolveExportInput({
      flags: { cliente: 'acme-us' },
      now: NOW,
      savedClient: saved(foreignClient({ valoresPorDefecto: habitual })),
      voucherKind: EXPORT_CREDIT_NOTE_KIND,
    });

    expect(input).toMatchObject({ currencyCode: 'EUR', exportType: 1 });
  });

  it('`cliente` como nombre (no guardado) no trae habituales', () => {
    const { input } = resolveExportInput({
      flags: { cliente: 'Otro SA' },
      now: NOW,
      savedClient: { from: 'flag', kind: 'name', ref: 'Otro SA' },
    });

    expect(input).toMatchObject({ currencyCode: undefined, incoterm: undefined, language: undefined });
  });

  it('los de A, B y C de un cliente con documento no van a la E (y el cliente es un error)', () => {
    expect(() =>
      resolveExportInput({
        flags: { cliente: 'loro' },
        now: NOW,
        savedClient: saved(companyClient({ valoresPorDefecto: { abc: { codigoMoneda: 'DOL' } } })),
      }),
    ).toThrow('tiene documento argentino');
  });
});
