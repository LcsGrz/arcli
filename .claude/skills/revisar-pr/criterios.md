# Criterios de revisión de arcli

Lo que miramos en un PR. Las reglas generales están en [AGENTS.md](../../../AGENTS.md) y [CONTRIBUTING.md](../../../CONTRIBUTING.md): leelos primero y aplicalos también. Acá están las que no se ven en esos archivos y salieron de revisar PRs reales.

Un hallazgo es un caso concreto que se rompe o una regla concreta que no se cumple, con archivo, línea y forma de comprobarlo. Las preferencias de estilo que no están escritas acá ni en el código de al lado no son hallazgos.

## El problema

- **Causa real:** el diagnóstico del PR se sostiene con evidencia y el cambio ataca la causa, no el síntoma. Buscá en `@arcasdk/core` y en la documentación de ARCA si el problema es de ellos (en #67, el error 1606 era del SDK).
- **Códigos de ARCA:** cada código, regla o texto que el cambio atribuye a ARCA coincide con lo que contesta ARCA según `src/cli/__tests__/e2e/arca-rules.arca.ts` y el código que ya lo resuelve, no solo con el manual. En #433, la tabla de rechazos de la E le daba a la 1604 y a la 2053 un significado del manual que no era el que devuelve ARCA, y la sugerencia llevaba a corregir otra cosa.
- **Medida justa:** el efecto del cambio alcanza lo que el problema necesita. Si relaja una protección, afloja una validación o amplía un default, tiene que estar justificado que no alcanzaba con menos.
- **Todos los caminos:** buscá cada lugar que comparte el comportamiento que se cambia. Los comprobantes pasan por varios servicios (`wsfe`, `wsfex`, `wsfecred`, constancia, padrón) y entornos (testing y producción): cada uno se arregla o se justifica por qué no.
- **Alcance:** el diff no trae cambios ajenos al problema, y los comprobantes del CLI siguen dentro del alcance de `AGENTS.md` (el SDK propio no tiene ese límite).

## Paridad entre superficies

Todo lo que el CLI hace por flags existe también en lo demás. Es lo que más veces faltó (#67, #78). Por cada comando, flag o comprobante nuevo o cambiado, recorré:

- Modo interactivo (`src/cli/interactive/`), incluidos "repetir" y los selectores de comprobante asociado.
- `--json`, la vista previa y `--cargar` (lote y comprobante suelto).
- `--ayuda`, la tabla de atajos, `arcli ejemplos` y el autocompletado.
- PDF: datos, plantilla y QR, comparados con el comprobante real de ARCA cuando se pueda.
- Lo que asume todas las letras: descripciones, errores y reglas de ayuda que dicen "A, B o C" (`arcli recibo` solo tiene C).

## Diseño

- **Una sola fuente:** los datos salen del mapa o catálogo que ya existe, sin tablas paralelas (#78).
- **Componentes de pantalla:** lo que se dibuja usa el componente de [Componentes](../../../docs/design-system.md#componentes) que corresponde, en vez de armarlo de nuevo (pasó con el paginador y las flechas de lo que queda afuera). Un panel, una lista o un aviso armados a mano en un presenter o un flujo, cuando el catálogo tiene uno, es un hallazgo. Un componente nuevo de `src/ui/components` está en el catálogo, con su escena del storybook.
- **Sin defaults inventados:** nada específico del emisor hardcodeado; va a una clave de config más un flag (`620900` en #67).
- **Precedencia completa:** flag, JSON y config, y una forma de omitir el valor configurado para un comprobante puntual (#74).
- **Flags que no aplican:** en `factura <letra>` se saltean con aviso; en los atajos estrictos son opción desconocida (#67).

## Errores

- Código de error estable y sugerencia que dice qué hacer. La falta de autorización a un servicio tiene su `*_SERVICE_NOT_AUTHORIZED`, no `UNEXPECTED_ERROR` (#67).
- Si falla una llamada que emite, `EMISSION_UNCERTAIN`, nunca una invitación a reintentar que pueda duplicar.
- Español con tildes y voseo, igual que el resto de la salida.

## SDK propio (`packages/sdk`)

- **Dos partes separadas:** `arca/` dice lo que dice ARCA, con sus nombres y sus códigos. Una regla, un nombre o un valor por defecto nuestro va en `helpers/`. Un dato que el SDK completa solo, dentro de `arca/`, es un hallazgo.
- **Una emisión no se reintenta sola:** buscá cada `catch`, bucle o espera que pueda volver a mandar un pedido que emite, informa o acepta algo en ARCA. Tampoco se cancela una vez enviada. Si no se sabe qué pasó, el resultado es `dudoso`, con el número para consultarlo.
- **Lo generado no se edita:** un cambio a mano en `definition.ts`, `types.ts` o `services/index.ts` se pierde al volver a generar; se cambia el generador o el WSDL.
- **Sin ataduras a ARCLI:** no importa `src/` ni `@arcasdk/core`, no lee la config de ARCLI y no escribe en la terminal.

## Tests

- Cubren el comportamiento nuevo y el caso límite, y fallan sin el arreglo.
- Afirman lo que ve quien usa el CLI o lo que recibe ARCA, antes que detalles de implementación. Un mock de ARCA solo prueba lo que el mock supone: el cambio que depende de ARCA también se prueba contra ARCA.
- **Búsquedas y filtros:** los datos de prueba incluyen un nombre contenido en otro (NIGER y NIGERIA, DOMINICA y REPUBLICA DOMINICANA), y el caso se prueba contra el componente real, no solo contra el simulador de los tests de flujo: el simulador repite lo que supone el código (#257).
- Datos ficticios: sin CUITs, certificados ni respuestas reales.
- Andan en Linux, Windows y macOS: rutas, permisos y saltos de línea.

## Docs

- Recorré la tabla de `CONTRIBUTING.md` por cada cambio visible, como hace la skill `sincronizar-docs`. Un cambio suele caer en varias filas.
- **CHANGELOG:** la entrada está en `[Sin publicar]`, nunca en una versión ya publicada (#78). Va una entrada por funcionalidad, y los bugs del propio PR no llevan "Corregido" (#67). Dice qué cambia para quien usa el CLI, en su idioma. Si fue un aporte grande, lleva crédito.
- Lo que el comando dice en los docs coincide con lo que hace: corré los ejemplos nuevos.
