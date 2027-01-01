[← Documentación](README.md)

# Responsable inscripto: Facturas A y B

Si sos responsable inscripto, emitís comprobantes **A** y **B**, con el IVA discriminado:

- **A** a otro responsable inscripto o a un monotributista (siempre con CUIT).
- **B** a consumidores finales y exentos.

| Comprobante                    | A      | B      |
| ------------------------------ | ------ | ------ |
| Factura                        | `fa`   | `fb`   |
| Nota de crédito                | `nca`  | `ncb`  |
| Nota de débito                 | `nda`  | `ndb`  |
| Factura de Crédito Electrónica | `fcea` | `fceb` |
| Recibo                         | `ra`   | `rb`   |

Con `--cuit` y sin `--ir`, ARCLI toma la condición frente al IVA del receptor del padrón de ARCA. Las alícuotas, varias por comprobante y el IVA automático están en las [reglas de validación](validation-rules.md#iva-automático). Las notas se explican en [notas de crédito y débito](notas-credito-debito.md) y la FCE en [su página](fce.md).

## Factura A con CUIT

### Cuándo usarlo

Cuando el receptor está identificado por CUIT y la condición IVA corresponde a responsable inscripto.

### Requisitos

- CUIT receptor válido
- `--ir-ri`
- entorno configurado

### Comando

```bash
arcli fa -m 15000 --cs --cuit 20168598204 --ir-ri
```

### Resultado esperado

- payload con documento `cuit`
- cálculo automático de IVA
- preview o emisión según flags

### Errores comunes

- usar el mismo CUIT que el emisor
- el padrón no informa la condición IVA del CUIT: pasala con `--ir`
- CUIT con longitud inválida

## Recibo A y B

### Cuándo usarlo

Cuando tenés que documentar un cobro con recibo en lugar de factura: el A a un responsable inscripto o monotributista (con CUIT), y el B a un consumidor final, exento u otros.

### Comando

```bash
arcli ra -m 121000 --cs --cuit 20168598204
arcli rb -m 12100 --cs --cfinal
```

### Resultado esperado

- el Recibo A (tipo ARCA `4`) discrimina el IVA como la Factura A, y el Recibo B (tipo ARCA `9`) lo lleva incluido como la Factura B
- si después hay que anularlo o ajustarlo, la nota de la misma letra lo asocia con `--ac ra` o `--ac rb`

### Errores comunes

- en el A, un receptor sin CUIT o consumidor final: como en la Factura A, no se admite
- pasar un comprobante asociado: el recibo no lleva

## Después de emitir

```bash
arcli comprobantes --periodo mes      # lo del mes, con su total
arcli libro-iva                       # los archivos de ventas del mes anterior
arcli pdf generar fa 42               # el PDF de una ya emitida
arcli cierre                          # todo lo del mes anterior en una carpeta, y qué falta
```

Cómo se usan, en [consultas](consultas.md): ahí está también cómo [importar lo que hiciste en la web de ARCA](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca). Si algo se cortó al emitir, [mirá qué hacer](consultas.md#si-se-cortó-al-emitir) antes de cargarlo de nuevo.
