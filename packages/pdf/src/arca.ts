/**
 * Lo que el comprobante tiene que mostrar siempre (RG 1415 y RG 4291 para la letra, el código y el CAE; RG 4892/2020
 * para el QR; RG 5762/2025, art. 21, para la leyenda junto a la letra; RG 5614 para la transparencia fiscal; las demás
 * las manda quien llama, en `leyendas`).
 * Medidas y color fijos, en puntos: no dependen del tema, así un tema no lo puede achicar ni pintar del color del fondo.
 */
export const ARCA_MARKS = {
  /** Las leyendas obligatorias (transparencia fiscal, monotributo, IVA de exportación) y las observaciones. */
  legends: { color: '#333333', size: 6.5 },
  /** Recuadro de la letra y el código del comprobante debajo. */
  letter: { box: 34.5, codeSize: 7, size: 28 },
  /** La leyenda debajo del código (`leyendaLetra`) y el ancho de la columna de la letra cuando la lleva. */
  letterLegend: { column: 60, size: 7 },
  /** Lado del QR. */
  qr: 48.75,
  /** "CAE N°" y "Fecha de Vto. de CAE". */
  cae: { size: 8.5 },
  /** El recuadro de `transparenciaFiscal`: los textos son los de la RG 5614 (Ley 27.743). */
  transparency: {
    iva: 'IVA Contenido:',
    otherTaxes: 'Otros Impuestos Nacionales Indirectos:',
    title: 'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)',
  },
  color: '#000000',
} as const;
