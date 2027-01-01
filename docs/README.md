# Documentación de ARCLI

[← README](../README.md)

También en el [sitio de documentación](https://arcli.com.ar/), con buscador.

## Empezar

1. [Instalación y primeros pasos](../README.md#instalación): instalar y configurar.
2. [Certificado de testing](certificado-testing.md): para probar sin validez fiscal ([guía completa](certificado-testing-completa.md)).
3. [Certificado de producción](certificado-produccion.md): para facturar de verdad, con el punto de venta para web service ([guía completa](certificado-produccion-completa.md)).
4. [Cambiar de entorno](entornos.md): testing y producción, y el checklist antes de la primera factura real.
5. [Cómo funciona](mental-model.md): del dato al CAE, qué hacer [si se corta internet](mental-model.md#si-se-corta-internet-o-arca-no-contesta) y qué queda guardado en tu computadora.

## Formas de uso

- [Asistente](formas-de-uso/asistente.md): `arcli` sin nada más, paso a paso ([guía completa del modo interactivo](modo-interactivo.md)).
- [Comandos](formas-de-uso/comandos.md): todo en una línea, para facturar seguido o automatizar.
- [Con IA](formas-de-uso/con-ia.md): se lo pedís a tu asistente de IA ([guía completa](automatizar-con-ia.md)).
- [Conectar ARCLI con Claude u otro programa de IA](conectar-con-ia.md): para preguntarle cuánto facturaste, sin usar la terminal.

## Comprobantes

- [¿Qué comprobante me toca?](comprobantes/README.md): una página por comprobante, con un ejemplo y todas sus opciones.
- Recetas por perfil: [monotributo](comprobantes-monotributo.md) y [responsable inscripto](comprobantes-responsable-inscripto.md).
- [Notas de crédito y débito](notas-credito-debito.md)
- [Factura de Crédito Electrónica (FCE)](fce.md)
- [Exportación: Factura E y sus notas](exportacion.md)

## Más

- [Consultas](consultas.md): últimos comprobantes, estado de ARCA, tablas, padrón y constatar un comprobante que recibiste.
- [Cuánto facturaste en un período](consultas.md#comprobantes-de-un-período), con su total y para exportar.
- [Cuánto te queda del tope del monotributo](consultas.md#cuánto-te-queda-del-tope-del-monotributo) (experimental).
- [Importar lo que facturaste en la web de ARCA](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca).
- [Libro IVA Digital](consultas.md#libro-iva-digital): los archivos de ventas del mes.
- [Cierre de mes](consultas.md#cierre-de-mes): la lista, los PDF y el Libro IVA de un mes en una carpeta, y qué falta.
- [Comprobantes pendientes](cli-reference.md#comprobantes-pendientes): los que quedaron sin confirmar o sin enviar.
- [Clientes](clientes.md): la agenda de clientes de esta computadora, con `arcli clientes`.
- [Ítems](items.md): lo que vendés siempre, con su precio, y cómo aumentar o reducir todos juntos, con `arcli items`.
- [Email](email.md): mandar los comprobantes por email y configurar desde qué casilla.
- [WhatsApp](whatsapp.md): abrir el chat del cliente con el mensaje de un comprobante.
- [PDF de comprobantes](pdf-en-corto.md): cómo se activa, dónde queda y cómo generar el de uno ya emitido ([guía completa](pdf.md): leyendas, datos opcionales y la E).
- [Lotes, JSON y automatización](lotes-y-json.md)
- [Usar ARCLI desde tu backend](usar-desde-backend.md): correrlo como proceso desde Python, PHP o Node, sin emitir dos veces.

## Herramientas

Funcionan en el [sitio](https://arcli.com.ar/herramientas/que-factura/), sin instalar nada.

- [Qué factura te toca](herramientas/que-factura.md): A, B, C o E, según qué sos y a quién le vendés.
- [Tu categoría del monotributo](herramientas/monotributo.md): con lo que facturaste, la categoría, la cuota y cuánto te queda.
- [Revisar un CUIT](herramientas/revisar-un-cuit.md): si está bien escrito.
- [Sacar o sumar el IVA](herramientas/sacar-el-iva.md): de un total o de un precio sin IVA.

## Referencia

- [Comandos y flags](comandos.md): todos los comandos, en una página ([referencia completa del CLI](cli-reference.md)).
- [Configuración](configuration.md): claves, ubicación del archivo y variables de entorno.
- [Entrada y salida](input-output.md): JSON de entrada, JSON de salida y formato de errores.
- [Reglas de validación](validation-rules.md): qué valida ARCLI y qué rechaza ARCA.
- [Glosario](glossary.md): CAE, WSAA, punto de venta y demás términos.
- [Limitaciones](limitations.md): qué no hace y por qué.
- [Qué se probó y qué no](que-se-probo.md): qué comprobantes se emitieron de verdad contra ARCA.
- [llms.txt](../llms.txt): referencia condensada para agentes de IA con acceso a terminal.

## Ayuda

- [Problemas frecuentes](troubleshooting.md): errores frecuentes, causa y solución.
- [CHANGELOG](../CHANGELOG.md): novedades de cada versión.

## Para contribuir

- [Guía de desarrollo](development.md): entorno local, scripts, tests, CI y releases.
- [Arquitectura](architecture.md): capas, flujo de una emisión y cómo extender el CLI.
- [Design system](design-system.md): paneles, colores, símbolos, formatos y textos de la terminal.
- [Design system del sitio](design-system-sitio.md): tokens, componentes, marcas de Markdown y CSS de arcli.com.ar.
- [CONTRIBUTING](../CONTRIBUTING.md): flujo de trabajo y reglas del contrato público.
- [SECURITY](../SECURITY.md).
