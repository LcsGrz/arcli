[← Volver a la documentación](../README.md)

# Qué factura te toca

Elegí qué sos y a quién le vendés, y te decimos si te toca Factura A, B, C o E. Es la misma regla que usa ARCLI antes de emitir.

<!-- arcli: herramienta=letra -->

La herramienta está en [arcli.com.ar](https://arcli.com.ar/herramientas/que-factura/).

Funciona en tu navegador: lo que elegís no se manda a ningún lado.

## La regla, en corto

| Sos                            | Le vendés a                                  | Factura                           |
| ------------------------------ | -------------------------------------------- | --------------------------------- |
| Monotributista o exento de IVA | Cualquiera de Argentina                      | [C](../comprobantes/factura-c.md) |
| Responsable inscripto          | Un responsable inscripto o un monotributista | [A](../comprobantes/factura-a.md) |
| Responsable inscripto          | Un consumidor final o alguien exento de IVA  | [B](../comprobantes/factura-b.md) |
| Cualquiera de los tres         | Alguien de otro país, que lo usa allá        | [E](../comprobantes/factura-e.md) |

## Dos casos para mirar

- **Le vendés a una empresa grande.** Desde cierto monto va una Factura de Crédito Electrónica, con la misma letra: [cuándo te toca](../fce.md).
- **No sabés qué sos.** Está en tu constancia de inscripción de ARCA. Con ARCLI, `arcli padron` y tu CUIT.
