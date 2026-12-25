[← Documentación](README.md)

# Notas de crédito y débito

Una nota de crédito resta y una de débito suma sobre un comprobante ya emitido (el **asociado**), o sobre un período. Vale para las letras A, B y C con los atajos `nca`, `ncb`, `ncc`, `nda`, `ndb` y `ndc`, y para FCE (`ncea`…`ndec`). Las notas de la factura de exportación están en [exportación](exportacion.md).

En el [modo interactivo](modo-interactivo.md) elegís la factura de una lista y la nota toma de ahí el receptor, la moneda y la alícuota. Si la factura está en moneda extranjera, te pregunta si la nota va en esa moneda o en pesos (por ejemplo, una nota de débito por diferencia de cambio). Vale también para las notas `E`.

## Nota de crédito con comprobante asociado

### Cuándo usarlo

Cuando necesitás anular o ajustar una factura previa, o una nota ya emitida (por ejemplo, una nota de crédito que corrige una de débito).

### Requisitos

- datos completos del asociado
- misma letra que el comprobante referenciado
- asociado del tipo factura, recibo (`--ac ra`, `--ac rb`, `--ac rc`) u otra nota (`--ac nda`, `--ac ncc`…)
- en FCE, una nota sobre otra nota FCE va con `--anulacion`: la NC ajusta la factura o una ND FCE, y la ND solo una NC FCE ([reglas](validation-rules.md#comprobantes-asociados))

### Comando

```bash
arcli nca -m 5000 --cs --cuit 20168598204 --ir-ri \
  --ac fa \
  --apv 3 \
  --ar 120
```

### Resultado esperado

- la vista previa muestra el comprobante asociado, ya validado
- en una terminal pregunta si emitir; con `--emitir`, emite sin preguntar

Una nota sobre una factura A [sujeta a retención](configuration.md#qué-factura-a-emitís) sale también sujeta a retención, y sobre una común, común: ARCLI la arma según el comprobante asociado.

### Errores comunes

- falta `--ar` (`--apv` y `--acuit` son opcionales: sin ellos, el asociado es del punto de venta de la nota y tuyo; con `--acuit` de otro CUIT, `--apv` es obligatorio)
- usar `--ac` y `--at` juntos
- en A, `--ac fa` con un número que tienen la factura común y la [sujeta a retención](configuration.md#qué-factura-a-emitís): pasá `--at 1` o `--at 51`
- referenciar un comprobante de otra letra
- en FCE, asociar una nota FCE sin `--anulacion`, o una ND FCE con `--anulacion` sobre la factura

## Nota sobre un período

Para ajustar todo lo facturado en un período, por ejemplo un descuento sobre el mes, va el período en lugar del asociado. Vale para A, B y C; las FCE no lo aceptan.

```bash
arcli ncc -m 500 --cs --cfinal --pd 1/10/2026 --ph 31/10/2026
```

El período no puede terminar después de la fecha de la nota, y el PDF dice cuál ajusta.

## Si se cortó al emitir

No la cargues de nuevo sin mirar: [qué hacer](consultas.md#si-se-cortó-al-emitir).
