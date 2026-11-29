import { describe, expect, it } from 'vitest';

import {
  exportOptionals,
  type ExportOptionalsContext,
  type ExportOptionKey,
  type ExportOptions,
  isCountryCuitMissing,
} from '../export-optionals';
import { composeOptionals } from '../optional-compose';
import type { WizardStep } from '../wizard';

/** Una pregunta por opcional que responde `answer`: alcanza para componer sin `prompts`. */
const answering = (name: string, answer: ExportOptions = {}): (() => Array<WizardStep<ExportOptions>>) => {
  return () => [{ name, run: async () => answer }];
};

/** El catalogo, armado en cada test (no al cargar el archivo): asi Stryker ve sus mutantes. */
const catalog = () =>
  exportOptionals({
    'cuit-pais': answering('cuit-pais'),
    fecha: answering('fecha'),
    idioma: answering('idioma'),
    incoterm: answering('incoterm'),
    observaciones: answering('observaciones'),
  });

const US = { code: 212, name: 'ESTADOS UNIDOS' };
const ATLANTIDA = { code: 999, name: 'ATLANTIDA' };
const COUNTRY_CUITS = [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }];

function context(overrides: Partial<ExportOptionalsContext> = {}): ExportOptionalsContext {
  return {
    currencyCode: 'DOL',
    defaultLanguage: 'Español',
    exportType: 2,
    languageNames: new Map([[2, 'Inglés']]),
    languages: async () => [],
    rules: { context: () => ({ today: '20261118' }), draft: (patch) => patch },
    ...overrides,
  };
}

const offered = (current: ExportOptionalsContext): ExportOptionKey[] =>
  catalog()
    .filter((option) => option.available(current))
    .map((option) => option.key);

const describeOf = (key: ExportOptionKey, current: ExportOptions, at = context()): string =>
  catalog()
    .find((option) => option.key === key)!
    .describe(current, at);

describe('exportOptionals', () => {
  it('ofrece el CUIT del país y el incoterm solo cuando el contexto los tiene, en orden; la cotización (NAV-9) y los ítems (NAV-10) son pasos propios', () => {
    expect(offered(context())).toEqual(['fecha', 'idioma', 'observaciones']);
    expect(
      offered(
        context({
          countryCuit: { country: US, countryCuits: COUNTRY_CUITS },
          incoterm: { code: 'FOB' },
        }),
      ),
    ).toEqual(['fecha', 'idioma', 'cuit-pais', 'observaciones', 'incoterm']);
  });

  it('describe lo aplicado y, sin nada, lo que va por defecto', () => {
    const withIncoterm = context({ incoterm: { code: 'FOB', description: 'Free' } });

    expect(Object.fromEntries(catalog().map((option) => [option.key, option.describe({}, withIncoterm)]))).toEqual({
      'cuit-pais': 'el de la tabla de ARCA',
      fecha: 'hoy',
      idioma: 'Español',
      incoterm: 'Free',
      observaciones: 'sin observaciones',
    });
    expect(describeOf('incoterm', {}, context({ incoterm: { code: 'FOB' } }))).toBe('FOB');
    expect(describeOf('idioma', { language: 2 })).toBe('Inglés');
    expect(describeOf('idioma', { language: 3 })).toBe('3');
    expect(describeOf('fecha', { voucherDate: '17/11/2026' })).toBe('17/11/2026');
    expect(describeOf('cuit-pais', { clientCountryCuit: 55000002118 })).toBe('55-00000211-8');
    expect(describeOf('observaciones', { observations: 'a' })).toBe('con observaciones');
    expect(describeOf('observaciones', { commercialObservations: 'b' })).toBe('con comerciales');
    expect(describeOf('observaciones', { commercialObservations: 'b', observations: 'a' })).toBe(
      'con observaciones y comerciales',
    );
  });

  // #9 de la auditoria del 19/11: sin CUIT publicado ni escrito, la E va solo con el ID impositivo.
  it('"CUIT del país" sin CUIT de ARCA dice que va el ID impositivo', () => {
    const missing = context({ countryCuit: { country: ATLANTIDA, countryCuits: COUNTRY_CUITS } });

    expect(isCountryCuitMissing({ country: ATLANTIDA, countryCuits: COUNTRY_CUITS })).toBe(true);
    expect(describeOf('cuit-pais', {}, missing)).toBe('sin CUIT (va el ID impositivo)');
    expect(describeOf('cuit-pais', { clientCountryCuit: 55000002126 }, missing)).toBe('55-00000212-6');
    expect(describeOf('cuit-pais', {}, context({ countryCuit: { country: US, countryCuits: COUNTRY_CUITS } }))).toBe(
      'el de la tabla de ARCA',
    );
  });

  it('lo copiado en "Repetir" (idioma, CUIT del país e incoterm) sigue a la factura; en la nota, solo el incoterm sigue al asociado', () => {
    const keys = (overrides: Partial<ExportOptionalsContext>) =>
      Object.fromEntries(
        catalog()
          .filter((option) => option.resetWhen)
          .map((option) => [option.key, option.resetWhen?.(context(overrides))]),
      );

    expect(keys({ copiedFrom: '3:7' })).toEqual({
      'cuit-pais': '3:7|',
      idioma: '3:7',
      incoterm: '3:7||',
    });
    expect(keys({ associated: '21:3:7' })).toEqual({
      'cuit-pais': '|',
      idioma: '',
      incoterm: '|21:3:7|',
    });
  });

  // TUI-29 PR 3 (D-E2 y D-E3): al editar el destino o el incoterm de la factura, el CUIT del país y la descripción
  // escritos para el anterior se olvidan.
  it('el CUIT del país sigue al destino y la descripción del incoterm, a su código', () => {
    const keyOf = (key: ExportOptionKey, overrides: Partial<ExportOptionalsContext>) =>
      catalog()
        .find((option) => option.key === key)
        ?.resetWhen?.(context(overrides));

    expect(keyOf('cuit-pais', { countryCuit: { country: US, countryCuits: COUNTRY_CUITS } })).toBe('|212');
    expect(keyOf('cuit-pais', { countryCuit: { country: ATLANTIDA, countryCuits: COUNTRY_CUITS } })).toBe('|999');
    expect(keyOf('incoterm', { incoterm: { code: 'FOB' } })).toBe('||FOB');
    expect(keyOf('incoterm', { incoterm: { code: 'EXW' } })).toBe('||EXW');
  });

  // REV-67: lo desmarcado vuelve a lo inicial (en "Repetir", lo copiado).
  it('lo desmarcado vuelve a lo inicial, y lo que no se ofrece también', () => {
    const initial: ExportOptions = { incotermDescription: 'Copiada', language: 3 };
    const answers = new Map<string, Partial<ExportOptions>>([
      ['fecha', { voucherDate: '17/11/2026' }],
      ['idioma', { language: 2 }],
      ['incoterm', { incotermDescription: 'Otra' }],
    ]);
    const current = context({ incoterm: { code: 'FOB' } });

    expect(composeOptionals(initial, ['idioma'], catalog(), current, answers)).toEqual({
      ...initial,
      language: 2,
    });
    expect(composeOptionals(initial, [], catalog(), current, answers)).toEqual(initial);
    // Sin incoterm en el contexto (por ejemplo, se cambió a servicios), queda como al inicio.
    expect(composeOptionals(initial, ['incoterm', 'fecha'], catalog(), context(), answers)).toEqual({
      ...initial,
      voucherDate: '17/11/2026',
    });
  });
});
