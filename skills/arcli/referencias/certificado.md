# Sacar el certificado de ARCA

El certificado es lo que le permite a ARCLI hablar con ARCA. Guías con capturas: [producción](https://arcli.com.ar/empezar/certificado-produccion/) y [testing](https://arcli.com.ar/empezar/certificado-testing/). Si la persona se pierde en la web de ARCA, pasale la que corresponda.

Un paso por mensaje. En la web de ARCA los clics los hace ella, con su clave fiscal (nivel 3): no se la pidas. No abras ni muestres archivos `.key`.

## Antes

1. **Para qué.** Para facturar de verdad, producción; para probar, testing. Son dos certificados distintos. Los comandos de abajo son de producción: en testing, `--testing`.
2. **Qué hay.** `arcli config revisar --json`. Si falta el CUIT, `arcli config establecer cuit <CUIT>`. Si ya hay un certificado que no vence pronto, no saques otro.
3. **Quién hace el trámite.** Si lo hace su contador, generá vos el pedido (paso 2), completá el mensaje de [para-tu-contador.md](para-tu-contador.md) con su CUIT y el `alias`, y dáselo para que lo mande con el archivo de `rutaCsr`. Cuando tenga el `.crt`, seguí en el paso 5; el punto de venta que le pase se guarda como en el paso 7.

## Pasos en producción

1. **Habilitar el administrador de certificados** (una sola vez). En **Administrador de Relaciones de Clave Fiscal**: Adherir Servicio → ARCA → Servicios Interactivos → **Administración de Certificados Digitales**, y confirmar.
2. **Generar el pedido.** Lo corrés vos:

   ```bash
   arcli certificado generar --produccion --json
   ```

   Decile dónde quedó el archivo del pedido (`rutaCsr`). Con `CERTIFICATE_REQUEST_PENDING` ya había uno sin terminar: seguí `sugerencia` y no lo reemplaces sin preguntar.

3. **Subirlo.** En **Administración de Certificados Digitales**: **Agregar alias**, poner el `alias` que devolvió el paso 2, elegir el archivo con **Examinar…** y confirmar.
4. **Bajar el certificado.** En la lista, **Ver** en ese alias y descargarlo. Pedile dónde quedó.
5. **Cargar el certificado.**

   ```bash
   arcli certificado importar produccion.crt --json
   ```

   Comprobá `cuit`, `entorno` y `vence`, y contáselo. Con `CERTIFICATE_REPLACE_CONFIRMATION`, preguntá antes de sumar `--reemplazar`.

6. **Autorizar los servicios.** En **Administrador de Relaciones**: **Nueva Relación** → Buscar servicio → ARCA → Web Services → el servicio; en Representante, elegir el **Computador Fiscal** del certificado y confirmar. Una relación por servicio. Siempre `wsfe` (Facturación Electrónica); conviene `ws_sr_constancia_inscripcion` (Constancia de inscripción); los demás, en <https://arcli.com.ar/empezar/certificado-testing/#qué-servicios-autorizar>.
7. **Punto de venta.**

   ```bash
   arcli parametros puntos-venta --produccion --json
   ```

   Si no hay ninguno: **Administración de puntos de venta y domicilios** → A/B/M de puntos de venta → Agregar, con un número que no use en otro sistema. En Sistema, "Factura Electrónica - Monotributo - Webservices" o, si es responsable inscripto, "RI IVA - Aplicativo y Webservices". El de Factura en línea no sirve. Guardá el número:

   ```bash
   arcli config establecer puntoVenta 2
   ```

8. **Comprobar.**

   ```bash
   arcli estado --produccion --json
   ```

   Con `listo` en `true` ya puede facturar. Si falló, `sugerencia` dice qué falta: un servicio recién autorizado puede tardar unos minutos. Si autorizaste el padrón, probalo con `arcli padron <su CUIT> --produccion --json`.

## En testing

Cambian estos pasos: el 3 y el 4 se hacen en **WSASS - Autoservicio de Acceso a WebServices** ("Nuevo Certificado", pegar el `csr` entero y guardar lo que devuelve en `testing.crt`), y el 6 también, con "Crear autorización a servicio". No hace falta crear punto de venta: ARCA no lo controla en testing.
