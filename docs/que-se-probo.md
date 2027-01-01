[← Documentación](README.md)

# Qué se probó y qué no

Qué comprobantes se emitieron de verdad con ARCLI, contra ARCA, y cuáles todavía no. Lo que no se probó también está en la lista.

**Revisada el 31/12/2026, con la versión 2.10.0.**

- **Testing** es el ARCA de prueba: contesta como el de verdad, sin validez fiscal. "Sí" quiere decir que ARCA aprobó por lo menos uno emitido con ARCLI.
- **Producción** es la facturación real. "Sí" quiere decir que nos consta. "No nos consta" no es que falle: ARCLI no manda datos a ningún lado, así que no sabemos qué emite cada uno.

| Comprobante                                         | Está desde | En testing | En producción |
| --------------------------------------------------- | ---------- | ---------- | ------------- |
| Factura C                                           | 1.1.0      | Sí         | Sí            |
| Notas de crédito y débito C                         | 1.1.0      | Sí         | No nos consta |
| Recibo C                                            | 2.3.0      | Sí         | No nos consta |
| Factura A                                           | 1.1.0      | Sí         | No nos consta |
| Notas de crédito y débito A                         | 1.1.0      | Sí         | No nos consta |
| Recibo A                                            | 2.6.0      | Sí         | No nos consta |
| Factura A sujeta a retención, sus notas y su recibo | 2.10.0     | Sí         | No nos consta |
| Factura B                                           | 1.1.0      | Sí         | No nos consta |
| Notas de crédito y débito B                         | 1.1.0      | Sí         | No nos consta |
| Recibo B                                            | 2.6.0      | Sí         | No nos consta |
| Factura E                                           | 2.2.0      | Sí         | No nos consta |
| Notas de crédito y débito E                         | 2.5.0      | Sí         | No nos consta |
| FCE A y sus notas                                   | 1.1.0      | Sí         | No nos consta |
| FCE B                                               | 1.1.0      | No         | No nos consta |
| Notas de la FCE B                                   | 1.1.0      | No         | No nos consta |
| FCE C y sus notas                                   | 1.1.0      | No         | No nos consta |

## Antes de tu primera factura real

Hacé una igual en testing y mirá la vista previa: el [checklist](entornos.md) te lleva paso a paso. ARCLI no emite nada sin que lo confirmes.

## ¿Usaste uno que dice "No nos consta"?

[Contanos en GitHub](https://github.com/LcsGrz/arcli/issues) qué comprobante fue y con qué versión, sin el CUIT ni los importes. Así actualizamos la lista.
