import type { ExportGateway } from '../modules/export/export.gateway';

/** Los países de destino por código, para nombrarlos en el detalle de la E. */
export type ExportCountryNames = ReadonlyMap<number, string>;

/**
 * La tabla de países de WSFEX (`FEXGetPARAM_DST_pais`), la misma que nombra el destino en la vista previa al emitir, para
 * el detalle de `consultar` y del asistente. Es solo para mostrar: si ARCA no contesta, el detalle sale con el código y
 * esta consulta no falla ni avisa.
 */
export async function readExportCountryNames(
  gateway: Pick<ExportGateway, 'getDestinationCountries'>,
): Promise<ExportCountryNames> {
  try {
    const countries = await gateway.getDestinationCountries();

    return new Map(countries.map((country) => [country.code, country.name]));
  } catch {
    return new Map();
  }
}
