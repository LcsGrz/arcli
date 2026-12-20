# @arcli/pdf (prueba)

El PDF de los comprobantes electrónicos de ARCA, dibujado con [PDFKit](https://pdfkit.org): sin navegador, sin red y
sin plantilla HTML. Recibe los mismos datos que `@arcasdk/pdf` 0.2.x (`InvoicePdfData` e `InvoicePdfOptions`) e imita
su diseño.

**Estado:** prueba. Solo dibuja comprobantes C. No se publica ni lo usa ARCLI todavía.

```js
import { generateInvoicePdf } from '@arcli/pdf';

const pdf = await generateInvoicePdf(data, { copies: ['ORIGINAL', 'DUPLICADO'], footerText: 'Pie' });
```

- **QR:** la misma dirección y los mismos datos que arma `@arcasdk/pdf` (RG 4892/2020, versión 1 del JSON), dibujado
  como vector.
- **Saltos de página:** el detalle se corta entre renglones y repite su encabezado; los totales, el QR y el CAE van
  juntos al pie de la última página.
- **Fuentes:** sin `fonts`, las estándar del PDF (Helvetica, sin incrustar). Con `fonts` (rutas o `Buffer` de TTF, OTF
  o WOFF) se incrustan, solo con los caracteres usados.

## Desarrollo

Es un workspace de bun del repo de ARCLI: `bun install` en la raíz instala sus dependencias, `bun run typecheck`,
`bun run lint` y `bun run test` lo incluyen, y `bun run build` lo compila antes que ARCLI.

```sh
bun run build                              # dist/ con los tipos
bun run test                               # sus pruebas, con el vitest de la raíz
bun run ejemplo salida.pdf                 # una factura C de ejemplo, con tiempos
```
