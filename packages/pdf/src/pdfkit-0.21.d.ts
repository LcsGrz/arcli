// Lo que PDFKit 0.21 tiene y @types/pdfkit 0.17 todavía no declara.
declare namespace PDFKit.Mixins {
  interface CellStyle {
    /** Fuente de la celda: una de las estándar ("Helvetica-Bold") o una registrada. */
    font?: { family?: string; size?: number; src?: Buffer | string };
  }

  interface TableOptions {
    /** Renglones del principio que se repiten arriba de cada página nueva. */
    headerRows?: number;
  }

  interface PDFImage {
    /** Abre una imagen (ruta, Buffer o data URL) para conocer su tamaño antes de dibujarla. */
    openImage(src: Buffer | string): { readonly height: number; readonly width: number };
  }
}
