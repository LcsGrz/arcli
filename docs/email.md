[← Documentación](README.md)

# Email

Mandale a tu cliente el comprobante con su PDF, de una de dos formas:

- **Con un [borrador](#sin-dar-tu-contraseña) en tu programa de correo:** ARCLI lo deja escrito y vos apretás enviar. No hay nada que configurar.
- **Automático:** ARCLI lo manda desde tu casilla, apenas ARCA lo autoriza o [después](#mandar-uno-ya-emitido).

## Sin dar tu contraseña

Sin el email configurado, ARCLI puede abrir un borrador con el destinatario, el asunto, el texto y el comprobante, para que lo revises y lo envíes vos. ARCLI no lo manda.

```bash
arcli email enviar fc 125 --email cliente@example.com --borrador
```

- **En una terminal y sin el email configurado, `email enviar` abre el borrador** aunque no pongas `--borrador`. Con `--borrador` lo abre también si está configurado.
- **En el [modo interactivo](modo-interactivo.md#email),** después de emitir con PDF y en **Mandar por email**, elegís **Abrir un borrador en tu correo**.
- **En una Mac con Mail como programa de correo,** el PDF ya va adjunto.
- **En Windows, en Linux o con otro programa o el correo en el navegador,** el borrador se abre sin el PDF: ARCLI te muestra su carpeta y su ruta, y lo adjuntás vos. Si el texto es muy largo para abrirlo así en Windows, queda solo el asunto.
- **Necesita una terminal:** sin ella o con `--json` no hay quién lo envíe, y `--borrador` es un error.
- **`email.copia` no se usa:** lo que envíes queda en los Enviados de tu programa.
- **Si no se puede abrir,** ARCLI dice por qué y dónde quedó el PDF. El comprobante no cambia.

El asunto y el cuerpo son [los mismos](#el-asunto-y-el-cuerpo) que con el envío automático.

## Envío automático

Primero configurá desde qué casilla sale:

```bash
arcli email configurar   # paso a paso
arcli email              # cómo está configurado y qué falta
arcli email probar       # te mandás un email de prueba
```

`arcli email configurar` pregunta desde qué email vas a mandar, pide la contraseña sin mostrarla y, al final, ofrece mandar la prueba. Hasta que escribís la contraseña no guarda nada: si lo cerrás antes, queda todo como estaba.

## Mandar un comprobante

Sumá `--email` al emitir, en cualquier comprobante:

```bash
arcli fc -m 150000 --cs --cfinal --emitir --email cliente@example.com
```

- **Varias direcciones:** separadas por coma (`--email ana@example.com,juan@example.com`). Van en el mismo email: cada una ve las otras.
- **Con `--cargar`:** la clave `"email"`, un texto o una lista. En un lote, cada comprobante con la suya; `--email` les gana a todas.
- **El PDF va siempre,** aunque la config diga `pdf nunca`. No se puede combinar con `--sin-pdf`.
- **Si el email no está configurado,** en una terminal ofrece hacerlo antes de **¿Emitimos?**, una sola vez aunque sea un lote, y sigue con la emisión. Con **Ahora no** (o sin terminar la guía) se puede emitir igual, sin mandar el email. Sin terminal, con `--json` o emitiendo sin preguntar (`--emitir`, `emitir si` en la config) no pregunta: lo dice en los avisos.
- **Si dejás sin completar [tus datos de emisor](pdf.md#si-faltan-los-datos-del-emisor),** no hay PDF y el email no sale: no ofrece configurarlo y lo dice antes de **¿Emitimos?**.
- **Sale solo con CAE.** La vista previa muestra a quién se va a mandar y no manda nada. Un comprobante que ARCA rechazó, tampoco.
- **Una dirección mal escrita,** un asunto vacío o una variable que no existe frenan antes de emitir.
- **Si el email falla, el comprobante ya está emitido:** no lo emitas de nuevo. ARCLI no insiste solo; el error dice con qué [`arcli email enviar`](#mandar-uno-ya-emitido) mandarlo. El PDF queda guardado, por si preferís mandarlo vos.
- **En un lote,** los demás se mandan igual, salvo que falle la contraseña o la conexión con el servidor: ahí ARCLI no sigue probando.
- **Si queda [pendiente](cli-reference.md#comprobantes-pendientes),** al reintentarlo no se manda: hacelo después con `arcli email enviar`.

### Uno programado

```bash
arcli fc -m 150000 --cs --cfinal --programar 26/12 --email cliente@example.com
```

Se manda el día que [sale](cli-reference.md#comprobantes-programados), con su PDF, a las direcciones que pusiste al programarlo. También con `--asunto`, o con `"email"` y `"asunto"` en `--cargar`.

- **Para programarlo, el email tiene que andar:** si no está configurado, o faltan tus datos para el PDF, no queda programado. En una terminal ofrece completarlo ahí.
- **Antes de confirmar** dice a quién va. Después lo ves con `arcli programadas ver <id>`.
- **Todos los meses** (`--repetir mensual`): cada uno va a las mismas direcciones, hasta que lo canceles.
- **Sale una sola vez.** Si falla, el comprobante ya está emitido y ARCLI no insiste: lo dicen el resultado, la notificación y el registro, con el `arcli email enviar` para mandarlo.
- **Si el comprobante no sale ese día** o queda sin confirmar, cuando lo resuelvas el email no se manda solo. ARCLI dice con qué comando mandarlo.
- **Si la computadora se apaga justo después de emitirlo,** el email puede no salir, y no se repite: mandalo con `arcli email enviar`.
- **En el [modo interactivo](modo-interactivo.md#programar-para-otro-día),** al programar pregunta si lo mandás por email y a qué dirección.
- **Desde un programa de IA** todavía no se puede programar con email.

### Mandar uno ya emitido

```bash
arcli email enviar fc 125 --email cliente@example.com
```

Manda la factura C número 125 con su PDF y el mismo asunto y cuerpo que al emitir. No emite nada. Sirve para cualquier tipo: A, B y C, también FCE, notas y recibos, y la `E` con sus notas.

- **Sin el email configurado, o con `--borrador`,** no se manda: se abre un [borrador](#sin-dar-tu-contraseña). Lo que sigue es del envío automático.
- **`--email` es obligatorio.** Varias direcciones, separadas por coma. `--asunto` cambia el asunto de ese email.
- **Busca el comprobante y hace el PDF como [`arcli pdf generar`](pdf.md#pdf-de-un-comprobante-ya-emitido),** con las mismas opciones: `--pv`, `--receptor-nombre`, `--descripcion`… Si al PDF le falta algún dato (pasa si no lo emitiste con ARCLI en esta computadora), en una terminal muestra los avisos y pregunta antes de mandarlo. Sin terminal o con `--json` lo manda igual, con los avisos en el resultado: ahí mirá antes con `arcli pdf generar`.
- **Primero controla** las direcciones, el asunto y, sin terminal o con `--json`, la configuración del email (`EMAIL_NOT_CONFIGURED`).
- **Si no sale, termina con error** y dice dónde quedó el PDF. Con `EMAIL_UNCERTAIN` puede haber salido: fijate si llegó antes de repetirlo.
- **Si el servidor no acepta una dirección,** a las demás sale igual y dice a cuál no.

### Desde el modo interactivo

En **Configuración → Email** ves cómo está, lo configurás y mandás uno de prueba. Al [programar uno para otro día](#uno-programado) podés pedir que salga por email. Al emitir con PDF, [pregunta si lo mandás](modo-interactivo.md#email), y en **Consultas → Mis comprobantes** está **Mandar por email** para uno ya emitido; sin el email configurado, las dos ofrecen abrir un borrador o configurarlo. En producción propone la dirección de la ficha del cliente; en testing, la tuya si el email está configurado (sin cuenta, el campo arranca vacío), y podés cambiarla.

### El asunto y el cuerpo

Sin tocar nada, ARCLI arma los dos con los datos del comprobante. Para cambiar el asunto de uno, `--asunto` (o `"asunto"`). Para cambiarlos siempre:

```bash
arcli config establecer email.asunto "{tipo} {numero} de {emisor}"
arcli config establecer email.cuerpo "Hola, {receptor}. Te mando el comprobante por {total}."
arcli config establecer email.copia si   # que te llegue una copia oculta: tu cliente no la ve
```

Entre llaves podés usar `{tipo}`, `{numero}`, `{emisor}`, `{cuit}`, `{receptor}`, `{total}`, `{fecha}` y `{vencimiento}`. En testing, el asunto y el cuerpo empiezan con `[PRUEBA]`.

## Con Gmail

Google no deja usar la contraseña de tu cuenta desde otros programas. Hay que crear una **contraseña de aplicación**: 16 letras que sirven solo para esto y que podés borrar cuando quieras.

1. Entrá a [tu cuenta de Google](https://myaccount.google.com/security) y activá la verificación en 2 pasos, si no la tenés.
2. Abrí [Contraseñas de aplicaciones](https://myaccount.google.com/apppasswords).
3. Escribí un nombre, por ejemplo `ARCLI`, y tocá **Crear**.
4. Copiá las 16 letras y pegalas en `arcli email configurar`. Da igual si van con espacios.

También sirve para el email de una empresa que se abre en Gmail (Google Workspace).

**Si Google no te deja crearla**, [puede ser](https://support.google.com/accounts/answer/185833) porque:

- La verificación en 2 pasos está apagada, o usa solo llaves de seguridad.
- La cuenta es de un trabajo, una escuela u otra organización que no lo permite: preguntale a quien la administra.
- La cuenta tiene la Protección avanzada.

**Si cambiás la contraseña de tu cuenta**, Google borra las de aplicación: creá otra y volvé a correr `arcli email configurar`.

## Con Outlook, Hotmail o Microsoft 365

- **Outlook.com y Hotmail:** no se puede. Microsoft [ya no acepta](https://support.microsoft.com/office/c5d65390-9676-4763-b41f-d7986499a90d) una contraseña desde otros programas. Usá una casilla de Gmail o de otro proveedor.
- **Microsoft 365 (el de una empresa):** puede que no ande, o que deje de andar. Depende de cómo lo tenga configurado la empresa, y Microsoft [lo está retirando](https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online): las fechas ya cambiaron varias veces, así que mirá ahí las de hoy. ARCLI te avisa y te deja probar.

## Con otro proveedor

Para el email de tu dominio o un servicio de envíos (como Resend o Brevo), elegí **Otro**. Los datos los da tu proveedor, casi siempre en una página que se llama "SMTP":

| Dato       | Qué es                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------- |
| Servidor   | Un nombre como `smtp.miempresa.com`, sin `https://` ni el puerto                              |
| Puerto     | `587`, salvo que te digan `465`                                                               |
| Usuario    | Casi siempre es tu email. En un servicio de envíos puede ser otra cosa, como una palabra fija |
| Contraseña | La de esa casilla, o la clave que te da el servicio                                           |

## La contraseña

- Queda en `email.clave`, un archivo aparte en la [carpeta de la config](configuration.md#ubicación-del-archivo). La config guarda solo la ruta, y ARCLI no la muestra nunca: ni en pantalla, ni con `--json`, ni en un error.
- En macOS y Linux ese archivo lo puede leer solo tu usuario (`0600`). En Windows hereda los permisos de tu carpeta de usuario; si configurás un archivo tuyo que está fuera de ella, ARCLI avisa que otros usuarios lo podrían leer.
- El archivo no está cifrado: quien entre a tu computadora con tu usuario lo puede leer. Por eso conviene una contraseña de aplicación, que se puede borrar sin tocar tu cuenta.
- Si antes usabas un archivo tuyo, `arcli email configurar` no lo borra: te dice dónde quedó.
- Para dejar de usarla, borrá el archivo y corré `arcli config eliminar email.claveArchivo`. En Gmail, borrala también en tu cuenta.

ARCLI le manda la contraseña al servidor solo con la conexión cifrada y el certificado verificado. Si alguna de las dos cosas falla, no manda nada.

## Sin preguntas

`arcli email configurar` necesita una terminal y no anda con `--json`. Para un servidor o un script, guardá la contraseña en un archivo que solo puedas leer vos y cargá las claves:

```bash
arcli config establecer email.servidor smtp.miempresa.com
arcli config establecer email.usuario facturas@miempresa.com
arcli config establecer email.claveArchivo ~/smtp.clave
arcli email probar --json
```

Todas las claves, en [Configuración](configuration.md#email).

## Si no sale

[Problemas frecuentes](troubleshooting.md#email) tiene cada error y cómo arreglarlo.
