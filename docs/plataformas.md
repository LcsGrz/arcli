[← Documentación](README.md)

# Facturar si trabajás con plataformas

Para quien reparte o maneja con PedidosYa, Cabify, Uber, DiDi o Rappi y es monotributista: a quién se le factura, qué factura va y cada cuánto, según lo que publica cada una. ARCLI no tiene relación con ninguna de estas empresas.

> [!IMPORTANT]
> Leímos las fuentes el 31/12/2026 y pueden cambiar. Si te llega un mail o un resumen con otros datos, valen esos. Ante la duda, preguntale a un contador.

## Qué dice cada plataforma

| Plataforma                  | A quién le facturás                                                  | Cada cuánto                                 | Qué importe                            |
| --------------------------- | -------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------- |
| [PedidosYa](#pedidosya)     | A la empresa, con los datos del mail semanal                         | Todas las semanas, antes del martes         | El del mail que llega el viernes       |
| [Cabify](#cabify)           | A Cabify, con el CUIT que figura en tu extracto                      | Todas las semanas, hasta el martes a las 12 | "Importe total que debe ser facturado" |
| [Uber](#uber-didi-y-rappi)  | No lo explica para conductores de Argentina                          | No lo encontramos                           | No lo encontramos                      |
| [DiDi](#uber-didi-y-rappi)  | Al pasajero que la pide, según sus términos                          | No lo encontramos                           | No lo encontramos                      |
| [Rappi](#uber-didi-y-rappi) | Dice que el servicio es para el cliente o el comercio, no para Rappi | No lo encontramos                           | No lo encontramos                      |

**Qué factura va.** Si sos monotributista, [Factura C](comprobantes/factura-c.md): ARCA dice que los monotributistas ["deben emitir comprobantes electrónicos tipo “C”"](https://www.afip.gob.ar/monotributo/ayuda/facturacion.asp). Si sos responsable inscripto, a una empresa inscripta le va [Factura A](comprobantes/factura-a.md).

**Cuándo.** Por un servicio, cuando lo terminás o cuando lo cobrás, lo que pase primero ([RG 1415, artículo 13](https://biblioteca.afip.gob.ar/dcp/REAG01001415_2003_01_07)). La factura de un servicio puede llevar una fecha de hasta 10 días antes o después del día en que la hacés ([RG 4291, artículo 9](https://biblioteca.afip.gob.ar/dcp/REAG01004291_2018_08_02)).

## Antes de empezar: el archivo que te piden

**PedidosYa y Cabify piden subir un ZIP que se descarga de ARCA.** Cabify explica que se baja de "Comprobantes en línea", la web de ARCA. ARCLI te da la factura en PDF, no ese ZIP, y ninguna de las dos dice si acepta otro archivo.

Preguntales antes de facturar con ARCLI. Si solo aceptan el ZIP, hacé esas facturas en Comprobantes en línea. Después las podés [importar](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca) para que ARCLI las cuente en tu [tope del monotributo](consultas.md#cuánto-te-queda-del-tope-del-monotributo).

## PedidosYa

Según su [página para repartidores](https://riders.repartosya.com.ar/categorias/pagos.html):

- El viernes llega un mail con los importes. Facturás antes del martes y cobrás el jueves.
- Acepta solo Factura C, o A si sos responsable inscripto.
- Si el mail trae un ítem en 0, ese no se factura.
- La factura se sube a Gestorando. Si falta una, retienen el pago.

El CUIT es el del mail. Gestorando, que recibe las facturas, [publica](https://gestorando.com/repartosya/) que van a Delivery Hero E-Commerce S.A., CUIT 30-71198576-6: si el tuyo dice otro, usá el del mail.

## Cabify

Según su [página para conductores](https://sites.google.com/cabify.com/cabify-argentina/facturacion):

- Los martes llega el extracto semanal, con el CUIT y el domicilio de Cabify y el importe a facturar.
- La factura se sube a Gestorando hasta el martes a las 12.

Cabify [trabaja con más de una empresa](https://cabify.com/ar/legal/terminos-y-condiciones): mirá el CUIT de tu extracto antes de cada factura.

## Uber, DiDi y Rappi

No encontramos una guía de estas tres para facturar en Argentina, ni una respuesta de ARCA que diga si la factura va al pasajero o a la app. Esto es lo que dicen sus términos:

- **Uber:** los comprobantes son ["responsabilidad exclusiva de los Terceros Proveedores"](https://www.uber.com/legal/es-AR/document/?name=general-terms-of-use&country=argentina&lang=es), que son quienes manejan. El recibo que da la app no tiene valor fiscal.
- **DiDi:** las facturas que pida el pasajero ["serán emitidos por el Tercero Proveedor"](https://web.didiglobal.com/ar/legal/terminos-y-condiciones/), o sea, por quien maneja.
- **Rappi:** dice que el repartidor ["no se encuentra obligado a emitir una factura"](https://legal.rappi.com.co/argentina/terminos-y-condiciones-rappitenderos-3/) al cliente o al comercio. Es lo que dice la empresa, no ARCA.

Con estas, preguntale a un contador a quién facturarle y si podés juntar varios viajes en una factura.

## Cómo hacerlo con ARCLI

ARCLI se usa en una computadora, no en el celular. Si nunca lo usaste, empezá por [instalarlo](instalar.md): en testing probás sin validez fiscal.

### Guardá a quién le facturás

Una sola vez, con el CUIT y el nombre que te mandaron. Cambiá los de este ejemplo:

```bash
arcli clientes agregar --cuit 30-54668997-9 --nombre "ACME S.A." --alias acme --ir-ri
```

### La factura de la semana

Con el importe del mail o del extracto, y las fechas de la semana que trabajaste:

```bash
arcli fc --cliente acme --monto 185000 --cs --sd 21/12/2026 --sh 27/12/2026
```

Ves la factura completa antes de emitirla. Si preferís que te pregunte dato por dato, escribí `arcli` y seguí el [asistente](formas-de-uso/asistente.md).

### Dejarla lista para otro día

Si ya tenés el importe y querés que la factura salga otro día, programala:

```bash
arcli fc --cliente acme --monto 185000 --cs --sd 21/12/2026 --sh 27/12/2026 --programar +2
```

Ese día la computadora tiene que estar prendida y con tu sesión abierta ([cómo funciona](consultas.md#dejar-una-factura-para-otro-día)).

**No sirve para dejar todas las semanas resueltas:** el importe cambia, y ARCLI repite por mes, no por semana. `--repetir mensual` te sirve si además cobrás algo fijo, como un abono:

```bash
arcli fc --cliente acme --monto 50000 --cs --programar 31/01/2027 --sd mes-actual --sh mes-actual --vto +10 --repetir mensual
```

### Cuánto llevás facturado

```bash
arcli monotributo
```

Dice [cuánto te queda](consultas.md#cuánto-te-queda-del-tope-del-monotributo) hasta el tope de tu categoría. Cuenta lo que hiciste con ARCLI y lo que importaste de ARCA.
