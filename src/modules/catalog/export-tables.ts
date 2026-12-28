/** Las tablas de WSFEX de `arcli parametros`: los codigos que van en los flags de la E. */
export const EXPORT_PARAMETER_TABLES = {
  actividades: 'Actividades (exportación)',
  idiomas: 'Idiomas (exportación)',
  incoterms: 'Incoterms (exportación)',
  paises: 'Países de destino (exportación)',
  'tipos-exportacion': 'Tipos de exportación',
  unidades: 'Unidades de medida (exportación)',
} as const;

export type ExportParameterTable = keyof typeof EXPORT_PARAMETER_TABLES;

/** Donde ver los valores de una tabla, para la sugerencia de uno que no existe: sirve en el comando y en el asistente. */
export function exportTableHint(table: ExportParameterTable): string {
  return `La tabla completa: \`arcli parametros ${table}\`.`;
}
