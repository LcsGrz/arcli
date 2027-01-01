[← Documentación](README.md)

# Consultas

Para mirar lo que facturaste. Nada de esta página emite comprobantes, salvo [`arcli pendientes reintentar`](#si-se-cortó-al-emitir) y [`arcli programadas correr`](#dejar-una-factura-para-otro-día). Todos los comandos aceptan `--json`.

| Querés                                   | Andá a                                                            |
| ---------------------------------------- | ----------------------------------------------------------------- |
| Ver cuánto facturaste en un mes o un año | [Comprobantes de un período](#comprobantes-de-un-período)         |
| Sumar lo que hiciste en la web de ARCA   | [Importar de ARCA](#importar-lo-que-facturaste-en-la-web-de-arca) |
| Ver lo que te facturaron otros           | [Comprobantes recibidos](#comprobantes-recibidos)                 |
| Armar el Libro IVA                       | [Libro IVA Digital](#libro-iva-digital)                           |
| Juntar todo lo del mes para tu contador  | [Cierre de mes](#cierre-de-mes)                                   |
| Ver un comprobante, o los últimos        | [Comprobantes emitidos](#comprobantes-emitidos)                   |
| El PDF de uno ya emitido                 | [PDF](#el-pdf-de-uno-ya-emitido)                                  |
| Saber qué pasó con uno que se cortó      | [Si se cortó al emitir](#si-se-cortó-al-emitir)                   |
| Revisar un comprobante que te dieron     | [Un comprobante que recibiste](#un-comprobante-que-recibiste)     |

## Comprobantes de un período

```bash
arcli comprobantes                                     # los del mes en curso
arcli comprobantes --periodo semana                    # también hoy, ayer, mes, mes-pasado o año
arcli comprobantes fb --periodo 11/2026 --pv 3         # las facturas B de noviembre del punto de venta 3
arcli comprobantes --desde 1/10/2026 --hasta 15/11/2026 --cliente acme
arcli comprobantes --periodo 2026 --exportar 2026.xlsx # para abrirlo en Excel
```

Muestra los comprobantes de esos días, cuántos son y el total de cada moneda, sin pasar nada a pesos. Las notas de crédito restan. El tipo, `--pv` y `--cliente` se combinan; sin `--pv` entran todos los puntos de venta, no solo el de la config. En el asistente es [Consultas → Comprobantes de un período](modo-interactivo.md#comprobantes-de-un-período), que además trae de ARCA los que faltan.

**Son los guardados en esta computadora.** No va a ARCA ni necesita el certificado: ve lo que emitiste con ARCLI, lo que trajiste con `arcli ultimos` o `arcli consultar` y lo que [importaste de ARCA](#importar-lo-que-facturaste-en-la-web-de-arca). Un tipo o punto de venta que nunca pasó por ARCLI no aparece.

**Si pueden faltar comprobantes, avisa** y dice con qué comando traer cada uno (`arcli consultar fa 102 --pv 3`, `arcli ultimos fb --pv 3`). El total sale igual, con lo que hay. En un período que todavía no terminó, el final se avisa solo si ARCA ya informó un número mayor que el último guardado. ARCA deja fechar un comprobante hasta 10 días antes de emitirlo: para confirmar un mes, corré `arcli ultimos` desde el día 11 del siguiente. Si faltan varios seguidos y ningún comando los trae juntos, en producción te manda a [importarlos](#importar-lo-que-facturaste-en-la-web-de-arca) y dice de qué número a qué número tiene que traer el archivo; en la E no, porque el archivo no sirve para las que están en moneda extranjera. Un comprobante autorizado con CAEA no se puede traer con `arcli consultar`: su número sigue apareciendo como faltante.

**Exportar.** `--exportar` escribe un Excel (`.xlsx`), un `.csv` o un `.json`, según cómo termina el nombre. En el Excel los importes se suman, las fechas se filtran y el CUIT y el CAE se ven enteros. El `.csv` (con las columnas separadas por `;` y coma decimal) es para otra planilla u otro sistema. En los tres, las notas de crédito van en negativo. El archivo queda solo para tu usuario, porque tiene datos de tus clientes, y si ya existe no lo pisa salvo con `--reemplazar`. Si abrís el `.csv` con Excel, puede mostrar el CAE en notación científica: usá el `.xlsx`.

Detalle: [referencia](cli-reference.md#comprobantes-de-un-período) y [JSON, CSV y Excel](input-output.md#comprobantes-de-un-período-comprobantes).

## Importar lo que facturaste en la web de ARCA

Para tener en esta computadora también lo que no hiciste con ARCLI:

1. En la web de ARCA, entrá a **Mis Comprobantes**, después a **Emitidos**, elegí el período y bajá el **CSV**. Si baja un ZIP, descomprimilo. ARCA deja pedir hasta 365 días por archivo: para más, bajá otro. Repetir días no duplica nada.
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

## Comprobantes recibidos

Los que te hicieron otros se importan igual, con el otro archivo:

1. En **Mis Comprobantes**, entrá a **Recibidos**, elegí el período y bajá el **CSV**.
2. Importalo y miralos:

```bash
arcli comprobantes importar recibidos.csv
arcli comprobantes --recibidos                       # los del mes en curso
arcli comprobantes --recibidos --periodo 11/2026 --exportar recibidos-noviembre.csv
```

ARCLI reconoce cuál de los dos archivos es y lo dice primero. En el asistente todavía no están: van con el comando.

**Van aparte.** Se guardan en otra base y nunca aparecen ni suman en lo que facturaste: ni en `arcli comprobantes`, ni en `arcli ultimos`, ni en el [Libro IVA](#libro-iva-digital), que es de ventas.

**Son los que importaste.** ARCLI no le pide los recibidos a ARCA ni sabe si falta alguno. La lista dice siempre hasta qué fecha llega el último: para los más nuevos, bajá otro archivo. Podés importar el mismo dos veces.

**Es solo para tus comprobantes.** Este archivo trae el CUIT del receptor. Si alguno no es el de tu config, no importa nada.

**Los importes son los del archivo.** Los que te hicieron en moneda extranjera van en pesos. Si el neto y el IVA no suman el total, como suele pasar con las B y C, queda solo el total.

**Entran todos los tipos.** También los que ARCLI no emite, como un tique factura o la liquidación de un servicio público: van con su código de ARCA y el nombre debajo de la lista. Las notas de crédito restan. En una liquidación por algo que vendiste, el total también suma: no son solo compras.

Para saber si uno existe en ARCA, usá [`arcli constatar`](#un-comprobante-que-recibiste).

Detalle: [referencia](cli-reference.md#importar-comprobantes-de-arca) y [JSON y CSV](input-output.md#recibidos).

## Cuánto te queda del tope del monotributo

**Función experimental.** El número sale de los comprobantes guardados en esta computadora: antes de tomar una decisión, comparalo con el del Portal Monotributo de ARCA.

```bash
arcli resumen                     # los 12 meses que cierran con el semestre en curso, hasta hoy
arcli resumen --anterior          # los 12 meses que ya cerraron
```

También está en el asistente, en [Consultas](modo-interactivo.md#cuánto-te-queda-del-tope-del-monotributo).

Suma lo que facturaste en los 12 meses que ARCA mira en la próxima recategorización y, **si comprueba que no falta ningún comprobante**, muestra el tope de tu categoría, qué parte usaste y cuánto te queda.

**Qué 12 meses.** Los que terminan con cada semestre ([RG 4309/2018, arts. 18 a 21](https://www.argentina.gob.ar/normativa/nacional/norma-314485/texto)): de julio a diciembre, del 1/1 al 31/12 de este año; de enero a junio, del 1/7 del año pasado al 30/6. En los meses de la recategorización (enero, febrero, julio y agosto) el que cuenta es el que ya cerró: `--anterior`.

**Qué suma.** Facturas, notas de débito y recibos, menos las notas de crédito, por la fecha del comprobante. Lo que está en otra moneda, en pesos con su cotización. Nunca los recibidos.

**Cuándo da el tope.** Tienen que cumplirse las tres:

1. No falta ningún número desde antes del período hasta el último que ARCA informa en ese momento, en cada punto de venta de web service, también los de exportación, y en todo lo guardado.
2. Todas las consultas a ARCA contestaron. Dos cosas no frenan: que rechace un punto de venta de A, B o C que no lista, porque es de la web, y que el certificado no esté autorizado para la exportación si no hay ninguna E emitida con ARCLI. En los dos casos los números salteados cuentan igual, y que no falte ninguno al final lo cubre lo que confirmás.
3. Confirmaste que está guardado todo lo que no emitiste con ARCLI en esta computadora: en la web de ARCA, con otro programa, en otra computadora o con un controlador fiscal. ARCLI no lo ve, así que te lo pregunta cada vez (Esc es no contestar: en el comando queda sin confirmar y en el asistente vuelve atrás). Los que la [importación](#importar-lo-que-facturaste-en-la-web-de-arca) dejó afuera, por ejemplo en moneda extranjera, no cuentan como guardados, y los tiques de un controlador fiscal no se pueden importar: si te falta alguno, no confirmes. En un script lo afirmás con `--todo-importado`.

Si algo no se cumple, el total sale como parcial, sin tope ni porcentaje ni resto, con la lista de lo que falta y el comando que lo trae. En testing nunca se puede comprobar.

**Estimación.** Junto con el tope, en el período en curso, estima cómo cerrás si seguís facturando igual: el total, si pasarías el tope y en qué mes, y la categoría que te correspondería por lo facturado. Toma el promedio de los últimos 6 meses completos, con las notas de crédito restando y los meses sin facturar en 0. Al mes en curso le suma lo que le falta para llegar al promedio, y a cada mes que sigue, un promedio. Las notas de crédito de esos meses restan siempre. Si empezaste a facturar hace menos, promedia los meses completos desde tu primer comprobante (el mes en que empezaste cuenta solo si fue el día 1); con menos de 3, no estima y lo dice. Si tu categoría empezó dentro del período y no hay comprobantes tuyos del año de antes, tampoco estima: si te inscribiste entonces, ARCA puede proyectar lo facturado a 12 meses, y con menos meses el número quedaría corto. No cuenta aumentos de precios ni cambios de los topes.

**Contra un año antes.** Si está completo, seas monotributista o no, compara el total con el de las mismas fechas de un año antes: del 1/1 al 18/11 de este año contra del 1/1 al 18/11 del año pasado, y con `--anterior`, los 12 meses enteros contra los 12 de antes. Muestra la diferencia en pesos y en porcentaje (sin porcentaje, si el total de antes no es más que 0). No descuenta la inflación. No le pide nada más a ARCA ni te pregunta por esas fechas: sale de lo guardado en esta computadora, así que si ese año facturaste en la web de ARCA u otro sistema y no lo importaste, el total de antes queda corto. Si a esas fechas les falta un número o una cotización, o no hay nada guardado, no compara y dice por qué, con el comando que lo trae si lo hay. El tope sale igual.

**Mejor cliente y clientes nuevos.** El mejor cliente es al que más le facturaste en el período, con las notas de crédito restando, y qué parte del total es. Se junta por tipo y número de documento, no por nombre; en la E, por país con el ID impositivo o el nombre. Los consumidores finales sin identificar cuentan en el total, pero no compiten. Un cliente es nuevo si no tiene ningún comprobante guardado de antes del período; cuántos son sale solo si se pudo comparar. Con comprobantes E importados puede no saberse ninguno de los dos ([límites](limitations.md#resumen-del-monotributo)).

**Si faltan varios seguidos.** Cuando ningún comando los trae juntos, te manda a importarlos: bajá de Mis Comprobantes un archivo que incluya del primero al último que falta. Pasa, por ejemplo, entre un archivo que ya importaste y lo que emitiste con ARCLI.

**Si falta algo de antes del período en lo importado.** Hace falta el número anterior al primero, para saber que no hay otro en el medio. Bajá de Mis Comprobantes un archivo que empiece antes, con ese número incluido: importar el mismo otra vez no alcanza.

**Qué más avisa.** Si en los últimos 12 meses corridos llegaste al 90 % del tope de la categoría más alta, o si ya lo pasaste: pasarlo en cualquier momento es causa de [exclusión](https://www.arca.gob.ar/monotributo/ayuda/exclusion.asp). Y si tu categoría empezó dentro del período: quien se inscribió entonces puede tener que proyectar lo facturado a 12 meses, y ARCLI no lo hace. La categoría también mira la superficie, la luz y el alquiler.

**Al emitir.** Si con lo que vas a emitir pasás el tope, la vista previa lo avisa, en el comando, en `avisos` del `--json` y en el asistente; en un lote, una vez, con la suma de todos. No frena ni cambia el código de salida. Suma lo guardado en esta computadora, sin preguntarle nada a ARCA, así que puede faltar algo. Usa `monotributo.tope` o tu categoría, que queda guardada al correr `arcli resumen` o `arcli monotributo`, y siempre el de la categoría más alta en los últimos 12 meses. No avisa en testing, con una nota de crédito, si no consta que sos monotributista (con la categoría, `monotributo.tope` o `emisor.condicionIva`), ni si la tabla de categorías guardada quedó vieja y no hay `monotributo.tope`.

Para guardarlo, `--exportar resumen.csv` o **Exportar**, debajo del resumen, en el asistente.

Necesita autorizar el [padrón](certificado-testing.md#qué-servicios-autorizar) para saber tu categoría; sin eso, muestra el total sin tope. Detalle: [referencia](cli-reference.md#resumen-del-monotributo) y [JSON](input-output.md#resumen-del-monotributo-resumen).

### Fechas del monotributo

Si sos monotributista, ARCLI te recuerda dos fechas, en los avisos de `arcli resumen` y en el inicio del [asistente](modo-interactivo.md):

| Qué                 | Cuándo avisa                            | Qué dice                                   |
| ------------------- | --------------------------------------- | ------------------------------------------ |
| La cuota del mes    | Del 15 al 20                            | `La cuota del monotributo vence el 20/01.` |
| La recategorización | Del 15/01 al 05/02 y del 15/07 al 05/08 | `Hasta el 05/02 podés recategorizarte.`    |

Las fechas son las que publica ARCA: [la cuota se paga hasta el día 20](https://www.arca.gob.ar/monotributo/ayuda/pagos.asp) y [el trámite se hace hasta el 5 de febrero o de agosto](https://www.arca.gob.ar/monotributo/ayuda/recategorizacion.asp). Si caen sábado o domingo, el aviso sigue hasta el lunes y dice que pueden pasar al día hábil siguiente. ARCLI no conoce los feriados ni las prórrogas: ante la duda, mirá la página de ARCA.

Es solo un recordatorio. ARCLI no sabe si ya pagaste la cuota ni si ya hiciste el trámite, y no le pregunta nada a ARCA para avisarte.

Sale en producción y si consta que sos monotributista: por `emisor.condicionIva` o, si no la configuraste, por tu categoría (queda guardada al correr `arcli resumen` o `arcli monotributo`) o `monotributo.tope`. Para apagarlo, en **Configuración** → **Modificar configuración**, o con:

```bash
arcli config establecer monotributo.avisos no
```

## Libro IVA Digital

Arma los dos archivos de ventas del Libro IVA Digital de un mes (`LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt` y `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt`), con el [diseño de registro de ARCA](https://www.arca.gob.ar/iva/documentos/libro-iva-digital-diseno-registros.pdf), desde los comprobantes guardados en esta computadora. No va a ARCA ni necesita el certificado. Los deja en una carpeta `libro-iva-<CUIT>-<AAAAMM>` (con `-testing` al final si son de prueba), solo para tu usuario, porque tienen datos de tus clientes. Si ya existe, no la pisa salvo con `--reemplazar`; `--carpeta` elige dónde crearla.

```bash
arcli libro-iva                       # el mes anterior, en una carpeta adentro de la actual
arcli libro-iva --periodo 11/2026     # otro mes cerrado (también 2026-11, 202611 o mes-pasado)
```

Paso a paso:

1. Si facturaste algo en la web de ARCA, [importalo](#importar-lo-que-facturaste-en-la-web-de-arca).
2. Corré `arcli libro-iva`. Si falta algo, te dice con qué comando completarlo.
3. [Subí los dos archivos](#subirlos-a-arca) al Portal IVA.

### Subirlos a ARCA

En el Portal IVA (los responsables inscriptos, en el Módulo Registración Electrónica de Operaciones de IVA Simple), en el Libro de Ventas del mes, "Importar archivos" y, cuando pregunta en qué moneda están los importes, **"Moneda Original del Comprobante"**: cada comprobante va en su moneda, con su cotización. El Portal también puede traer tus comprobantes electrónicos solo, con "Importar desde ARCA"; el archivo sirve para controlar lo que emitiste o para pasárselo a quien te lleva los libros. La pantalla muestra el total y el IVA del mes en pesos, con las notas de crédito restando, para compararlos.

**Si falta algo, no escribe nada.** Revisa, para cada tipo y punto de venta, que estén todos los números del mes, que el anterior al primero y el siguiente al último estén guardados (o que `arcli ultimos` diga cuál es el último, corrido después de que terminó el plazo para fechar en ese mes), que cada comprobante tenga el detalle completo y que se pueda escribir como pide ARCA. Dice todo lo que falta junto, con el comando que lo completa (`arcli consultar fa 102 --pv 3`, `arcli ultimos fb --pv 3`, `arcli consultar fb 201 --pv 3 --arca`, `arcli clientes agregar --cuit … --nombre "<nombre>"` para un receptor sin nombre, o `clientes editar` si ya está guardado sin nombre). Si faltan varios seguidos y ningún comando los trae juntos, en producción te manda a [importarlos](#importar-lo-que-facturaste-en-la-web-de-arca) y dice de qué número a qué número; en la E, no. Corrés esos comandos y lo volvés a generar con el comando que dice la sugerencia (el mismo mes y la misma carpeta).

**Solo ve lo que pasó por ARCLI.** Un tipo o punto de venta que nunca usaste con ARCLI (por ejemplo, uno que solo usás en Comprobantes en línea) no aparece: la salida dice siempre qué tipos y puntos de venta revisó, y lo de otros lo sumás antes: con `arcli ultimos`, si ARCA lo informa, o [importándolo de ARCA](#importar-lo-que-facturaste-en-la-web-de-arca).

**Lo importado de ARCA.** Una A o B importada entra con los importes del archivo si cierran al centavo (las alícuotas suman el neto y el IVA, y todo junto, el total), y un aviso dice cuántas son. Si no cierran, el libro pide el detalle a ARCA, que puede no tenerlo si la hiciste en la web. Una E importada lo pide siempre. Si todo lo de un tipo y punto de venta es importado, no hay ninguno guardado después del mes y ARCA nunca informó su último número, el libro sale con un aviso que dice hasta qué número hay: comparalo con Mis Comprobantes, porque los que no se importaron (como los que están en moneda extranjera) no están en el libro. Si falta el anterior al primero del mes, o hay uno guardado después y faltan los del medio, frena y te pide importar un archivo que incluya los días que faltan (o los números, si son varios seguidos). Si ARCA ya informó el último número y no hay ninguno guardado después, frena y se confirma con `arcli ultimos`. Un número que falta en el medio del mes también frena.

Un mes sin comprobantes no escribe archivos: si de verdad no emitiste nada (ARCLI solo cuenta lo emitido o consultado con él), en el Portal se informa como "Sin movimiento". En testing lo arma igual, desde la base de testing, con un aviso: no son comprobantes válidos para presentar.

No arma compras, comprobantes anulados, comprobantes con tributos ni el libro de los sujetos exentos ([limitaciones](limitations.md#libro-iva-digital)). Los monotributistas no presentan el Libro IVA (RG 4597): con `emisor.condicionIva` de monotributo, se niega. En el asistente está en Consultas > **Libro IVA** ([modo interactivo](modo-interactivo.md#libro-iva)). Detalle: [referencia](cli-reference.md#libro-iva-digital) y [JSON](input-output.md#libro-iva-digital-libro-iva).

## Cierre de mes

Junta en una carpeta lo que tu contador necesita de un mes y te dice si falta algo. No emite ni manda nada.

```bash
arcli cierre                                    # el mes anterior, en una carpeta adentro de la actual
arcli cierre --periodo 11/2026                  # otro mes cerrado
arcli cierre --email contador@ejemplo.com       # además, deja listo un email con los archivos
```

En la carpeta `cierre-<CUIT>-<AAAAMM>` quedan:

- la lista de los comprobantes del mes, para abrir con Excel;
- los PDF, en la carpeta `pdf`;
- los dos archivos del [Libro IVA](#libro-iva-digital), si sos responsable inscripto.

Antes le pregunta a ARCA si hay comprobantes que no están en esta computadora y mira si te quedó alguno [pendiente](cli-reference.md#comprobantes-pendientes). **Si falta algo, lo dice arriba de todo,** con el comando para resolverlo, y arma igual lo demás. El Libro IVA es la excepción: incompleto no se arma.

Cuando lo resuelvas, repetí el comando: completa lo que falta. Si la lista o el Libro IVA cambiaron, no los toca hasta que se lo pidas con `--reemplazar`.

**El email es un borrador.** Se abre en tu programa de correo y lo mandás vos. Si los archivos son muy pesados para adjuntarlos, te dice dónde están para que los compartas de otra forma.

**Lo que hiciste en la web de ARCA,** [importalo](#importar-lo-que-facturaste-en-la-web-de-arca) antes: ARCLI no lo ve, y por eso te pregunta si ya está. Hasta que se lo confirmes, no dice que está todo. Su PDF puede que lo tengas que bajar de ahí: si es así, te dice de cuáles.

Detalle: [referencia](cli-reference.md#cierre-de-mes) y [JSON](input-output.md#cierre-de-mes-cierre).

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

## El PDF de uno ya emitido

```bash
arcli pdf generar fc 125          # la factura C número 125
arcli pdf generar fe 12           # la factura E número 12
```

No emite nada. En el asistente, al ver el detalle en **Mis comprobantes**, pregunta si generarlo. Qué datos lleva y cómo completar los que ARCA no tiene, en [PDF](pdf.md#pdf-de-un-comprobante-ya-emitido).

## Si se cortó al emitir

Se fue internet o la luz, o ARCA no contestó. **No la cargues de nuevo en otro programa ni en la web antes de mirar.**

ARCLI ya intenta resolverlo solo: consulta en ARCA y, si el comprobante salió, te muestra el CAE como siempre. Si no lo pudo confirmar, o si se apagó la computadora, queda guardado como pendiente:

```bash
arcli pendientes                  # qué quedó sin confirmar o sin enviar (no emite)
arcli pendientes reintentar       # consulta en ARCA y emite solo lo que no salió
```

`reintentar` muestra qué va a emitir y pregunta antes. Si ya no lo querés, `arcli pendientes descartar <id>`, con el id de la lista, lo saca (si ya estaba emitido, lo guarda con su CAE). Lo que se estaba enviando cuando se apagó la computadora aparece a los 5 minutos. En el asistente, los pendientes son el [botón arriba del menú](modo-interactivo.md#comprobantes-pendientes).

- **Si ARCA no contestó antes de mandarlo,** no está emitido: ARCLI te pregunta si dejarlo pendiente. En un script, sumá `--dejar-pendiente`.
- **Si cargás de nuevo una venta que quedó sin confirmar,** ARCLI la consulta antes de mandarla: si ya estaba emitida, no la manda y te muestra su CAE. Si es otra venta, repetila.

Los casos raros, en [troubleshooting](troubleshooting.md#no-se-pudo-confirmar-la-emisión-emission_uncertain) y la [referencia](cli-reference.md#comprobantes-pendientes).

## Dejar una factura para otro día

```bash
arcli fc --monto 15000 --cs --cfinal --programar 26/12   # muestra la vista previa y pregunta
arcli fc --monto 15000 --cs --cfinal --programar 26/12 --repetir mensual   # todos los meses
arcli programadas                                        # las que faltan
arcli programadas activar                                # que salgan solas ese día
arcli programadas correr                                 # o ese día, a mano: emite las que tocan
```

La primera vez, ARCLI pregunta si querés que salga sola. Con sí, una tarea de tu computadora la emite ese día, con la sesión abierta, y te avisa con una notificación. Con no, ese día hay que correr `arcli programadas correr`. Para cambiarle algo, [`arcli programadas editar <id> --monto 18000`](cli-reference.md#cambiar-uno-programado). Para sacarla, `arcli programadas cancelar <id>`; si se repite [todos los meses](cli-reference.md#todos-los-meses), no sale ninguna más. Todo lo que hace, en la [referencia](cli-reference.md#comprobantes-programados).

## Estado de ARCA y tablas

```bash
arcli estado                      # si ARCA responde y si el punto de venta está habilitado
arcli parametros alicuotas        # una tabla de ARCA
arcli parametros paises           # los códigos de país de la Factura E
arcli parametros cotizacion USD   # la cotización oficial del día
```

Tablas disponibles y lo que devuelve cada una: [estado y parámetros](cli-reference.md#comandos-arcli-estado-y-arcli-parametros). En `actividades`, ARCA manda algunos nombres con letras rotas: el código es lo que vale.

## Datos de un CUIT

```bash
arcli padron 20201797064          # nombre, domicilio y condición frente al IVA
arcli fce obligado 30546689979    # si está obligado a recibir FCE y desde qué monto
```

Los dos necesitan autorizar servicios aparte de `wsfe` ([cuáles](certificado-testing.md#qué-servicios-autorizar)). Detalle: [padrón](cli-reference.md#consultar-el-padrón) y [régimen FCE](cli-reference.md#consultar-el-régimen-fce).

## Si aceptaron tus FCE

```bash
arcli fce estado                          # las que emitiste en los últimos 90 días, con su estado
arcli fce estado --recibidas              # las que te hicieron, primero las que vencen antes
arcli fce estado --estado rechazado --desde 1/12/2026
```

Dice si el comprador la recibió, la aceptó o la rechazó, y hasta cuándo se puede contestar. Necesita autorizar `wsfecred` ([cuáles](certificado-testing.md#qué-servicios-autorizar)). Detalle: [estado de las FCE](cli-reference.md#consultar-el-estado-de-las-fce).

## Un comprobante que recibiste

```bash
arcli constatar fa 3-1234 --emisor 30709965812 -f 10/11/2026 -m 12.100 --cae 76463926585341 --cuit 20111111112
arcli constatar --qr "https://www.arca.gob.ar/fe/qr/?p=…"   # con la dirección que trae su QR
```

ARCA dice si existe y coincide con lo que te entregaron: sale `0` si está constatado y `2` si no. Necesita autorizar `wscdc` ([cuáles](certificado-testing.md#qué-servicios-autorizar)). Detalle: [constatar](cli-reference.md#constatar-un-comprobante-recibido).
