[← Documentación](README.md)

# Consultas sin emitir

Comandos que no emiten nada y se pueden correr en testing o en producción. Todos aceptan `--json`. `ultimos` y `consultar` además guardan en esta computadora lo que traen de ARCA, y `comprobantes importar`, lo que bajaste de su web.

## Comprobantes emitidos

```bash
arcli ultimos fb                  # últimas 15 facturas B del punto de venta configurado
arcli consultar fb 14             # detalle de la factura B número 14
```

`ultimos` muestra una línea por comprobante con el número, la fecha, el receptor y el total; el CAE y el resto, `consultar`, como dice debajo de la lista. `consultar` muestra también el comprobante asociado de una nota, el período de servicio, el vencimiento del pago, si se cobra en la misma moneda y los datos de FCE; en la `E`, lo mismo que su vista previa al emitir, con el nombre del país de destino y los ítems. `ultimos` acepta `--cantidad` (hasta 50) y los dos, `--pv` para otro punto de venta. También con la factura de exportación (`fe`, `nce`, `nde`). Detalle en la [referencia](cli-reference.md#consultar-comprobantes-emitidos).

**Primero lo guardado en esta computadora.** En producción, `consultar` contesta con el comprobante guardado (los que emitiste con ARCLI y los que ya consultaste), sin ir a ARCA ni leer el certificado, y lo dice al pie: "Guardado en esta computadora el 18/11/2026". Si no está guardado, lo busca en ARCA y lo guarda para la próxima. `ultimos` pide siempre a ARCA el último número y, de la lista, solo los que no están guardados, y los guarda; si en esa consulta guardó alguno que no estaba, debajo dice cuántos ("3 traídos de ARCA y guardados en esta computadora"). Si todo salió de lo guardado, esa línea no sale.

- `--arca` va a ARCA aunque esté guardado (y guarda lo que trae).
- En testing van siempre a ARCA: la homologación se reinicia y un número puede volver con otro CAE. Lo traído se guarda igual, y `ultimos` dice cuántos guardó solo si alguno no estaba guardado: repetir la misma consulta no la muestra.
- Con `--json`, cada comprobante dice de dónde salió en `origen` (`"local"` o `"arca"`) y, si es local, cuándo se guardó en `guardadoEl`. Ver [Entrada y salida](input-output.md#comprobantes-emitidos-ultimos-y-consultar).
- Si la base no se puede leer o guardar, la consulta sale igual, desde ARCA, con un aviso.

## Comprobantes de un período

```bash
arcli comprobantes                                     # los del mes en curso
arcli comprobantes --periodo semana                    # también hoy, ayer, mes o año
arcli comprobantes fb --periodo 11/2026 --pv 3         # las facturas B de noviembre del punto de venta 3
arcli comprobantes --desde 1/10/2026 --hasta 15/11/2026 --cliente acme
arcli comprobantes --periodo 2026 --exportar 2026.csv  # para abrirlo en Excel
```

Muestra los comprobantes de esos días, cuántos son y el total de cada moneda, sin pasar nada a pesos. Las notas de crédito restan. El tipo, `--pv` y `--cliente` se combinan; sin `--pv` entran todos los puntos de venta, no solo el de la config. En el asistente es [Consultas → Comprobantes de un período](modo-interactivo.md#comprobantes-de-un-período), que además trae de ARCA los que faltan.

**Son los guardados en esta computadora.** No va a ARCA ni necesita el certificado: ve lo que emitiste con ARCLI, lo que trajiste con `arcli ultimos` o `arcli consultar` y lo que [importaste de ARCA](#importar-lo-que-facturaste-en-la-web-de-arca). Un tipo o punto de venta que nunca pasó por ARCLI no aparece.

**Si pueden faltar comprobantes, avisa** y dice con qué comando traer cada uno (`arcli consultar fa 102 --pv 3`, `arcli ultimos fb --pv 3`). El total sale igual, con lo que hay. En un período que todavía no terminó, el final se avisa solo si ARCA ya informó un número mayor que el último guardado. ARCA deja fechar un comprobante hasta 10 días antes de emitirlo: para confirmar un mes, corré `arcli ultimos` desde el día 11 del siguiente. Un comprobante autorizado con CAEA no se puede traer con `arcli consultar`: su número sigue apareciendo como faltante.

**Exportar.** `--exportar` escribe un `.csv` (con las columnas separadas por `;` y coma decimal, para Excel en español) o un `.json`, según cómo termina el nombre. En los dos, las notas de crédito van en negativo. El archivo queda solo para tu usuario, porque tiene datos de tus clientes, y si ya existe no lo pisa salvo con `--reemplazar`. Excel puede mostrar el CAE en notación científica: para verlo entero, dale formato de número sin decimales a la columna.

Detalle: [referencia](cli-reference.md#comprobantes-de-un-período) y [JSON y CSV](input-output.md#comprobantes-de-un-período-comprobantes).

## Importar lo que facturaste en la web de ARCA

Para tener en esta computadora también lo que no hiciste con ARCLI:

1. En la web de ARCA, entrá a **Mis Comprobantes**, después a **Emitidos**, elegí el período y bajá el **CSV**. Si baja un ZIP, descomprimilo.
2. Importalo como viene, sin abrirlo ni guardarlo desde Excel:

```bash
arcli comprobantes importar emitidos.csv
```

Sin escribir comandos: en el asistente (`arcli`), **Consultas > Mis comprobantes > + Importar de ARCA…** hace lo mismo y te deja elegir el archivo ([detalle](modo-interactivo.md#importar-de-arca)).

Antes de guardar muestra cuántos son nuevos, cuántos se completan, cuáles ya estaban y cuáles no se importan, y pregunta. Son comprobantes de producción: si tu config está en testing, sumá `--produccion`.

**Lo que ya tenés guardado no cambia.** Solo se llena lo que faltaba, y podés importar el mismo archivo dos veces. Si un número ya está con otro CAE, queda como está y te lo dice.

**Es solo para tus comprobantes.** El archivo no dice de quién es. Si alguno ya está guardado, alcanza; si no, ARCLI consulta uno en ARCA con tu certificado. Si es de otro CUIT, no importa nada. Si no lo puede comprobar, te avisa antes de preguntar.

**El archivo no trae todo.** En `arcli comprobantes` los importados se listan y suman, pero para el PDF de uno hace falta el detalle, que `arcli consultar` le pide a ARCA. ARCA puede no tenerlo: `consultar` te dice que está guardado y que ARCA no da su detalle. El [Libro IVA](#libro-iva-digital) usa los importes del archivo si cierran al centavo; si no, también pide el detalle, y sin él puede no armarse. Pasa seguido con las B, que suelen venir sin neto ni IVA. Si importás A o B que no cierran, te avisa antes de confirmar. Los que están en moneda extranjera no se importan, porque el archivo trae los importes en pesos: si no los tenés guardados, te da el comando para pedirlos a ARCA.

Detalle: [referencia](cli-reference.md#importar-comprobantes-de-arca) y [JSON](input-output.md#importar-comprobantes-de-arca-comprobantes-importar).

## Estado de ARCA y tablas

```bash
arcli estado                      # si ARCA responde y si el punto de venta está habilitado
arcli parametros alicuotas        # una tabla de ARCA
arcli parametros cotizacion USD   # la cotización oficial del día
```

Tablas disponibles y lo que devuelve cada una: [estado y parámetros](cli-reference.md#comandos-arcli-estado-y-arcli-parametros).

## Datos de un CUIT

```bash
arcli padron 20201797064          # nombre, domicilio y condición frente al IVA
arcli fce-obligado 30546689979    # si está obligado a recibir FCE y desde qué monto
```

Los dos necesitan autorizar servicios aparte de `wsfe` ([cuáles](certificado-testing.md#qué-servicios-autorizar)). Detalle: [padrón](cli-reference.md#consultar-el-padrón) y [régimen FCE](cli-reference.md#consultar-el-régimen-fce).

## Un comprobante que recibiste

```bash
arcli constatar fa 3-1234 --emisor 30709965812 -f 10/11/2026 -m 12.100 --cae 76463926585341 --cuit 20111111112
arcli constatar --qr "https://www.arca.gob.ar/fe/qr/?p=…"   # con la dirección que trae su QR
```

ARCA dice si existe y coincide con lo que te entregaron: sale `0` si está constatado y `2` si no. Necesita autorizar `wscdc` ([cuáles](certificado-testing.md#qué-servicios-autorizar)). Detalle: [constatar](cli-reference.md#constatar-un-comprobante-recibido).

## Libro IVA Digital

```bash
arcli libro-iva                       # el mes anterior, en una carpeta adentro de la actual
arcli libro-iva --periodo 11/2026     # otro mes cerrado (también 2026-11 o 202611)
```

Arma los dos archivos de ventas del Libro IVA Digital de un mes (`LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt` y `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt`), con el [diseño de registro de ARCA](https://www.arca.gob.ar/iva/documentos/libro-iva-digital-diseno-registros.pdf), desde los comprobantes guardados en esta computadora. No va a ARCA ni necesita el certificado. Los deja en una carpeta `libro-iva-<CUIT>-<AAAAMM>` (con `-testing` al final si son de prueba), solo para tu usuario, porque tienen datos de tus clientes. Si ya existe, no la pisa salvo con `--reemplazar`; `--carpeta` elige dónde crearla.

**Para subirlos:** en el Portal IVA (los responsables inscriptos, en el Módulo Registración Electrónica de Operaciones de IVA Simple), en el Libro de Ventas del mes, "Importar archivos" y, cuando pregunta en qué moneda están los importes, **"Moneda Original del Comprobante"**: cada comprobante va en su moneda, con su cotización. El Portal también puede traer tus comprobantes electrónicos solo, con "Importar desde ARCA"; el archivo sirve para controlar lo que emitiste o para pasárselo a quien te lleva los libros. La pantalla muestra el total y el IVA del mes en pesos, con las notas de crédito restando, para compararlos.

**Si falta algo, no escribe nada.** Revisa, para cada tipo y punto de venta, que estén todos los números del mes, que el anterior al primero y el siguiente al último estén guardados (o que `arcli ultimos` diga cuál es el último, corrido después de que terminó el plazo para fechar en ese mes), que cada comprobante tenga el detalle completo y que se pueda escribir como pide ARCA. Dice todo lo que falta junto, con el comando que lo completa (`arcli consultar fa 102 --pv 3`, `arcli ultimos fb --pv 3`, `arcli consultar fb 201 --pv 3 --arca`, `arcli clientes agregar --cuit … --nombre "<nombre>"` para un receptor sin nombre, o `clientes editar` si ya está guardado sin nombre). Corrés esos comandos y lo volvés a generar con el comando que dice la sugerencia (el mismo mes y la misma carpeta).

**Solo ve lo que pasó por ARCLI.** Un tipo o punto de venta que nunca usaste con ARCLI (por ejemplo, uno que solo usás en Comprobantes en línea) no aparece: la salida dice siempre qué tipos y puntos de venta revisó, y lo de otros lo sumás antes: con `arcli ultimos`, si ARCA lo informa, o [importándolo de ARCA](#importar-lo-que-facturaste-en-la-web-de-arca).

**Lo importado de ARCA.** Una A o B importada entra con los importes del archivo si cierran al centavo (las alícuotas suman el neto y el IVA, y todo junto, el total), y un aviso dice cuántas son. Si no cierran, el libro pide el detalle a ARCA, que puede no tenerlo si la hiciste en la web. Una E importada lo pide siempre. Si todo lo de un tipo y punto de venta es importado, no hay ninguno guardado después del mes y ARCA nunca informó su último número, el libro sale con un aviso que dice hasta qué número hay: comparalo con Mis Comprobantes, porque los que no se importaron (como los que están en moneda extranjera) no están en el libro. Si falta el anterior al primero del mes, o hay uno guardado después y faltan los del medio, frena y te pide importar un archivo que incluya los días que faltan. Si ARCA ya informó el último número y no hay ninguno guardado después, frena y se confirma con `arcli ultimos`. Un número que falta en el medio del mes también frena.

Un mes sin comprobantes no escribe archivos: si de verdad no emitiste nada (ARCLI solo cuenta lo emitido o consultado con él), en el Portal se informa como "Sin movimiento". En testing lo arma igual, desde la base de testing, con un aviso: no son comprobantes válidos para presentar.

No arma compras, comprobantes anulados, comprobantes con tributos ni el libro de los sujetos exentos ([limitaciones](limitations.md#libro-iva-digital)). Los monotributistas no presentan el Libro IVA (RG 4597): con `emisor.condicionIva` de monotributo, se niega. En el asistente está en Consultas > **Libro IVA** ([modo interactivo](modo-interactivo.md#libro-iva)). Detalle: [referencia](cli-reference.md#libro-iva-digital) y [JSON](input-output.md#libro-iva-digital-libro-iva).
