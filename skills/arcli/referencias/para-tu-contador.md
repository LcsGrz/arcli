# Mensaje para tu contador

Completá lo que está entre corchetes y mandá el texto, por email o WhatsApp, junto con el archivo que termina en `.csr`. No mandes ningún otro archivo de esa carpeta.

```text
Hola:

Quiero hacer mis facturas con un programa que se llama ARCLI, que corre en mi computadora y se conecta con ARCA (ex AFIP). Para eso ARCA me tiene que dar un "certificado", que es como una credencial del programa. ¿Me ayudás a sacarlo? Es para mi CUIT [CUIT].

Te mando: un archivo que termina en .csr. Es el pedido del certificado.

Necesito que me devuelvas:
- El certificado: un archivo que termina en .crt.
- El número del punto de venta que quede creado.

Los pasos en la página de ARCA, siempre actuando en nombre de mi CUIT:

1. En "Administración de Certificados Digitales", tocá "Agregar alias", poné el nombre arcli, subí el archivo .csr que te mandé y confirmá. Después tocá "Ver" en ese nombre y descargá el certificado. Si no te aparece ese servicio, se suma desde "Administrador de Relaciones de Clave Fiscal": Adherir Servicio, ARCA, Servicios Interactivos.

2. En "Administrador de Relaciones de Clave Fiscal", autorizá ese certificado a estos servicios, uno por vez: "Nueva Relación", buscar el servicio en ARCA, Web Services; en "Representante" elegí el "Computador Fiscal" que se llama arcli y confirmá.
   - Facturación Electrónica (wsfe). Es el imprescindible.
   - Constancia de inscripción (ws_sr_constancia_inscripcion). Sirve para saber la condición de IVA de mis clientes.
   [Si exporta: - Factura Electrónica de Exportación (wsfex).]

3. En "Administración de puntos de venta y domicilios", entrá a "A/B/M de puntos de venta" y agregá uno nuevo, con un número que no se use en otro sistema. En "Sistema" elegí "Factura Electrónica - Monotributo - Webservices" o, si soy responsable inscripto, "RI IVA - Aplicativo y Webservices". El punto de venta que se usa para facturar desde la página de ARCA no sirve.

Mi clave privada no hace falta: es un archivo que queda solo en mi computadora y no se manda nunca, así que no me la pidas. Tampoco necesito que me pidas mi clave fiscal por mensaje.

¡Gracias!
```
