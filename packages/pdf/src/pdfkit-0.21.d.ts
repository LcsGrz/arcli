// Lo que PDFKit 0.21 tiene y @types/pdfkit 0.17 todavía no declara.
declare namespace PDFKit.Mixins {
  interface PDFImage {
    /** Abre una imagen (ruta, Buffer o data URL) para conocer su tamaño antes de dibujarla. */
    openImage(src: Buffer | string): { readonly height: number; readonly width: number };
  }
}
