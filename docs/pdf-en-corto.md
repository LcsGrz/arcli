[← Volver a la documentación](README.md)

# PDF de comprobantes

ARCLI arma el PDF de cada comprobante emitido, con el código QR de ARCA y tus datos, y lo guarda en tu computadora.

<img src="assets/demo/pdf-factura.png" alt="PDF de una Factura C generado por ARCLI, con el código QR de ARCA" width="300">

## Cómo se activa

<!-- arcli: pasos -->

### 1. Cargá tus datos de emisor

Una sola vez: ARCA no los guarda, así que el PDF los toma de tu configuración. No hay que instalar nada. Si te faltan, ARCLI te los pide antes de emitir y los guarda, así que este paso lo podés saltear. Para cargarlos a mano:

```bash
arcli config establecer emisor.razonSocial "Tu Nombre o Empresa"
arcli config establecer emisor.domicilio "Calle 123, Ciudad"
arcli config establecer emisor.inicioActividades 1/03/2020
```

### 2. Emití

Al confirmar, elegí **Sí, emitir y generar el PDF**. Con un comando, sumá `--pdf`.

## Cuándo se genera

| `pdf` en la config        | Qué pasa                             |
| ------------------------- | ------------------------------------ |
| `preguntar` (por defecto) | Te lo ofrece al confirmar la emisión |
| `siempre`                 | Lo genera con cada comprobante       |
| `nunca`                   | No lo genera; `--pdf` lo pide igual  |

## Si ya lo emitiste

Generás el PDF cuando quieras, sin emitir de nuevo. Con el tipo y el número:

```bash
arcli pdf generar fc 125
```

En el asistente no hace falta escribir nada: entrá a **Consultas > Mis comprobantes**, elegí el comprobante y en **¿Qué hacemos con este comprobante?** elegí **Generar el PDF**.

## Dónde queda

En una carpeta por CUIT, con el tipo y el número en el nombre:

```text
~/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf
```

Los de testing van dentro de `testing/`, para no mezclarlos con los reales.

> [!NOTE]
> **Si el PDF falla, el comprobante ya está emitido.** El PDF se arma después de que ARCA aprueba: si falla, el comprobante sigue siendo válido y no hay que volver a emitirlo. Cuando lo resuelvas, generá el PDF con `arcli pdf generar`. Qué hacer, en [problemas frecuentes](troubleshooting.md#pdf).

Leyendas obligatorias, datos opcionales, la factura E y la salida en JSON, en la [guía completa del PDF](pdf.md).
