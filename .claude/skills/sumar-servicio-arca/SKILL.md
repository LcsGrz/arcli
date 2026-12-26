---
name: sumar-servicio-arca
description: Suma un web service de ARCA (ex AFIP) al SDK propio (packages/sdk) a partir de su WSDL - dirección, qué operaciones escriben, código generado, prueba en testing y documentación. Usala cuando se pide agregar o completar un servicio en @arcli/sdk, o cuando ARCA cambió el WSDL de uno que ya está.
---

# Sumar un servicio de ARCA al SDK

El código de cada servicio se genera del WSDL. Lo que se piensa a mano es una entrada en `packages/sdk/scripts/services.mjs`: la dirección, el título y **qué operaciones escriben**. Ese último dato es el que importa: decide qué se puede cancelar y qué queda afuera en solo lectura.

Todo va en `src/arca/`, con los nombres de ARCA. Una ayuda con nombres claros es otra tarea, en `src/helpers/`.

## 1. Encontrar el servicio

En el [catálogo de ARCA](https://www.arca.gob.ar/ws/documentacion/catalogo.asp) está el manual vigente. De ahí salen:

- la dirección de testing y la de producción (`pdftotext -layout manual.pdf - | grep -oiE 'https?://[^ ]+'`);
- el nombre para pedir el ticket, en la parte de WSAA. Es la clave de la entrada en `services.mjs`, tal cual, también las mayúsculas (`wEnysa`, pero `wgesinv`). Si hay certificado de testing, confirmalo pidiendo el ticket: `coe.notAuthorized` quiere decir que el nombre existe; `wsn.notFound`, que no;
- qué hace cada operación, y quién puede usar el servicio.

Fijate con `file manual.pdf` que lo que bajaste sea un PDF: a veces el enlace del catálogo está roto y baja una página de error. En ese caso buscá una copia del mismo enlace en [Internet Archive](https://web.archive.org) y anotá en el informe qué versión usaste y cuál es la vigente, para repasarlo cuando vuelva.

**Listo cuando:** `curl -s '<dirección>?wsdl'` devuelve un XML `definitions` en los dos entornos. Si uno contesta 503 o no contesta, probá de nuevo más tarde. Si sigue así, `publishedIn` genera con el del otro entorno, y `vigilar` avisa cuando aparezca el que falta. Si el WSDL trae los tipos o las operaciones en otro archivo, `vigilar` los pone adentro del que guarda. Si da 404, la dirección es otra; no la adivines, buscala en el manual.

## 2. Sumar la entrada

En `packages/sdk/scripts/services.mjs`, por orden alfabético: `title`, `url` (con `at(JAVA, …)`, `at(NET, …)` o `at(PADRON, …)` si el servidor es uno de esos) y `writes`.

En `writes` va cada operación que emite, informa, acepta, anula, confirma o modifica algo en ARCA. Se decide **leyendo el manual**, no por el nombre: `consumirComunicacion`, de `veconsumerws`, parece una lectura y da la comunicación por leída, con efecto legal. Mirá también las validaciones, la respuesta y el historial de cambios del manual. Que una operación conteste como una consulta no prueba que solo lea. Si el manual no alcanza para saberlo, va en `writes`.

**Ningún test detecta una mala clasificación**: solo esta lectura.

La expresión `READS` reconoce los nombres que solo leen. Si una consulta tiene otro nombre, va en `reads`, en la entrada del servicio; sumá un prefijo a `READS` solo si es seguro para todos. Si reconoce una operación que está en `writes`, gana `writes`, y `generar` no avisa si falta ahí: revisá qué nombres nuevos reconoce, también los que empiezan con `consultar` (dos de `wscec` dan de alta una consulta en ARCA).

## 3. Bajar y generar

```bash
bun run --filter @arcli/sdk vigilar --guardar <servicio>
bun run --filter @arcli/sdk generar
```

`vigilar --guardar` muestra el servicio nuevo como un cambio y sale con 0 si bajó todo. `generar` frena si algo no cierra. Cada mensaje tiene su arreglo:

| Dice                                       | Qué hacer                                                                                                                                                                         |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `¿X consulta o escribe?`                   | Clasificarla en `writes`, en `READS` o en `reads` (paso 2)                                                                                                                        |
| `No encuentro la credencial de X`          | Ver cómo se llaman el token, la firma y el CUIT en el WSDL, y sumarlos en `findCredential` (`src/arca/services/wsdl.ts`), con un test. Si el servicio no pide CUIT, `withoutCuit` |
| `X es distinto en testing y en producción` | Comparar los dos WSDL. Si uno viene sin tipos, `brokenTypes`                                                                                                                      |
| `No conozco X`                             | El lector no soporta esa parte de WSDL: se agrega en `wsdl.ts`, con un test. No se edita el WSDL guardado                                                                         |

`types.ts`, `definition.ts` y `services/index.ts` no se tocan a mano.

## 4. Revisar lo generado

- En `types.ts`, cada operación con `Write` está en `writes` y el resto es de verdad una consulta. Repasalas una por una con el manual abierto.
- La credencial no aparece en lo que recibe cada operación.
- `git status --short` y `git diff --stat` (el segundo no muestra las carpetas nuevas): los servicios que ya estaban no cambiaron.

## 5. Probar

1. En `scripts/__tests__/generate.test.mjs`, las cantidades: servicios, operaciones, las que escriben y las que van sin credencial (la de estado y el login).
2. En `src/arca/services/__tests__/services.arca.ts`, la operación de estado (`dummy` o parecida). Corre contra testing sin certificado: `bun run test:arca packages/sdk/src/arca/services`. Puede fallar por otro servicio caído: para ver solo el tuyo, `-t <servicio>`.
3. Una consulta con certificado, si está autorizado en testing: se suma a `src/helpers/__tests__/queries.arca.ts`, con las variables de `login.arca.ts`.

Las operaciones que escriben se prueban solo en testing. Nunca en producción.

**Si testing no contesta** (`PLAZO_VENCIDO`, 503): no es un error del SDK. Repetí más tarde y, si sigue, dejá anotada la fecha.

**Si el certificado no está autorizado** (`SERVICIO_NO_AUTORIZADO`): lo autoriza en WSASS quien tiene la clave fiscal. No lo busques por otro lado. El servicio se suma igual, y la documentación dice que se probó solo el estado.

**Si ni el estado se pudo probar**, también se dice: nunca queda como probado algo que no se corrió.

## 6. Documentar y verificar

- En `packages/sdk/README.md`, la tabla de "Usar un servicio" (qué es y qué se probó) y la cantidad de servicios de la introducción.
- Buscá el nombre del servicio en el README y en los tests (`grep -rn <servicio> packages/sdk`): si era el ejemplo de "un servicio que no está", cambialo por otro que siga afuera.
- `bun run --filter @arcli/sdk referencia`, que rearma `packages/sdk/docs` y toma de esa tabla qué se probó.
- `bun run lint`, `bun run typecheck`, `bun run --filter @arcli/sdk build` y `bunx vitest run packages/sdk`.

**Listo cuando:** pasa todo eso, y el informe dice qué operaciones escriben y por qué, qué se probó contra testing y qué no.
