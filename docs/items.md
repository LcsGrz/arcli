# Ítems

Lo que vendés siempre, guardado en esta computadora con su precio, su unidad y su moneda. Se maneja con `arcli items` o [en el asistente](#en-el-asistente), sin certificado ni conexión, y se usa al facturar con una `@` adelante: `--item "@remera|2"`.

```bash
arcli items agregar "Remera lisa" --precio 15000 --alias remera
arcli items                       # la lista
arcli items remera                # buscar por descripción, alias o código
arcli items ver remera            # la ficha
arcli items editar remera --precio 16500
arcli items aumentar 10 --redondear 100
arcli items reducir 5 remera
arcli items eliminar remera
arcli items --exportar items.xlsx  # para abrirlos en Excel
```

## En el asistente

Corré `arcli` y elegí **Ítems**: buscar (y desde la ficha, editar o eliminar), agregar, aumentar o reducir precios y exportar, con las mismas reglas que los comandos ([cómo se usa](modo-interactivo.md#ítems)).

Al cargar un comprobante con ítems (en A, B y C, con Tab en "Monto total:"; en la `E`, siempre), si tenés guardados en la moneda del comprobante, el asistente te los muestra: elegís uno y ponés solo la cantidad. Uno que escribís lo guardás desde el editor, con G en su fila ([cómo se usa](modo-interactivo.md#ítems-guardados-al-facturar)).

## Agregar

Hacen falta la descripción, como querés que salga en el comprobante, y `--precio`. Lo demás es opcional:

- `--precio`: el precio final, con IVA incluido, de una unidad. Puede ser 0. Con coma, entre comillas: `"1.500,50"`.
- `--unidad`: por qué unidad es el precio (`kg`, `hora`, `m²`); si no la decís, `unidad`. Una de las [comunes](validation-rules.md#unidades-comunes) se guarda siempre igual, la escribas como la escribas: `kilos` queda `kg` y `hs`, `hora`. Otra queda como la escribiste.
- `--moneda`: la moneda del precio, con el código ISO (`USD`) o el de ARCA (`DOL`); si no la decís, pesos. El precio queda en esa moneda: no se convierte.
- `--alias`: un nombre corto para encontrarlo (`remera`). No puede ser solo números, empezar con `@` ni repetirse en otro ítem.
- `--codigo`: el código del producto.

```bash
arcli items agregar "Yerba suelta" --precio "4.500,50" --unidad kg --codigo YER-1
arcli items agregar "Hora de consultoría" --precio 60 --moneda USD --unidad hora --alias consultoria
```

Las señas y las bonificaciones no se guardan como ítems: son de cada comprobante.

## Buscar y ver

`arcli items` lista todos. Con un texto, filtra por descripción, alias o código, sin importar tildes ni mayúsculas.

`arcli items ver <item>` muestra la ficha. `<item>` es su alias, su descripción entera o su id; con una `@` adelante (`@remera`) es lo mismo. Si no está, `ITEM_NOT_FOUND` sugiere hasta 3 parecidos. Si dos ítems tienen la misma descripción (el mismo producto en pesos y en dólares, por ejemplo), hay que nombrarlo por su alias o su id: el error te los dice. Si `remera` es el alias de uno y la descripción de otro, gana el alias: al otro llegás por su id, que está en `arcli items --json`, y con el id le podés poner un alias (`arcli items editar <id> --alias …`).

## Facturar con ítems guardados

En `--item`, una `@` adelante es un ítem guardado. Va con la cantidad; la descripción, el código, el precio y la unidad salen de lo guardado:

```bash
arcli fc --item "@remera|2" --cs --cfinal
arcli fc --item "@remera|2|18000" --item "Envío|1|3500" --cs --cfinal   # otro precio, solo en este comprobante
arcli fa --item "@Remera lisa|2" --cuit 30-54668997-9 --cs               # por su descripción
arcli fe --item "@consultoria|10" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --actividad 620100 --previsualizar
```

- **Dónde va:** en todos los comprobantes: facturas, FCE, recibos, notas y la `E`. Es el mismo comprobante que con el ítem escrito entero.
- **Cómo se nombra:** como en `arcli items ver`: alias, descripción entera o id, sin importar tildes ni mayúsculas. Si no está, `ITEM_NOT_FOUND`; si la descripción es de varios, el error dice cuáles.
- **Con otro precio:** `"@remera|2|18000"` lo usa solo en ese comprobante. El guardado no cambia.
- **La moneda:** el precio guardado no se convierte. Si el comprobante va en otra moneda es un error, salvo que escribas el precio.
- **La unidad en la `E`:** va el código de ARCA de la unidad guardada. Una que ARCA no tiene (`hora`, o una tuya como `bolsa`) va como "otras unidades" (98), con un aviso.

Esos errores salen antes de emitir. En un archivo de `--cargar`, también en un lote, el ítem va con `item` en lugar de `descripcion`, y `precioUnitario` es opcional:

```json
{ "items": [{ "item": "remera", "cantidad": 2 }] }
```

Al emitir se anota el último uso, y ese ítem pasa a estar primero en `arcli items`. Una vista previa no lo anota, y tampoco reintentar uno que quedó [pendiente](cli-reference.md#comprobantes-pendientes).

Con la [conexión con IA](conectar-con-ia.md) también se ven, se nombran al facturar, se agregan, se editan y se les cambia el precio, siempre con tu confirmación para guardar o emitir. Eliminarlos queda para ARCLI.

## Aumentar o reducir los precios

`arcli items aumentar <porcentaje>` y `arcli items reducir <porcentaje>` cambian varios precios juntos. El porcentaje es mayor a 0, con hasta 2 decimales; para reducir, menor a 100.

- **Cuáles cambian:** sin nombrar ninguno, todos los que están en pesos. Con `--moneda USD`, los que están en dólares. Los de otra moneda no cambian y ARCLI te dice cuántos son. Si nombrás algunos después del porcentaje, solo esos, sin importar la moneda.
- **Redondeo:** con `--redondear`, cada precio va al múltiplo más cercano (la mitad, para arriba). 15.000 más 8,3 % son 16.245; con `--redondear 100`, 16.200. Sin `--redondear`, al centavo. Con un múltiplo grande para el precio, el redondeo puede dejarlo igual o hasta bajarlo: miralo en la tabla.
- **Antes de guardar:** ves una tabla con el precio de antes y el nuevo de cada uno (`sin cambios` si queda igual, por el redondeo o porque está en 0: ese no se guarda), y pregunta con "No" marcado. Sin terminal o con `--json` no se puede preguntar: hace falta `--confirmar`, o sale `ITEM_PRICES_CONFIRMATION` sin cambiar nada.
- **Todos o ninguno:** si un precio quedaría en 0, o si otro ARCLI cambió uno mientras mirabas la tabla, no se guarda ninguno.

```bash
arcli items aumentar "8,3" --redondear 100
arcli items reducir 5 remera "Yerba suelta"
arcli items aumentar 3 --moneda USD --confirmar
```

## Editar y eliminar

`arcli items editar <item>` cambia solo lo que pases, con los mismos flags de agregar y `--descripcion`. `--sin-alias` y `--sin-codigo` vacían ese dato. Si otro ARCLI cambió el mismo ítem mientras tanto, no se pisa lo suyo: `ITEM_CHANGED`.

`arcli items eliminar <item>` muestra cuál es y pregunta, con "No" marcado. Sin terminal o con `--json` hace falta `--confirmar`, o sale `ITEM_DELETE_CONFIRMATION` sin tocar nada.

Cambiar o eliminar un ítem no cambia lo que ya emitiste.

## Dónde quedan

En la misma base que tus [clientes](clientes.md#dónde-quedan-y-privacidad), `datos/<CUIT>/clientes.db`, una para testing y producción. No salen de esta computadora, salvo que [conectes un programa de IA](conectar-con-ia.md#qué-datos-le-llegan-al-servicio-de-ia): ahí le llega lo que le preguntes o le pidas guardar.

Entran en las mismas copias: `arcli datos restaurar ultima --clientes` vuelve los clientes y los ítems, los dos, a como estaban en la copia. Un ítem eliminado sigue en las copias diarias hasta 7 días, y en las 2 de antes de actualizar ARCLI hasta que haya otras más nuevas.

## JSON

Todos aceptan `--json`. El formato de cada uno está en [Entrada y salida](input-output.md#ítems-items).
