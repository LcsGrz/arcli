[← Documentación](README.md)

# Limitaciones actuales

Limitaciones y decisiones de diseño que hoy forman parte del comportamiento real del proyecto.

## Limitaciones funcionales

### Lotes sin emisión parcial controlada

Un lote se valida entero antes de emitir, pero si la emisión se corta a mitad (red, ARCA) los comprobantes ya emitidos quedan emitidos: no hay "deshacer". ARCLI los muestra antes del error para que no se carguen dos veces, y los que no se llegaron a mandar se pueden [dejar pendientes](cli-reference.md#dejar-pendiente-lo-que-no-se-llegó-a-mandar). Ver [input-output.md](input-output.md#validación-y-errores-del-lote).

### Los comprobantes programados necesitan la computadora prendida

Con `arcli programadas activar` salen solos, pero desde tu computadora: tiene que estar prendida y con tu sesión abierta ese día, o hasta 3 días después en el mismo mes. Sin activarlo, ese día hay que correr `arcli programadas correr`. En los dos casos, si ARCA no contesta, el comprobante queda en los pendientes y no se vuelve a mandar solo. **Si copiás la carpeta de datos a otra computadora,** cada una tiene su copia de los programados y las dos los emitirían: activalo en una sola y cancelalos en la otra. Lo mismo si pasás todo a otra (el Asistente de Migración de macOS, restaurar una copia completa): puede llevarse también la tarea activa, y con las dos en uso cada programado saldría dos veces. Corré `arcli programadas desactivar` en una. El PDF se genera solo con `--email`, y no se puede editar uno programado: se cancela y se programa de nuevo. Se repite solo por mes, en pesos, sin fecha de fin y siempre por el mismo importe. **Si restaurás una copia vieja de la carpeta de datos,** un programado que ya salió puede figurar todavía como programado y volver a emitirse: antes de restaurarla corré `arcli programadas desactivar` y, después, mirá `arcli programadas` y cancelá los que ya salieron. Ver [Comprobantes programados](cli-reference.md#comprobantes-programados).

### Salida humana no estable

La salida humana es para terminal y puede cambiar. Para integraciones usá `--json` (o `--json --bruto`).

### Dependencia de ARCA y WSAA

Hay errores que no dependen de la solicitud sino del entorno remoto, por ejemplo:

- `coe.alreadyAuthenticated`
- `Transacción Activa`

ARCLI los trata mejor en la salida, pero no los elimina.

### Factura de exportación (E)

ARCLI emite la factura `E` y sus notas de crédito y débito (`nce`, `nde`). No hay lote: el JSON de `--cargar` tiene que ser un objeto.

- Sin concepto, fechas de servicio, IVA discriminado, comprobante asociado ni datos FCE: esos flags y sus defaults de config no aplican a `E`.
- `--tipo-expo` acepta solo `1` (bienes), `2` (servicios) y `4` (otros), y por defecto la `E` sale de servicios; la moneda por defecto es `DOL` y la forma de pago `Transferencia Internacional`. Las claves `moneda` y `cotizacion` de la config no aplican. La tabla de ARCA se consulta igual para validar países, unidades, incoterms e idiomas; si una no responde, avisa y sigue cuando lo que se emite no sale de ella ([detalle](validation-rules.md#factura-de-exportación-e)).
- Los permisos de embarque se informan como ya existentes (`--permiso-existente` en la factura; en las notas, `--permiso` solo) y solo aplican a exportaciones de bienes (`--tipo-expo 1`): ARCLI no da de alta permisos nuevos en ARCA. Sin permisos el campo `Permisos` no se envía, porque ARCA lo rechaza (error 1720) cuando `Permiso_existente` es `N`; en `--tipo-expo 2` (servicios) y `4` (otros) el campo va vacío, como pide ARCA (error 1550).
- La actividad no tiene default: se informa con `--actividad` o `exportacion.actividad`.
- El certificado tiene que estar autorizado a `wsfex`, además de `wsfe`. Se puede usar uno propio con `exportacion.cert.*` / `exportacion.key.*` ([configuración](configuration.md#certificados-de-exportación-wsfex)).
- La cotización es la de aduana que publica WSFEX (`FEXGetPARAM_MON_CON_COTIZACION`), no la de `wsfe`, y no se toma de la clave `cotizacion` de la config.
- En homologación, ARCA rechazó una nota de crédito de servicios asociada a una nota de débito (error 2055) aunque la nota de débito tenía su factura asociada. ARCLI no la bloquea: si ARCA la rechaza, no se emite nada.

### Lo guardado en esta computadora

ARCLI guarda lo que emite y lo que trae de ARCA ([datos locales](configuration.md#datos-locales)), pero no es un registro completo de tu facturación:

- Lo emitido fuera de ARCLI (en el portal de ARCA o con otro sistema) no está guardado hasta que lo sumás: con [`arcli comprobantes importar`](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca) o, si ARCA lo informa, con `arcli consultar` o `arcli ultimos`.
- De un importado falta lo que el archivo de ARCA no trae: para el PDF, y para el Libro IVA si los importes del archivo no cierran, hace falta el detalle, que `arcli consultar` le pide a ARCA y ARCA puede no tener.
- Los [comprobantes recibidos](consultas.md#comprobantes-recibidos) son los que importaste: ARCLI no se los pide a ARCA ni sabe si falta alguno. Se ven solo con `arcli comprobantes --recibidos`, no en el asistente. El total suma lo que dice cada comprobante y resta las notas de crédito: no distingue una compra de una liquidación por algo que vendiste.
- Los comprobantes emitidos con CAEA no se guardan: si el archivo trae el mismo código en varios números, no se importan. Uno solo con CAEA no se distingue de uno con CAE.
- Los comprobantes, los [clientes](clientes.md) y los [ítems](items.md) no se sincronizan entre computadoras: cada una tiene los suyos. Un comando con `--cliente` pegado en otra computadora necesita la misma agenda.
- Las copias quedan en la misma carpeta: si se pierde el disco, se pierden con él, salvo que la carpeta de la config esté en iCloud, OneDrive, Dropbox o similar.

### Libro IVA Digital

`arcli libro-iva` ([consultas](consultas.md#libro-iva-digital)) arma solo el libro de ventas de un responsable inscripto, con lo guardado en esta computadora:

- No arma compras (ARCLI no guarda los comprobantes que recibís), los comprobantes anulados ni los datos que se cargan en el Portal (datos iniciales, prorrateo, ajustes).
- Un comprobante con tributos (percepciones, impuestos internos) no se puede escribir todavía: hace falta saber en qué campo va cada tributo. ARCLI no informa tributos al emitir, así que solo pasa con lo emitido en otro sistema.
- El libro de los sujetos exentos (con comprobantes C) va con otro diseño de registro y todavía no está. Los monotributistas no presentan el Libro IVA.
- Un comprobante a un receptor con un documento que no es CUIT, CUIL, DNI, pasaporte ni consumidor final (por ejemplo, un CDI, de otro sistema) no se puede escribir todavía, y sin él no se arma el libro de ese mes.
- Un receptor con pasaporte necesita el nombre en el comprobante (`--receptor-nombre`): como todavía no se guarda como cliente, después no hay de dónde tomarlo, y sin el nombre no se arma el libro de ese mes. ARCLI avisa antes de emitir una `B` así.
- Lo emitido con un tipo o punto de venta que nunca pasó por ARCLI no se ve hasta que lo sumás, con `arcli ultimos` (si ARCA lo informa) o importándolo. Si los importes de un importado no cierran, hace falta su detalle, que ARCA puede no tener: sin él, el libro no se arma.
- Falta confirmar en el Portal el fin de línea (CRLF), cómo va el importe de la E y el código de las monedas numéricas (`060`).

### Resumen del monotributo

`arcli resumen` ([consultas](consultas.md#cuánto-te-queda-del-tope-del-monotributo)) es experimental:

- No ve lo que no emitiste con ARCLI en esta computadora (web de ARCA, otro programa, otra computadora, controlador fiscal): te lo pregunta, y cree lo que contestás.
- Si ARCA rechaza un punto de venta que lista (uno bloqueado o de baja, por ejemplo), no lo da por completo, aunque tengas todo guardado. Si no lo lista, es de la web, y alcanza con lo que confirmás (en A, B y C).
- Los tiques de un controlador fiscal no se pueden importar: si tenés, no confirmes que está todo, y el resumen no te da el tope.
- Sin el certificado autorizado para `wsfex`, la exportación no se controla: si no hay ninguna E guardada, o todas son importadas, lo cubre lo que confirmás; si hay alguna emitida con ARCLI, no lo da por completo.
- Con el certificado autorizado, si ARCA contesta con un error por un punto de venta de exportación de su web, no lo da por completo, aunque hayas importado todas las E.
- La estimación de en qué mes pasarías el tope supone que seguís facturando como en los últimos meses completos: no ve la temporada, los aumentos de precios ni un cambio de los topes.
- La comparación con un año antes sale de lo guardado en esta computadora y no te pregunta por esas fechas: si facturaste en la web de ARCA u otro sistema y no lo importaste, el total de antes queda corto. No descuenta la inflación.
- Una E importada de Mis Comprobantes no dice de qué país es el cliente, así que no se sabe de quién es. Si hay alguna en el período, el resumen no muestra el mejor cliente ni cuántos son nuevos. Si es de antes y en el período hay alguna E, no muestra cuántos son nuevos. En el total cuenta siempre.
- No proyecta a 12 meses lo de quien se inscribió hace poco: si tu categoría empezó dentro del período y no hay comprobantes de antes, no estima en qué mes pasarías el tope. Tampoco mira superficie, luz ni alquiler.

### PDF de un comprobante ya emitido: qué queda afuera

`arcli pdf generar` vuelve a generar el PDF de un comprobante ya emitido, pero no el de los que emitió otro sistema con otros tributos (percepciones, por ejemplo) o con CAEA. En A, B y C, los nombres, el domicilio y la descripción no los tiene ARCA: si el comprobante no se emitió con ARCLI en esta computadora, hay que pasarlos. En la `E` sí los tiene, pero cambia por `¿` las letras que no son Latin-1. Ver [PDF de un comprobante ya emitido](pdf.md#pdf-de-un-comprobante-ya-emitido).

### Los ítems de A, B y C, con una sola alícuota

Los ítems del PDF (`--item`) llevan todos la misma alícuota de IVA: no se combinan con varias alícuotas, exento ni no gravado, y no tienen bonificación por renglón. ARCA no los recibe: si el comprobante no se emitió con ARCLI en esta computadora, `arcli pdf generar` no los sabe y arma un solo renglón.

## Decisiones de diseño

### `testing` por defecto

Se eligió `testing` como entorno por defecto para reducir errores accidentales.

### IVA automático y tributos

En letras `A` y `B` el CLI calcula el IVA a partir del total, con una o varias alícuotas, y admite importes exentos y no gravados. Ver [IVA automático](validation-rules.md#iva-automático).

Todavía no se soportan los tributos (`Tributos` / `ImpTrib`), como las percepciones de IIBB.

## Inconsistencias o bordes ya detectados

### Observaciones de padrón

Algunos CUIT de testing aprueban y devuelven observaciones como:

- `10217`: el receptor de una A figura como monotributista (sale también con CUITs que no lo son)
- `10017`: el receptor de una A no figura activo en el padrón

No siempre indican un error del CLI. Otros CUITs que `arcli padron` encuentra no están en el padrón de facturación de testing y ARCA rechaza el comprobante (ver [El receptor no está en los padrones de ARCA](troubleshooting.md#el-receptor-no-está-en-los-padrones-de-arca)).

### Casos sensibles al paralelismo

En pruebas reales apareció el error `10016` cuando se forzaron varias emisiones `A` en paralelo. Probando de forma serial, el caso volvió a aprobar. Si emitís desde tu sistema, una emisión a la vez por CUIT y punto de venta ([cómo](usar-desde-backend.md#una-emisión-a-la-vez-por-cuit-y-punto-de-venta)).

### `respuesta` cambia según el modo

Con `--bruto` se agrega `respuesta` al resumen de siempre (no reemplaza ningún campo):

- si hubo emisión real, `respuesta` contiene la respuesta cruda del SDK
- si no hubo emisión, `respuesta` pasa a ser un objeto con `mensaje`

Eso está documentado, pero conviene tenerlo presente si alguien consume JSON desde scripts.
