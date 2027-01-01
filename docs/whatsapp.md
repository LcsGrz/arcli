[← Documentación](README.md)

# WhatsApp

Mandale a tu cliente el comprobante por WhatsApp: ARCLI hace el PDF, abre su chat con el mensaje escrito y te deja el PDF copiado. **No envía nada:** vos lo pegás en el chat y apretás enviar, porque un enlace no puede llevar archivos.

```bash
arcli whatsapp fc 125                                      # al teléfono de la ficha del cliente
arcli whatsapp fc 125 --telefono "+54 9 11 4444-5555"      # a ese número, solo esta vez
```

No emite nada. Sirve para cualquier tipo: A, B y C, también FCE, notas y recibos, y la `E` con sus notas. En el [modo interactivo](modo-interactivo.md#whatsapp) es **Mandar por WhatsApp**, después de emitir con PDF y en **Consultas → Mis comprobantes**.

## El teléfono

Es el de la [ficha del cliente](clientes.md), que ARCLI busca por el documento del comprobante (en la `E` y sin documento, por el cliente con que facturaste):

```bash
arcli clientes editar 30-70996581-2 --telefono "+54 9 11 4444-5555"
```

Conviene escribirlo con `+` y el código de país. Un número argentino se entiende con su código de área, escrito como sea (`11 4444-5555`, `011 15 4444-5555`, `0351 15 444-5555`, `+54 11 4444-5555`): ARCLI saca el 0 y el 15 y pone el 54 9. De otro país va siempre con `+` o `00` y el código de país.

**En testing no se usa el teléfono de la ficha:** un comprobante de prueba no le llega a tu cliente. El chat lo elegís vos, o lo decís con `--telefono`.

**ARCLI no adivina.** Si no hay teléfono, o no está claro cuál es (sin código de área, dos números juntos, un interno, un 0800, letras) o no existe, abre WhatsApp para que elijas vos el chat. Antes de enviar, fijate en el chat abierto que sea la persona que buscás.

## El PDF

Queda copiado como archivo: hacé clic donde se escribe el mensaje y pegalo con `⌘V` en una Mac o `Ctrl+V` en Windows y Linux. Reemplaza lo que tuvieras copiado, y si copiás otra cosa antes de pegarlo, se pierde: la pantalla dice también dónde quedó guardado.

En Linux hace falta `wl-copy` (paquete `wl-clipboard`) o `xclip`. Si no se pudo copiar, ARCLI te muestra la ruta para que lo adjuntes vos.

## El mensaje

Sin tocar nada dice el tipo, el número y el total: `Hola. Te mando la factura C 00003-00000125 por $ 15.000.` Para cambiarlo siempre:

```bash
arcli config establecer whatsapp.mensaje "Hola, {receptor}. Te paso la {tipo} {numero} por {total}."
```

Entre llaves van las mismas variables que en el [email](email.md#el-asunto-y-el-cuerpo): `{tipo}`, `{numero}`, `{emisor}`, `{cuit}`, `{receptor}`, `{total}`, `{fecha}` y `{vencimiento}`. En testing, el mensaje empieza con `[PRUEBA]`.

## Sin terminal

Con `--json` o sin terminal no se abre ni se copia nada: devuelve el enlace, el mensaje, el teléfono (o que falta) y la ruta del PDF.

```json
{
  "pdf": { "ruta": "/ruta/factura-c_0003-00000125.pdf" },
  "whatsapp": {
    "enlace": "https://wa.me/5491144445555?text=Hola...",
    "mensaje": "Hola. Te mando la factura C 00003-00000125 por $ 15.000.",
    "telefono": "5491144445555"
  },
  "avisos": []
}
```

Van además los campos de `arcli pdf generar`. Sin un número seguro, `telefono` es `null`, el enlace no lleva ninguno y `avisos` dice por qué.

Si WhatsApp no se puede abrir, ARCLI muestra el enlace y copia el mensaje en lugar del PDF. Las opciones, en la [referencia](cli-reference.md#whatsapp).
