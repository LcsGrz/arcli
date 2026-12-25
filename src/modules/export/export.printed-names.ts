import type { ExportGateway } from './export.gateway';
import type {
  ExportCountryCuit,
  ExportCurrency,
  ExportIssuedVoucher,
  ExportPrintedNames,
  ExportSavedDisplay,
  ExportUnit,
  ExportVoucherPayload,
} from './export.types';

/** El nombre de una moneda en la tabla de WSFEX. */
export function findCurrencyName(rows: readonly ExportCurrency[], code: string): string | undefined {
  const wanted = code.trim().toUpperCase();

  return rows.find((entry) => entry.code.trim().toUpperCase() === wanted)?.name;
}

/** El nombre de un CUIT de país, con el tipo de entidad: "POLONIA - Persona Jurídica". */
export function findCountryCuitName(rows: readonly ExportCountryCuit[], cuit: number | undefined): string | undefined {
  return cuit === undefined ? undefined : rows.find((entry) => entry.cuit === cuit)?.countryName;
}

/** Solo las unidades de los ítems: la tabla entera no hace falta. */
function usedUnits(
  names: Readonly<Record<number, string>>,
  codes: readonly number[],
): Readonly<Record<number, string>> | undefined {
  const used = codes.flatMap((code) => (names[code] === undefined ? [] : [[code, names[code]] as const]));

  return used.length > 0 ? Object.fromEntries(used) : undefined;
}

/** Los que se mostraron al emitir, para guardarlos con el comprobante. */
export function printedNamesOf(display: ExportSavedDisplay, payload: ExportVoucherPayload): ExportPrintedNames {
  return {
    associatedDate: display.associatedVoucher?.date,
    country: display.countryName,
    countryCuit: display.countryCuitName,
    currency: display.currencyName,
    units: usedUnits(
      display.unitNames,
      payload.Items.Item.map((item) => item.Pro_umed),
    ),
  };
}

/** Lo que falta de `ExportPrintedNames` para el PDF de este comprobante. */
export function missingPrintedNames(voucher: ExportIssuedVoucher): Array<keyof ExportPrintedNames> {
  const { associatedVoucher, clientCountryCuit, items = [], printedNames: names = {} } = voucher;

  return [
    ...(names.country ? [] : (['country'] as const)),
    ...(names.countryCuit || !clientCountryCuit ? [] : (['countryCuit'] as const)),
    ...(names.currency ? [] : (['currency'] as const)),
    ...(items.every(({ unit }) => names.units?.[unit]) ? [] : (['units'] as const)),
    ...(names.associatedDate || !associatedVoucher ? [] : (['associatedDate'] as const)),
  ];
}

type VoucherReader = Pick<ExportGateway, 'getLastVoucherNumber' | 'getVoucher'>;
type NameReader = Pick<
  ExportGateway,
  'getCurrencies' | 'getDestinationCountries' | 'getDestinationCountryCuits' | 'getUnits'
> &
  VoucherReader;

/**
 * El gateway que, con cada comprobante, trae los nombres que imprime su PDF. Son varias consultas más: solo para el PDF.
 * Una que falla no frena: su nombre queda sin saber (`missingPrintedNames`) y quien arma el PDF lo avisa.
 */
export function withPrintedNames(gateway: NameReader): VoucherReader {
  const orUnknown = <T>(read: Promise<T>): Promise<T | undefined> => read.catch(() => undefined);

  return {
    getLastVoucherNumber: (...args) => gateway.getLastVoucherNumber(...args),
    getVoucher: async (query) => {
      const voucher = await gateway.getVoucher(query);

      if (!voucher) {
        return null;
      }

      const { associatedVoucher, clientCountryCuit, currencyCode, destinationCountry, items = [] } = voucher;
      const [countries = [], countryCuits = [], currencies = [], units = [], associated] = await Promise.all([
        orUnknown(gateway.getDestinationCountries()),
        clientCountryCuit ? orUnknown(gateway.getDestinationCountryCuits()) : undefined,
        orUnknown(gateway.getCurrencies()),
        orUnknown(gateway.getUnits()),
        associatedVoucher ? orUnknown(gateway.getVoucher(associatedVoucher)) : undefined,
      ]);

      return {
        ...voucher,
        printedNames: {
          associatedDate: associated?.date || undefined,
          country: countries.find(({ code }) => code === destinationCountry)?.name,
          countryCuit: findCountryCuitName(countryCuits, clientCountryCuit),
          currency: findCurrencyName(currencies, currencyCode),
          units: usedUnits(
            Object.fromEntries(units.map(({ id, name }: ExportUnit) => [id, name])),
            items.map(({ unit }) => unit),
          ),
        },
      };
    },
  };
}
