[← Volver a la documentación](../README.md)

# Revisar un CUIT

Escribí un CUIT o CUIL y mirá si está bien escrito, antes de ponerlo en una factura.

<!-- arcli: herramienta=cuit -->

La herramienta está en [arcli.com.ar](https://arcli.com.ar/herramientas/revisar-un-cuit/).

Funciona en tu navegador: el CUIT no se manda a ningún lado.

## Qué revisa y qué no

El último número de un CUIT sale de una cuenta con los otros diez. Si te equivocás en uno, la cuenta no da.

Eso dice si está bien escrito, no si existe. De quién es, si está activo y su condición frente al IVA lo sabe ARCA, y para preguntarle hace falta un certificado. Con ARCLI lo ves así:

```bash
arcli padron 20168598204
```

Más en [datos de un CUIT](../consultas.md#datos-de-un-cuit).
