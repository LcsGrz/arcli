# Ejemplos para `--cargar`

JSON listos para probar ARCLI contra ARCA testing (homologación). Los datos son de prueba: el CUIT es el de ejemplo de la documentación y los DNI y nombres son inventados. Corrélos siempre con `--testing`.

| Archivo                      | Qué es                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `lote-facturas.json`         | Un lote de 3 Facturas C: a consumidor final sin identificar, a uno con DNI y a un responsable inscripto con CUIT |
| `lote-facturas-50.json`      | Un lote de 50 Facturas C con los mismos tres tipos de receptor: para la vista del lote y el resultado del lote   |
| `lote-con-errores.json`      | Un lote de 10 Facturas C, 2 válidas y 8 con errores: ARCLI lo rechaza entero antes de llamar a ARCA              |
| `factura-exportacion-e.json` | Una factura E de exportación (un objeto, no un lote)                                                             |

```bash
arcli fc --cargar ejemplos/lote-facturas.json --testing
arcli fc --cargar ejemplos/lote-facturas-50.json --testing
arcli fc --cargar ejemplos/lote-con-errores.json --testing
arcli fc --cargar ejemplos/lote-con-errores.json --revisar --testing
arcli fe --cargar ejemplos/factura-exportacion-e.json --testing
```

Desde el repo, en desarrollo, lo mismo con `bun run dev` (por ejemplo `bun run dev fc --cargar ejemplos/lote-facturas.json --testing`).

En una terminal, un lote de más de uno abre la [vista del lote](../docs/lotes-y-json.md#la-vista-del-lote-en-la-terminal) antes de emitir; con `--previsualizar` muestra todos sin emitir, y con `--json`, el resultado para un script.

## Qué tiene mal `lote-con-errores.json`

Da `BATCH_VALIDATION_ERROR`, con cada uno en `detalles.comprobantes` como `INPUT_VALIDATION_ERROR`, y no emite ninguno, tampoco los válidos (#1 y #5). Con `--revisar` se ve lo mismo sin intentar emitir: el resumen (`2 de 10 son válidos.`) y cada error con su índice ([detalle](../docs/lotes-y-json.md#revisar-un-lote-antes-de-emitir)):

| #   | Error                                                             |
| --- | ----------------------------------------------------------------- |
| 2   | CUIT con el dígito verificador mal                                |
| 3   | Monto negativo                                                    |
| 4   | Monto en cero                                                     |
| 6   | Tipo de documento CUIT sin número                                 |
| 7   | Tipo de documento que no existe (`cedula`)                        |
| 8   | Fecha fuera del rango que acepta ARCA (más de 10 días para atrás) |
| 9   | Una clave que no existe (`importe`)                               |
| 10  | Condición de IVA que no existe (`monotributo`)                    |

Si cambiás un archivo, cambiá también sus tests: `src/cli/commands/__tests__/example-batches.test.ts` (sin red) y el caso del lote con errores de `src/cli/__tests__/e2e/arca-testing.arca.ts` (`bun run build && bun run test:arca`).
