import { InputValidationError } from '../../lib/errors/app-error';
import { requireText } from '../../lib/text/require-text';
import { normalizeSearchText, searchWords } from '../../lib/text/search';

import { EXPORT_VOUCHER_KIND } from './export-kinds';

/**
 * El código de Argentina en la tabla de países de ARCA (DST_pais): no es un destino ni un país del exterior.
 */
export const ARGENTINA_COUNTRY_CODE = 200;

export interface ExportCountry {
  readonly code: number;
  readonly name: string;
}

/**
 * El pais se puede escribir por codigo (`203`) o por nombre (`Brasil`). Se valida contra la tabla de ARCA y
 * se rechaza Argentina: WSFEX es solo para exportaciones.
 */
export function resolveExportDestinationCountry(
  value: string | undefined,
  countries: readonly ExportCountry[],
): ExportCountry {
  const trimmed = requireText(value, 'el país de destino', '`--pais-destino`');
  const numeric = /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
  const country = numeric
    ? countries.find((entry) => entry.code === numeric)
    : countries.find((entry) => entry.name.trim().toLowerCase() === trimmed.toLowerCase());

  if (!country) {
    throw new InputValidationError(
      `El país de destino "${trimmed}" no existe en la tabla de ARCA. Usá el código o el nombre que informa ARCA.`,
      undefined,
      countriesHint(trimmed, countries),
    );
  }

  // Propia: WSFEX v3.1.0 no tiene ese control y ARCA testing aprueba una E con destino 200 (TEST-8).
  if (country.code === ARGENTINA_COUNTRY_CODE) {
    throw new InputValidationError(
      'Argentina no es un destino de exportación: usá `arcli factura a` o `arcli factura b`.',
    );
  }

  return country;
}

const MAX_SIMILAR_COUNTRIES = 5;

/** Donde ver los paises, que no tienen comando: los que contienen lo escrito y el asistente. Sin tabla, nada. */
function countriesHint(value: string, countries: readonly ExportCountry[]): string | undefined {
  if (countries.length === 0) {
    return undefined;
  }

  const words = searchWords(value);
  const similar = exportDestinationCountryChoices(countries)
    .filter(({ name }) => words.every((word) => normalizeSearchText(name).includes(word)))
    .slice(0, MAX_SIMILAR_COUNTRIES)
    .map(({ code, name }) => `${name.trim()} (${code})`);
  const everywhere = `Están todos en el asistente: \`arcli\` > "Emitir factura" > "${EXPORT_VOUCHER_KIND.displayName}".`;

  return similar.length > 0 ? `Parecidos: ${similar.join(', ')}. ${everywhere}` : everywhere;
}

/** Los destinos que acepta `--pais-destino` (`resolveExportDestinationCountry`): la tabla de ARCA sin Argentina. */
export function exportDestinationCountryChoices(countries: readonly ExportCountry[]): ExportCountry[] {
  return countries.filter((country) => country.code !== ARGENTINA_COUNTRY_CODE);
}
