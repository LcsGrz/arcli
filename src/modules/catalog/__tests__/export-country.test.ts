import { describe, expect, it } from 'vitest';

import {
  type ExportCountry,
  exportDestinationCountryChoices,
  resolveExportDestinationCountry,
} from '../export-country';

const COUNTRIES: readonly ExportCountry[] = [
  { code: 200, name: 'Argentina' },
  { code: 203, name: 'Brasil' },
  { code: 212, name: 'Chile' },
];

describe('resolveExportDestinationCountry', () => {
  it('busca por codigo y por nombre', () => {
    expect(resolveExportDestinationCountry('203', COUNTRIES)).toEqual({ code: 203, name: 'Brasil' });
    expect(resolveExportDestinationCountry(' brasil ', COUNTRIES)).toEqual({ code: 203, name: 'Brasil' });
  });

  it('rechaza Argentina: no es un destino de exportacion', () => {
    expect(() => resolveExportDestinationCountry('Argentina', COUNTRIES)).toThrow(/no es un destino de exportación/);
  });

  it('rechaza un pais que no esta en la tabla', () => {
    expect(() => resolveExportDestinationCountry('Marte', COUNTRIES)).toThrow(/no existe en la tabla/);
  });
});

describe('exportDestinationCountryChoices', () => {
  it('trae los destinos que acepta `--pais-destino`: la tabla sin Argentina', () => {
    const countries = [
      { code: 200, name: 'ARGENTINA' },
      { code: 203, name: 'BRASIL' },
      { code: 212, name: 'ESTADOS UNIDOS' },
    ];

    expect(exportDestinationCountryChoices(countries)).toEqual(countries.slice(1));
    expect(() => resolveExportDestinationCountry('200', countries)).toThrow(/Argentina no es un destino/);
  });
});
