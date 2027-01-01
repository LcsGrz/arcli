# @arcli/pdf

El PDF de los comprobantes electrónicos de ARCA, dibujado con [PDFKit](https://pdfkit.org): sin navegador, sin red y sin plantilla HTML. Dibuja las facturas, las notas de crédito y débito y los recibos A, B y C, sus versiones de Factura de Crédito Electrónica MiPyME (FCE) y la factura de exportación E con sus notas.

Es el que usa [ARCLI](https://arcli.com.ar) para sus PDF. Necesita Node 22.22.1 o posterior.

```sh
npm install @arcli/pdf
```

```js
import { generateInvoicePdf } from '@arcli/pdf';

const pdf = await generateInvoicePdf(data, { copies: ['ORIGINAL', 'DUPLICADO'], footerText: 'Pie' });
```

`data` es un `InvoicePdfData`: la forma de `@arcasdk/pdf` 0.2.x más lo que ese paquete no traía (tributos, FCE, moneda y período asociado) y sin lo que no se imprime (`importeIva`, `cbteHasta`, la base de cada alícuota y el CUIT de los comprobantes asociados). Va en texto plano, sin escapar HTML.

## IVA, tributos y período asociado

- **IVA:** la A imprime una línea por alícuota, que se reconoce por `iva[].id`, el código de ARCA (3 es 0 %, 4 es 10,5 %, 5 es 21 %, 6 es 27 %, 8 es 5 % y 9 es 2,5 %). Una con otro código sale igual, con su `descripcion` y su importe.
- **Tributos:** un tributo que vino en los datos de una A, una B o una C sale siempre, aunque `texts.taxes.rows` no lo nombre. Sin `importeTributos`, el total es la suma de `tributos`. En la C el cuadro solo aparece si hay tributos, e `importeNetoGravado` es el subtotal sin ellos.
- **Período asociado:** una nota que ajusta un período, y no un comprobante, lo lleva en `periodoAsociado` y sale como "Período asociado: 01/10/2026 al 31/10/2026":

```js
{ cbteTipo: 13, periodoAsociado: { desde: '20261001', hasta: '20261031' } }
```

## Precio unitario y recibos

- **Precio unitario:** la A lo imprime con los decimales que trae, de 2 a 6 (`9.917356` sale "$ 9,917356"), para que cantidad por precio dé el subtotal. La B y la C, con 2; la E, con 6.
- **Recibos** (tipos 4, 9, 15 y 54): no llevan tabla. Dicen "Recibí(mos) la suma de …" y el concepto, que son las descripciones de los ítems. Con `conceptoDetallado: true`, el concepto lleva un renglón por ítem con su cantidad, su precio y su total.

## Leyenda junto a la letra

`leyendaLetra` sale debajo de la letra y del código, en la cabecera. Es la que pide la RG 5762/2025 en los A con pago en CBU informada (art. 21) y en los sujetos a retención (art. 10):

```js
{ cbteLetra: 'A', cbteTipo: 1, leyendaLetra: 'PAGO EN CBU INFORMADA' }
{ cbteLetra: 'A', cbteTipo: 51, leyendaLetra: 'OPERACIÓN SUJETA A RETENCIÓN' }
```

El paquete no puede saber si corresponde y ARCA no lo informa: la dibuja si viene, con cualquier letra. Mandala solo en los A.

## Cuenta para cobrar

`cuentaPago` dice a dónde transferir, en un recuadro propio arriba del detalle, "Para pagar por transferencia", lejos del QR y del CAE:

```js
{ cuentaPago: { alias: 'mi.alias.cbu', cbu: '0110599520000012345678', nombre: 'Banco Nación' } }
```

Es opcional, igual que `alias` y `nombre`, y sin él no cambia nada. No es un dato fiscal: el CBU que ARCA recibe en una FCE va en `fce`. El paquete no deduce si corresponde: no lo mandes en una nota de crédito ni en un recibo. Los textos del recuadro se cambian con `texts.paymentAccount` del tema.

## Transparencia fiscal y otras leyendas

`transparenciaFiscal` dibuja el recuadro del Régimen de Transparencia Fiscal al Consumidor (RG 5614, Ley 27.743) debajo de los totales, con un renglón por importe. `leyendas` son textos que salen debajo del CAE tal cual vienen, uno por renglón; `observaciones` sale después, con "Observaciones:" adelante:

```js
{
  transparenciaFiscal: { ivaContenido: 2100, otrosImpuestosNacionalesIndirectos: 0 },
  leyendas: ['Una leyenda obligatoria'],
  observaciones: 'Entregar por la tarde.',
}
```

Los tres son opcionales. El paquete no deduce a qué comprobantes les toca cada leyenda: las dibuja si vienen.

## Moneda

`moneda` es el código de ARCA. Los pesos salen con `$`, el dólar (`DOL` y `002`) con `US$` y las demás con su código ISO: `EUR 15.000,00`.

El paquete conoce solo las más usadas (euro, real, peso uruguayo, chileno y boliviano, guaraní y libra). De cualquier otra, mandá también `monedaIso` y `monedaNombre`; sin eso, sale el código de ARCA tal como vino, nunca `$`:

```js
{ moneda: '009', monedaIso: 'CHF', monedaNombre: 'Francos suizos' }
```

## Tema

`options.theme` cambia colores, fuentes, medidas y textos sobre `DEFAULT_THEME`, parte por parte. La letra y su leyenda, el código del comprobante, el CAE, el QR y las leyendas no dependen del tema.

`resolveTheme` y `generateInvoicePdf` rechazan con un error el tema que deja datos ilegibles:

- los colores van en hexadecimal y los de texto necesitan un contraste de 4,5 o más con su fondo (WCAG 2, nivel AA);
- cada cuerpo de letra va de 6 puntos a una vez y media el del tema por defecto;
- el interlineado, los márgenes y los grosores tienen un rango;
- `texts.conversion` tiene que incluir `{cotizacion}`.

## Qué más hace

- **QR:** la misma dirección y los mismos datos que `@arcasdk/pdf` (RG 4892/2020, versión 1 del JSON), dibujado como vector.
- **Saltos de página:** el detalle se corta entre ítems y repite su encabezado. Un ítem más alto que una página sigue en la siguiente, con los importes una sola vez. Los totales, el QR y el CAE van juntos al pie de la última.
- **Fuente:** Arimo (la métrica de Arial, licencia OFL-1.1), incrustada con solo los caracteres usados. Cubre latín, griego, cirílico y hebreo. Lo que no tiene (chino, japonés, árabe, emojis) sale como un recuadro `□`; para esos nombres, pasá otra fuente en `theme.fonts`.

`findMissingCharacters(data, { theme })` dice qué caracteres van a salir como un recuadro y en qué dato, para avisarlo:

```js
findMissingCharacters(data); // [{ characters: '株式', field: 'receptor.razonSocial' }]
```

## Desarrollo

Es un workspace de Bun del repo de ARCLI: `bun install` en la raíz instala sus dependencias, `bun run typecheck`, `bun run lint` y `bun run test` lo incluyen, y `bun run build` lo compila antes que ARCLI.

```sh
bun run build                              # dist/ con los tipos
bun run test                               # sus pruebas, con el vitest de la raíz
bun run ejemplo salida.pdf                 # una factura C de ejemplo, con tiempos
UPDATE_GOLDEN=1 bun run test               # regenera los golden; revisá el diff
```
