[← Documentación](README.md)

# Email

Configurá desde qué casilla manda ARCLI y probá que ande. Por ahora solo manda un email de prueba: los comprobantes todavía no salen por email.

```bash
arcli email configurar   # paso a paso
arcli email              # cómo está configurado y qué falta
arcli email probar       # te mandás un email de prueba
```

`arcli email configurar` pregunta desde qué email vas a mandar, pide la contraseña sin mostrarla y, al final, ofrece mandar la prueba. Hasta que escribís la contraseña no guarda nada: si lo cerrás antes, queda todo como estaba.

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
- En macOS y Linux ese archivo lo puede leer solo tu usuario (`0600`). En Windows hereda los permisos de tu carpeta de usuario.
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
