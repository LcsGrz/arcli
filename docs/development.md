[← Documentación](README.md)

# Desarrollo

Cómo trabajar en ARCLI localmente, probarlo y publicar una versión. Para entender el código, ver [Arquitectura](architecture.md). Para el flujo de contribución, [CONTRIBUTING](../CONTRIBUTING.md).

## Entorno

Requiere Node.js 22.22.1 o superior y [Bun 1.5](https://bun.com/). Bun instala las dependencias y corre las herramientas (lint, formato, tipos); el CLI y los tests corren con Node, que es el que tiene quien usa ARCLI: `bun run test` es vitest, no `bun test`. No mezcles gestores de paquetes ni lockfiles.

```bash
git clone https://github.com/LcsGrz/arcli.git
cd arcli
bun install
bun run dev --ayuda
```

`bun run dev <comando>` corre el CLI desde `src/` sin compilar. Por ejemplo: `bun run dev fc -m 1000 --cs --cfinal`.

### Config de desarrollo

`bun run dev` no usa tu configuración real de ARCLI: usa una carpeta propia, `arcli-dev`, en la carpeta de configuración del sistema, para que lo que pruebes no toque tu config, tus tickets ni tus certificados. Es solo testing.

| Sistema | Carpeta de `bun run dev`                                              |
| ------- | --------------------------------------------------------------------- |
| macOS   | `~/Library/Preferences/arcli-dev`                                     |
| Linux   | `$XDG_CONFIG_HOME/arcli-dev` (sin la variable, `~/.config/arcli-dev`) |
| Windows | `%APPDATA%\arcli-dev\Config`                                          |

`bun run dev config ruta` muestra cuál es. La primera vez se crea sola; cargá tu CUIT, el punto de venta y un certificado de testing. Para uno nuevo, generá el pedido en esa carpeta, subilo a ARCA ([Cómo obtener los certificados](obtencion-certificados.md)) e importá el `.crt` que te devuelve:

```bash
bun run dev config establecer cuit 20123456789
bun run dev config establecer puntoVenta 1
bun run dev certificado generar --testing
bun run dev certificado importar ./testing.crt --testing
bun run dev config revisar
```

`importar` valida el certificado contra la clave que generó `generar` en esa misma carpeta. Si ya tenés un certificado de testing, apuntá a sus archivos con `bun run dev config establecer cert.testing <ruta>` y `bun run dev config establecer key.testing <ruta>`.

No copies ahí los certificados de producción. Si la carpeta tiene `entorno produccion` o un certificado de producción (`cert.produccion`, `key.produccion` o los de `exportacion`), o el comando pide producción (`--produccion`, `config establecer entorno produccion`), `bun run dev` frena antes de correr y dice cómo arreglarlo en una caja de error. `bun run dev config …` y `bun run dev storybook` andan igual, para poder revisarla y arreglarla.

Con `ARCLI_CONFIG_DIR` definida, `bun run dev` usa esa carpeta (con el mismo freno). Si la carpeta tiene varios CUIT, mira la config de cada uno: alcanza con que uno tenga producción para frenar. Para probar con tu configuración real, a propósito, `bun run dev:prod <comando>`: corre igual que `bun run dev`, sin `ARCLI_CONFIG_DIR` aunque la tengas definida, y avisa en stderr, en una caja de advertencia, que usa la real. Usa el entorno que tenga esa config (puede ser testing) y no lleva el freno de producción. El wrapper es `scripts/dev/dev.mjs`, con sus tests en `scripts/dev/__tests__/`. Corre antes de tsx y no puede usar los paneles de `src/ui`: sus cajas salen de `scripts/dev/aviso.mjs`, que copia el aspecto de `attentionPanel` y `errorPanel` y tiene un test que lo compara con el tema.

## Scripts

| Script                          | Qué hace                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev`                   | Corre el CLI desde el código fuente, con la [config de desarrollo](#config-de-desarrollo)                                                               |
| `bun run dev:prod`              | Lo mismo, con tu configuración real de ARCLI                                                                                                            |
| `bun run datos:ejemplo`         | Siembra datos de ejemplo (solo testing); sin `ARCLI_CONFIG_DIR`, en tu carpeta de datos real                                                            |
| `bun run build`                 | Compila TypeScript a `dist/`                                                                                                                            |
| `bun run typecheck`             | Chequeo de tipos de código y tests                                                                                                                      |
| `bun run test`                  | Suite de Vitest                                                                                                                                         |
| `bun run test:coverage`         | Suite con cobertura (falla si baja de los pisos configurados)                                                                                           |
| `bun run test:bun`              | La misma suite con el runner de Bun (`bun test --parallel`); el CI la corre una vez para que siga andando en los dos                                    |
| `bun run test:e2e`              | Tests de punta a punta sobre el `dist/` compilado (antes, `bun run build`)                                                                              |
| `bun run test:arca`             | Tests contra ARCA testing con tu config; solo local (antes, `bun run build`)                                                                            |
| `bun run lint`                  | `bun lint` (las reglas de `eslint.config.mjs`), `bun fmt` (formato de Prettier) y los guardarraíles (`lint:eslint`, `lint:prettier`, `lint:guardrails`) |
| `bun run lint:guardrails`       | Código muerto, duplicación, ciclos, ast-grep, lockfile y licencias (ver [Guardarraíles](#guardarraíles))                                                |
| `bun run lint:ast-grep`         | Las reglas de ARCLI que no cubre ESLint, con sus casos de prueba; falla si aparece una coincidencia                                                     |
| `bun run lint:ast-grep:reporte` | Lista para explorar, sin bloquear: aserciones, errores genéricos y funciones espejo entre familias (ver [ast-grep](#ast-grep))                          |
| `bun run check:repo`            | Los tests del formato del CHANGELOG y de las docs al día con el código                                                                                  |
| `bun run lint:eslint:fix`       | Corrige lo que `bun lint` puede arreglar solo                                                                                                           |
| `bun run lint:prettier:fix`     | Formatea con `bun fmt`                                                                                                                                  |
| `bun run docs:comprobantes`     | Escribe `docs/comprobantes/` desde `scripts/docs/comprobantes.ts`                                                                                       |
| `bun run docs:readme-iconos`    | Escribe `docs/assets/iconos/` desde `site/src/icons.ts` y los títulos del README                                                                        |
| `bun run contrato:actualizar`   | Regenera la lista del contrato público (`src/cli/__tests__/public-contract.txt`)                                                                        |
| `bun run monotributo:tabla`     | Actualiza la tabla de categorías incluida desde la página de ARCA (ver abajo)                                                                           |
| `bun run pack:check`            | Empaqueta `arcli` y `@arcli/pdf`, los instala en una carpeta temporal, dibuja un PDF y corre `arcli --version` y `--ayuda`                              |
| `bun run programa:armar`        | Arma ARCLI como [un solo programa](#un-solo-programa-prueba), sin Node, para el sistema donde corre                                                     |
| `bun run programa:probar`       | Los tests de punta a punta sobre ese programa, y el asistente en una terminal                                                                           |
| `bun run open-source:check`     | `typecheck`, `test:coverage`, `build`, publint de los dos paquetes, `test:e2e` y `pack:check`                                                           |

`tsconfig.json` tiene `noUncheckedIndexedAccess` (ARQ-15): leer `lista[i]` o `registro[clave]` da `T | undefined`, también en los tests. En los tests, `at`, `first` y `entry` de `src/testing/indices.ts` devuelven el elemento o fallan con un mensaje claro; no se tapa el `undefined` con `!` ni con `as`.

Husky corre `lint-staged` en cada commit: chequeo de tipos, ESLint, Prettier y los tests relacionados con lo modificado, con el límite de siempre: 30 s por test y por hook (`beforeEach`, `beforeAll` y los demás), igual en el CI (`vitest.config.ts`). Antes de cada push corre `lint:guardrails` y `check:repo` (unos 10 segundos), que miran el repo entero; no corre al borrar una rama ni al subir un tag. Los errores que solo aparecen en otro sistema operativo o en otra versión de Node los encuentra el CI.

### Guardarraíles

Controles baratos que corren con `bun run lint` (en el CI, en el job `lint y tipos`) y frenan que el código empeore sin que nadie lo note:

| Herramienta        | Qué controla                                                                                                                                                                                                                                                                                                                                         | Config                                | Si falla                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| knip               | Archivos, exports y dependencias sin usar, y dependencias usadas sin declarar. Una segunda corrida (`--production`) no cuenta los tests: falla con un export que solo usa un test                                                                                                                                                                    | `knip.jsonc`                          | Borrá lo que sobra (`bun run knip --fix` saca los `export` sin uso). Si el export existe para testear, marcalo con `/** @internal */`. Si es a propósito, sumalo a `ignore*` con el motivo en el PR |
| jscpd              | Copias textuales en `src/` (sin tests): falla si pasan del 0,4 % de las líneas (hoy 0,35 %)                                                                                                                                                                                                                                                          | `.jscpd.json`                         | Unificá la copia nueva. No detecta la misma lógica escrita distinto: eso se busca a mano ([estandares.md](estandares.md))                                                                           |
| dependency-cruiser | Ciclos de imports en `src/` y en cada paquete que existen al ejecutar (no los de `import type`)                                                                                                                                                                                                                                                      | `.dependency-cruiser.cjs`             | Mové lo compartido a un módulo que no dependa de ninguno de los dos. Las capas las controla ESLint                                                                                                  |
| ast-grep           | Formas de código que ESLint no controla: `console`, `parseFloat`, `toLocale*String` y el texto `N/D`, en `src/` y `packages/pdf/src` (sin tests). Antes corre los casos de prueba de cada regla                                                                                                                                                      | `sgconfig.yml`, `scripts/ast-grep/`   | El mensaje dice qué usar. Ver [ast-grep](#ast-grep)                                                                                                                                                 |
| lockfiles          | Que `bun.lock` y `site/bun.lock` (`scripts/lint/check-bun-lock.mjs`) solo bajen paquetes del registro de npm, con su integridad                                                                                                                                                                                                                      | script `lint:guardrails`              | Un paquete de otro origen en el lockfile: revisalo antes de aceptarlo                                                                                                                               |
| licencias          | Que toda dependencia de producción, también las indirectas y las de cada paquete de `packages/`, tenga una licencia de la lista permitida (`LICENCIAS_PERMITIDAS` en el script). Falla con GPL, AGPL, LGPL, SSPL, `UNLICENSED` o sin licencia declarada. Con `OR` alcanza una opción permitida (así pasa `node-forge`, que se usa bajo BSD-3-Clause) | `scripts/licenses/check-licenses.mjs` | Buscá otra dependencia. Si no hay, la excepción va en `EXCEPCIONES` del script, con la licencia exacta, la fecha y el motivo (`{ licencia, fecha, motivo }`), y la aprueba quien mantiene ARCLI     |
| publint            | Que el paquete publicado esté bien formado (`exports`, `bin`, archivos)                                                                                                                                                                                                                                                                              | —                                     | Corre en el CI y en `open-source:check`, después del build                                                                                                                                          |

#### Reglas que usan los tipos

Valen igual en `src/` y en `packages/*/src`. En todo el código, también en los tests, ESLint frena `any`, las promesas perdidas y un `switch` al que le falta un caso. Fuera de los tests suma lo [recomendado por typescript-eslint](https://typescript-eslint.io/users/configs#recommended-type-checked) y algunas reglas más, cada una con su motivo en `eslint.config.mjs`. Las que más aparecen:

- **`!`** (`dato!`): sigue con `undefined` si el dato falta. Si no puede faltar, en `src/` va `expected(dato, 'qué es')` (`src/lib/objects/expected.ts`), que falla y dice cuál; un paquete no importa de `src/`, así que tira su propio error. Donde el comprobante ya se mandó a ARCA y nadie atrapa ese error, no cortes: contemplá que falte.
- **`return promesa` dentro de un `try`**: el `catch` no se entera si falla. Va `return await`.
- **`as` a un tipo más angosto**: validá el dato o desactivá la regla en esa línea con el motivo (`// eslint-disable-next-line <regla> -- <motivo>`).
- **Una función exportada sin tipo de retorno**.

Lo estricto de TypeScript está en `tsconfig.base.json`, que usan el CLI y los paquetes: una opción nueva va ahí.

#### Deuda de lint registrada

Los `as` y los tipos de retorno que faltaban al sumar esas dos reglas están contados por archivo en `eslint-suppressions.json`: no fallan, y uno más en el mismo archivo sí. No sumes deuda nueva ahí. Si arreglás uno, el lint pide sacarlo de la cuenta:

```bash
bun run lint:eslint --prune-suppressions
```

#### ast-grep

[ast-grep](https://ast-grep.github.io/) busca por la forma del código y no por el texto. Tiene dos usos:

- **`bun run lint:ast-grep` bloquea** y tarda menos de un segundo. Las reglas están en `scripts/ast-grep/rules/` y sus casos (`valid`, lo que no marca; `invalid`, lo que marca) en `scripts/ast-grep/rule-tests/`. Una regla nueva entra solo si ESLint no la tiene, no da ninguna coincidencia hoy y no marca código válido. Lleva sus casos.
- **`bun run lint:ast-grep:reporte` informa** y nunca falla por lo que encuentra. Correlo al planificar un cambio en una familia o al buscar qué juntar: muestra las aserciones de tipo, los errores nuevos en un `catch` sin `cause`, los `Error` genéricos del núcleo, las escrituras directas a stdout, los `JSON.parse` sin validar y las funciones que están con el mismo nombre en `billing`, `export` y `pending`. Cada línea es algo para leer, no un error. Muestra hasta 10 archivos por regla; con `--completo`, todos.

`@ast-grep/cli` trae un `postinstall` que copia el binario de la plataforma. No está en `trustedDependencies`, así que Bun no lo corre: `scripts/ast-grep/binary.mjs` usa el binario directo del paquete de la plataforma, y un test lo prueba en Linux, macOS y Windows. Por eso `bunx ast-grep` no anda en este repo: usá los dos comandos.

En GitHub, el workflow `Seguridad` corre CodeQL (consultas `security-extended`) en cada PR, en `main`, en `dev` y los lunes, y en los PRs revisa las dependencias nuevas, de producción y de desarrollo: falla con una vulnerabilidad alta o una licencia GPL, AGPL o SSPL (el control completo de las de producción es el guardarraíl de licencias). El repo tiene activados secret scanning y push protection. La publicación en npm usa trusted publishing (OIDC desde el workflow `Release`, sin token guardado), con procedencia, y cada release de GitHub lleva el SBOM de las dependencias de producción (ver [CI y publicación](#ci-y-publicación)).

## Tests

Los tests unitarios viven junto al código, en carpetas `__tests__` (por ejemplo `src/modules/billing/__tests__/`). Los helpers compartidos están en `src/testing/`. `build` no los publica y `typecheck` sí los valida.

`src/__tests__/setup.ts` corre antes de cada archivo de tests: le da un `HOME` temporal (así ningún test lee ni escribe tu config real) y saca `FORCE_COLOR`, `NO_COLOR`, `TERM` y `ARCLI_ASCII`, para que la suite dé lo mismo en cualquier terminal.

Antes de cerrar un cambio:

```bash
bun run typecheck
bun run lint
bun run test
```

Lo que los tests abren por `dataDirectory()` no toca la config real: `src/__tests__/setup.ts` fija carpetas temporales y falla si la de datos queda afuera, y sin `ARCLI_CONFIG_DIR` (un test que la vacía) `dataDirectory()` falla en vez de resolver la de siempre. Al terminar cada archivo, el mismo setup y el de los e2e (`src/__tests__/e2e-setup.ts`) fallan si un proceso hijo sin `ARCLI_CONFIG_DIR` usó la de siempre, que ahí es la de un HOME temporal. **Corré los tests siempre desde la raíz del repo:** vitest y `bun test` buscan su config en la carpeta donde se corren, y desde otra (`src`, `.claude`) no cargan el setup: ahí `dataDirectory()` también falla sin `ARCLI_CONFIG_DIR`, así que no llegan a tu carpeta real. Un test que abre la config o un caché dice la carpeta (`new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(cwd) })`, con los adaptadores de `src/services/files`; sin disco, `MemoryConfigStore` de `src/testing`) o usa la de la app (`openConfigService`, que toma `ARCLI_CONFIG_DIR`); sin carpeta no compila y, si se saltean los tipos, falla. En `src` (sin los tests) y en los `.ts` y `.mts` de `scripts`, lo controla la regla `arcli/data-directory` (`scripts/lint`), que no ve un alias local ni un `createRequire`.

Las bases SQLite de los tests unitarios no esperan al disco: el mismo setup cambia, en `node:sqlite` y debajo del driver, `synchronous = FULL` y `fullfsync = 1` por `OFF` y `0`, y fuera de `src/services/data` el `-journal` va a memoria (`src/__tests__/sqlite-without-disk-flush.ts`). Un test fuera de esa carpeta que dependa de que el `-journal` se cree en disco tiene que empezar con la línea `// arcli-tests: journal en disco`: si no, pasa en el test y falla en producción. Por ejemplo, una carpeta de solo lectura con la base ya creada (`SQLITE_READONLY_DIRECTORY`, que da `read-only`), los permisos del `-journal` o un `-journal` que quedó suelto (ver `src/cli/__tests__/sqlite-journal-on-disk.test.ts`). En carpetas temporales eso no prueba nada, y con varios agentes o el CI escribiendo a la vez cada COMMIT esperaba al disco y los tests que guardan muchos comprobantes se pasaban del tiempo. Los tests que miran los pragmas siguen viendo los que manda ARCLI, y lo que pasa si un proceso muere a mitad de una escritura lo prueban los e2e de `src/services/data`, sin este setup: sus procesos tampoco esperan al disco, pero el `-journal` va siempre en disco.

Para cambios de empaquetado o publicación, `bun run open-source:check`.

### Propiedades

Los `*.property.test.ts` usan [fast-check](https://fast-check.dev) para probar invariantes con entradas generadas en lugar de ejemplos fijos: que un monto formateado se lea igual, que neto + IVA + exento + no gravado den el total al centavo, que las fechas relativas den `desde ≤ hasta` en cualquier mes, que cualquier flag o JSON de `--cargar` termine en un pedido a ARCA válido o en un error de entrada. Corren con `bun run test`, con `await fc.assert(...)` adentro de un `it` de Vitest (sin el `await` el test pasa sin probar nada; `bun lint` lo marca) y pocas corridas (`numRuns`) para que sigan rápidos. Si fallan, fast-check imprime el contraejemplo mínimo y la semilla: `fc.assert(..., { seed, path })` lo repite. Un bug que encuentran y no se arregla en el mismo cambio queda en `it.skip` con un comentario `BUG:` y el contraejemplo.

### De punta a punta

`src/cli/__tests__/e2e/*.e2e.ts` corre el `arcli` compilado (`dist/cli/index.js`) como un proceso aparte y compara lo que ve quien lo usa: la salida, que `--json` sea un solo documento JSON, el código de salida y lo que queda en la config. Cada test usa una carpeta de config temporal con `ARCLI_CONFIG_DIR`, sin red y sin certificados reales, así que corre en el CI en Linux y Windows, y en macOS en lo que va a `main`. Van con `bun run test:e2e` después de `bun run build`; `bun run test` no los toma (no terminan en `.test.ts`).

Sirven para lo que los tests unitarios no ven: el empaquetado de ESM, los errores de uso de commander, que nada escriba texto alrededor del JSON. Lo que necesita a ARCA (emitir, consultar) sigue en los unitarios, con ARCA simulado, salvo `closed-output.e2e.ts`: prueba que cortar la salida (`| head`) o no poder escribirla (disco lleno) no corta una emisión, con un certificado autofirmado, las llamadas a ARCA reemplazadas en el proceso y la red bloqueada.

### Un solo programa (prueba)

`bun run programa:armar` deja en `build/programa/` ARCLI como un solo archivo, con Bun adentro: anda sin instalar Node. Es una prueba: no se publica ni se firma, y la instalación sigue siendo por npm.

- **El armado** (`scripts/programa/armar.mjs`) parte de `dist/`, el mismo código que va a npm. Lo que cambia para que ande en un solo archivo (las fuentes del PDF, los íconos) está en la lista `CHANGES`; si algo de esa lista ya no aparece en el código, el armado falla.
- **La prueba** (`bun run programa:probar`) corre los tests de punta a punta con `ARCLI_PROGRAMA`: `e2e-setup.ts` lanza el programa en lugar de `node dist/`, sin Node ni Bun en el PATH. Quedan afuera los que reemplazan módulos de `dist/`. `program.e2e.ts` compara el PDF con el que sale con Node.
- **En el código**, `isStandaloneProgram()` (`src/lib/standalone-program.ts`) dice si corre así: no avisa de versiones nuevas y el acceso directo abre el programa.

### Datos locales

Los datos locales en SQLite (ARQ-12) tienen su propio job en el CI, `datos-locales`: `node:sqlite` cambia entre versiones de Node y el bloqueo de archivos entre sistemas, así que tiene su propia lista de combinaciones, con el mínimo de `engines` (22.22.1) y la última versión también en `dev` (ver [Qué corre en cada caso](#qué-corre-en-cada-caso)), y usa `check-latest`. Hace `bun run build`, los unitarios de `src/services/data` y `src/modules/local-data`, y `src/services/data/__tests__/data.e2e.ts`, que lanza procesos reales sobre `dist/` (fixtures/data-child.mjs): varios guardando a la vez, uno que muere con SIGKILL en medio de una escritura o de una migración, y el aviso de Node 22. Los e2e tienen su propio límite de tiempo (`vitest.e2e.config.ts`). `validate` espera a este job y a `test`. En local:

```bash
bun run build && bun run vitest run --config vitest.e2e.config.ts src/services/data
```

### Contra ARCA testing

`src/cli/__tests__/e2e/*.arca.ts` corre el `arcli` compilado contra ARCA testing, con tu config y tu certificado: `estado`, una tabla de `parametros`, `padron` y `fce obligado` con los CUITs de prueba, `fce estado`, una vista previa, una Factura C de prueba que después busca con `consultar` y `ejemplos/lote-con-errores.json`, que tiene que dar `BATCH_VALIDATION_ERROR` sin emitir ninguno. Todo va con `--testing`, que el helper agrega siempre, así que no puede tocar producción. Los comprobantes de testing no tienen validez fiscal.

```bash
bun run build && bun run test:arca
# con un punto de venta de exportación, también la E: últimos, número siguiente y notas
bun run build && ARCLI_ARCA_PV_E=4 bun run test:arca
# los casos de A, B, C y FCE de arca-rules.arca.ts en otro punto de venta que el de la config
bun run build && ARCLI_ARCA_PV=9 bun run test:arca
```

No corre en el CI (necesita credenciales y se niega si encuentra `CI`) ni con `bun run test`. Cada archivo arranca con el mismo chequeo (`src/cli/__tests__/e2e/arca-guard.ts`): `dist/` compilado, `arcli config` en `testing` y `cert.testing` y `key.testing` configurados; si algo falta, falla con el motivo antes de llamar a ARCA. `constatar.arca.ts` solo consulta: constata en WSCDC la última factura A propia (A, y R 110 con otro importe) y, sin la validación local, una FCE B sin CUIT (`INPUT_VALIDATION_ERROR` por la 113). Necesita `wscdc` autorizado en WSASS, una factura A a un CUIT en el punto de venta de `ARCLI_ARCA_PV` (o el de la config) y, para el último caso, una FCE B ahí; sin ella, se saltea. Se corre antes de cada release (la skill `release` frena si falla) y conviene correrlo después de tocar algo que hable con ARCA: atrapa lo que los tests con ARCA simulado no ven, como una respuesta con otra forma o un error nuevo del SDK.

`arca-rules.arca.ts` prueba las reglas que ARCLI copia de ARCA (ver [De dónde sale cada regla](validation-rules.md#de-dónde-sale-cada-regla)). ARCLI corta el caso límite antes de llamar a ARCA, así que cada caso arma la solicitud de un comprobante válido con la vista previa del CLI compilado (el campo `solicitud` del `--json`), comprueba que ARCLI bloquea el caso con los flags (si hay un comando equivalente), cambia en la solicitud solo el dato de la regla y la manda a ARCA testing con los gateways de `src/services/arca`, sin la validación local. Espera el rechazo con el código del manual:

- si ARCA lo aprueba, el test falla con el número y el CAE: la regla local quedó más estricta que ARCA y hay que decidir si se afloja;
- si lo rechaza con otro código, el test falla con los códigos: el manual cambió o la regla cita mal el código.

También compara las tablas que ARCLI copia (IVA receptor por letra y alícuotas) con las que devuelve ARCA. Un caso que pasa no emite nada; uno que falla por aprobación deja un comprobante de prueba, que el test lista al final. Para la `E` usa una factura de servicios y una de bienes del punto de venta de `ARCLI_ARCA_PV_E`, y una NC y una ND E: si no hay, emitilas antes. Las notas A y FCE asocian la última Factura A y la última FCE A del punto de venta de `ARCLI_ARCA_PV` (o el de la config): en uno nuevo, emití una de cada una antes. Las dos variables van juntas: los casos de la `E` mantienen su punto de venta. Dos marcas saltean un caso, con un comentario que dice qué se vio y cuándo: `testingLax` (`TESTING LAXO:`), cuando ARCA testing no aplica el control y aprueba, así que el caso no prueba nada en testing y la regla de ARCLI sigue; y `bug` (`BUG:`), cuando la diferencia es de ARCLI (un código mal citado en los docs, un error de otro tipo) y queda anotada para decidir, no arreglada.

`arca-flows.arca.ts` emite flujos completos y después lee de ARCA lo que quedó: los importes, el tipo, la moneda y la cotización con `consultar`, y los asociados, el período de servicio, el vencimiento y `CanMisMonExt` con `FECompConsultar` crudo, porque `consultar` no los muestra. Con `ARCLI_ARCA_PV`, en ese punto de venta: Factura A, NC A parcial y ND A sobre la misma; Factura B y NC B por el total; FCE A con su NC y su ND; Recibo A, B y C; `--cargar` con el JSON de ejemplo de `llms.txt` y con un lote de dos; `--sd mes-pasado --sh mes-pasado --vto +10`; `--misma-moneda` en dólares con fecha pasada, y el PDF (sin los datos del emisor en la config espera `PDF_ISSUER_INCOMPLETE`). Con `ARCLI_ARCA_PV_E`, una E de servicios y una de bienes, cada una con su NC y su ND. Sin la variable, los flujos de ese servicio se saltean: no emite en el punto de venta de la config. Antes de nada comprueba que `arcli config` y el contexto de ARCA digan `testing`; si no, no emite. Toma los números de lo que devuelve ARCA, así que se puede repetir, salvo `--misma-moneda`: ARCA no acepta una fecha anterior a la del último del mismo tipo (10016), así que usa un tipo sin comprobantes de hoy y, en la segunda corrida del día, se saltea. Al final lista lo emitido como `atajo-PV-número`.

`arca-limits.arca.ts` son los canarios de los límites que ARCLI copia de ARCA: si ARCA cambia un tope, una tabla o un rango, falla. `arca-rules.arca.ts` prueba el lado de afuera de cada borde (ARCA rechaza) y este, el de adentro (ARCLI deja pasar y ARCA aprueba, así que emite):

- Tablas, sin emitir: monedas, alícuotas, condición IVA del receptor y conceptos tienen que ser iguales a las de `FEParamGet*`; los tipos de documento, de comprobante y los opcionales de FCE de ARCLI tienen que estar en ARCA (el 22 de anulación no está en la tabla de testing y ARCA lo acepta igual: está anotado). De WSFEX, los tipos de exportación iguales a `FEXGetPARAM_Tipo_Expo`, y los comprobantes 19 a 21, las unidades 7, 0, 97 y 99, el idioma 1 y las monedas `DOL` y `PES` presentes.
- Con `ARCLI_ARCA_PV`: Factura B a consumidor final sin identificar por $ 9.999.999,99; cotización al 499 % y al 2,1 % de la oficial; FCE A con alias de 6 y de 20 caracteres; NC C de productos con fecha de hoy − 5 y ND C de servicios con hoy − 10. Las fechas pasadas van en tipos que los flujos no emiten, con una fecha fija hacia atrás, así que la corrida siguiente no queda antes (10016).
- Con `ARCLI_ARCA_PV_E`: una E de bienes con todos los textos en su largo máximo (cliente, domicilio, observaciones, observaciones comerciales, descripción, forma de pago, ID impositivo y descripción del incoterm).

No prueba del lado de adentro las fechas futuras (una aprobada obliga a que las siguientes de ese tipo tengan esa fecha o una posterior, 10016 y 1535), las fechas pasadas de la E y de FCE (los flujos los emiten con fecha de hoy), el fin de mes de la E (solo se puede a 5 días o menos del fin de mes), ni el punto de venta 99998 y el número 99999999 de la E (crean un punto de venta o una numeración nuevos).

`arca-pending.arca.ts` comprueba lo que la cola de comprobantes pendientes supone de ARCA: que repetir una solicitud ya autorizada con su número no autoriza otra (en la C y en la E), que lo recién emitido se consulta enseguida, que `matchVoucher` lo reconoce como propio en cada familia y que `FEXGetCMP` devuelve el Id de la solicitud. Emite en los puntos de venta de `ARCLI_ARCA_PV` y `ARCLI_ARCA_PV_E` e imprime lo que contestó ARCA; sin la variable, lo de ese servicio se saltea.

```bash
bun run build && ARCLI_ARCA_PV=9 ARCLI_ARCA_PV_E=4 bun run test:arca
```

`src/cli/__tests__/docs-sync.test.ts` recorre el programa de commander y falla si un comando no aparece en `docs/` o en `llms.txt`, si un flag no aparece en `docs/cli-reference.md` o en `llms.txt`, o si una clave pública de config no aparece en `docs/configuration.md` o en `llms.txt`. Solo verifica que se mencione, no que la descripción esté bien. Lo que no se documenta a propósito va en `UNDOCUMENTED_FLAGS`, con el motivo.

`src/cli/__tests__/public-contract.test.ts` mira el contrato en la otra dirección. `src/cli/__tests__/public-contract.txt` es la lista commiteada de comandos, flags (también los alias ocultos, como `--pv`, `--mda` o `--pdf`, y los cortos, como `-m`) y claves de config (también las deprecadas), una por línea, generada desde el programa de commander y el esquema de config. El test falla si algo de la lista ya no está en el código, con un mensaje que recuerda que es contrato público y que lo viejo sigue andando, deprecado, hasta la próxima versión mayor (ver [AGENTS.md](../AGENTS.md#contrato-público)). También falla si hay algo nuevo que no está en la lista: `bun run contrato:actualizar` la regenera, y el cambio queda en el diff del PR. Sacar una línea a propósito (en una versión mayor) se hace con el mismo script y se explica en el PR y en `CHANGELOG.md`.

El mismo test compara los códigos de error: cada código de la tabla de [códigos de error](input-output.md#códigos-de-error) tiene que estar en `ERROR_CODES` (`src/lib/errors/error-codes.ts`), y cada uno de `ERROR_CODES`, en la tabla. Un error con un código que no está en la lista no compila, y cada uno de la lista tiene que usarse en `src/`. La fila `PDF_*` cubre los que lista [Errores del PDF](input-output.md#errores-del-pdf).

Los comandos internos (`__completar`, `storybook`) quedan fuera de la lista, en `INTERNAL_COMMANDS`; los atajos y familias, aunque estén ocultos en la ayuda, son públicos y están.

`src/cli/__tests__/json-golden.test.ts` congela la salida completa del `--json` (stdout, stderr y exit code, byte a byte) de facturación A, B, C, FCE y E, lotes y cada código de error, con el SDK de ARCA simulado y reloj fijo; cada caso es un archivo de `src/cli/__tests__/__golden__/`. Un cambio en esos archivos es un cambio de contrato: si es a propósito, se regeneran con `bun run test src/cli/__tests__/json-golden.test.ts -u` y el diff va en el PR (y en `CHANGELOG.md`).

`src/cli/__tests__/arca-request.characterization.test.ts` congela la solicitud exacta de cada emisión, la que recibe el SDK y la que sale por SOAP, en `src/cli/__tests__/__golden__/solicitudes/`: un cambio ahí es un cambio en lo que recibe ARCA. `arca-answer.characterization.test.ts` fija cómo se lee cada respuesta, también las rotas. Los tests que emiten con un gateway falso arman su respuesta con `billingAnswer` o `exportAnswer` (`src/testing/`), que pasan la del SDK por el gateway real.

`src/cli/__tests__/voucher-help.scope.txt` fija las opciones y reglas de la ayuda de cada comprobante; no es contrato y se regenera con `bun run test src/cli/__tests__/voucher-help.scope.test.ts -u`.

`src/cli/__tests__/examples-valid.test.ts` toma cada ejemplo de facturación de la ayuda (`--ayuda` de cada atajo y familia), de `arcli ejemplos` y de los bloques `bash` de `docs/`, `README.md` y `llms.txt`, más los JSON de entrada para `--cargar`, y los pasa por el parser real hasta armar la solicitud a ARCA, con una config mínima (CUIT y punto de venta), un padrón falso y un reloj fijo, sin red. En un bloque de los docs, los `arcli config establecer` anteriores al ejemplo cuentan como config. Si falla, lista el archivo y la línea de cada ejemplo con su error. Un ejemplo inválido a propósito va en `EXCLUDED_EXAMPLES`, con el motivo.

## Verificación manual

Los tests no llaman a ARCA. Para cambios en emisión, consultas o salida, probá a mano contra `testing` y con montos chicos, con la [config de desarrollo](#config-de-desarrollo):

```bash
bun run dev config revisar
bun run dev fc -m 1000 --cs --cfinal              # vista previa
bun run dev fc -m 1000 --cs --cfinal --emitir     # emisión en testing
bun run dev fc -m 1000 --cs --cfinal --emitir --json --bruto
```

Para lotes, [`ejemplos/`](../ejemplos/README.md) tiene uno de 3 Facturas C, uno de 50 (la vista y el resultado del lote) y uno con errores que se corta antes de llamar a ARCA:

```bash
bun run dev fc --cargar ejemplos/lote-facturas.json --testing
bun run dev fc --cargar ejemplos/lote-con-errores.json --testing
```

Revisá según lo que tocaste: la salida humana y la `--json` de los casos que cambian, los errores de validación (flags incompatibles, monto faltante, PEM inválido) y que `--produccion` sin `--emitir` no emita.

Las reglas de la salida están en el [design system](design-system.md). Para iterar la UI sin llamar a ARCA hay un storybook de terminal:

```bash
bun run dev storybook              # de a una escena: ←/→ otra escena, q o esc salen; una escena alta sale entera y se recorre con la terminal
bun run dev storybook --completo   # todas seguidas (también sin terminal: a un archivo o un pipe)
bun run dev storybook colores      # o: bordes, certificados, clientes, componentes, comprobantes, configuracion, consultas, datos, errores, exportacion, json
```

De a una, una línea más ancha que la terminal se corta con `…`: para verla entera, la escena sola o `--completo`.

## Ramas

- **`dev`**: donde se trabaja. Cada cambio sale de `dev` en una rama corta y vuelve con un PR a `dev`, mergeado con squash.
- **`main`**: lo publicado en npm y rama default de GitHub, para que quien entra al repo vea el código y las docs de la versión que instaló. Cada commit es una versión (`vX.Y.Z (#N)`) o un hotfix, así que siempre se puede sacar un arreglo sin arrastrar lo que está a medio hacer en `dev`. Exige historia lineal.

- **`X.Y`** (por ejemplo `2.12`): la versión siguiente, mientras `dev` espera que se publique la anterior. Su primer commit sube el número en `package.json` y `src/cli/version.ts`, así quien la prueba ve en `arcli --version` y en el logo cuál es.

`dev` y `main` están protegidas: piden PR y el CI en verde (`validate`) y no aceptan force push ni borrado, tampoco a admins.

**Release:** `release/vX.Y.Z` sale de `dev` y entra a `main` con squash (ver [Sacar una versión](#sacar-una-versión)). Si `main` no vuelve a `dev`, el próximo squash a `main` trae conflictos. Por eso después de cada release se abre un PR `main` → `dev` y se mergea con **merge commit**, nunca con squash (`dev` no exige historia lineal justamente para esto).

**Hotfix:** para un bug de una versión publicada que no puede esperar a la próxima. Rama `fix/<tema>` desde `main`, PR a `main` (squash) y release patch desde `main`. Después, el mismo PR `main` → `dev` con merge commit.

Como `main` es la default, GitHub y `gh pr create` proponen `main` como base: los PRs de trabajo se abren con `--base dev`, y Dependabot tiene `target-branch: dev`. Si un PR de trabajo llega apuntando a `main`, se le cambia la base a `dev` (`gh pr edit <N> --base dev`) antes de mergear.

## CI y publicación

Los workflows de `.github/workflows/`:

- **CI** (`ci.yml`): en cada push a `main` o `dev` y en cada pull request listo para revisar. Primero corre `lint y tipos`, una sola vez: si falla, lo demás no arranca. Después, `test` (tests con cobertura, build, los tests de punta a punta y `pack:check`) y [`datos-locales`](#datos-locales), con las combinaciones de [Qué corre en cada caso](#qué-corre-en-cada-caso). Instala sin scripts de dependencias (`--ignore-scripts`). `validate`, el check que exigen `dev` y `main`, da verde solo si pasó todo.
- **Borrador** (`borrador.yml`): en cada push a un pull request en borrador corre solo lo rápido: lint, tipos y la suite en un Linux (ver [Trabajar en borrador](#trabajar-en-borrador)).
- **Release** (`release.yml`): se dispara al publicar una release de GitHub y publica en npm lo que apunta su tag. Falla si el tag no coincide con la versión de `package.json` o no está en `main`. Tiene tres jobs: `build` valida, empaqueta y prueba los `.tgz` de `arcli` y `@arcli/pdf` sin permiso para publicar y arma el SBOM; `sbom` adjunta el SBOM a la release de GitHub; `publish` solo baja los `.tgz` y los sube: primero `@arcli/pdf`, si su versión no está en npm, y después `arcli` (ver [Los dos paquetes en npm](#los-dos-paquetes-en-npm)). No usa cache y no corre scripts de dependencias.

  `publish` corre en el environment `npm`, que solo acepta tags `v*` y espera tu aprobación en Actions ("Review deployments"). Los tags `v*` están protegidos por un ruleset ("Tags de release"): solo un admin del repo los puede crear, mover o borrar.

- **Docs** (`docs.yml`): construye el [sitio de documentación](#sitio-de-documentación) en los PRs que tocan docs (falla si hay links internos rotos) y lo publica en GitHub Pages al publicar una release o a mano desde `main`.

- **Programa sin Node** (`programa.yml`): solo a mano. Arma [un solo programa](#un-solo-programa-prueba) en Mac (arm64 y x64) y Windows, lo prueba en cada sistema y lo deja para bajar 5 días. No publica nada.

- **Dependabot** (`dependabot.yml`): una vez por mes, PRs agrupados para las actions y las dependencias de npm.

Las actions están fijadas por SHA (con la versión en un comentario), para que un tag movido no cambie lo que corre. Para actualizarlas, reemplazá el SHA por el del tag nuevo. Los workflows tienen permisos mínimos (`contents: read`): en el release, `publish` suma `id-token: write` y `sbom` suma `contents: write` para adjuntar el archivo, sin checkout ni código del repo.

`Release` publica con [npm Trusted Publishers](https://docs.npmjs.com/trusted-publishers) (OIDC), sin `NPM_TOKEN`. Los paquetes `arcli` y `@arcli/pdf` en npm tienen que tener este repo y `release.yml` como publicador de confianza. El job `publish` necesita `id-token: write` y npm 11.5.1 o superior (Node 24). Publica con `--provenance`: npm firma de qué commit y workflow salió el paquete (se ve en la página de npm y con `npm audit signatures`), y si no puede firmar, no publica.

El SBOM (`arcli-sbom.cdx.json`, CycloneDX) lista las dependencias de producción con las versiones de `bun.lock`, con las que se probó el paquete. Lo arma `node scripts/licenses/check-licenses.mjs --sbom`, el mismo control de licencias de `bun run lint`, con el árbol de producción que arma desde `node_modules` (sin peers opcionales) y las licencias de `npm sbom`. No usa `npm sbom --omit dev`, que sobre el árbol de bun run pierde dependencias de producción compartidas con las de desarrollo; el porqué, en el comentario del script. Queda como archivo de la release de GitHub.

### Qué corre en cada caso

| Job             | PR a `dev` y push a `dev`                        | PR a `main` (la release) y push a `main`                |
| --------------- | ------------------------------------------------ | ------------------------------------------------------- |
| `lint y tipos`  | Linux, Node 24                                   | Linux, Node 24                                          |
| `test`          | Linux y Windows con Node 24                      | Linux con Node 22, 24 y 26; Windows y macOS con Node 24 |
| `datos-locales` | Linux con Node 22.22.1 y 26; Windows con Node 24 | Linux, Windows y macOS, con Node 22.22.1, 22, 24 y 26   |

Las listas están en un solo lugar, el primer paso de `lint y tipos` en `ci.yml`: cada combinación corre en lo que va a `main`, y las que dicen `"dev": true`, también en `dev`. macOS no corre en `dev` porque GitHub suele dejar esos jobs sin máquina y los cancela, así que lo propio de macOS se ve recién en el PR de la release: si tocás algo de ese sistema, probalo antes en una Mac.

Un push nuevo a un PR cancela la corrida anterior de ese PR; las de un push a `dev` o a `main` y la publicación (`release.yml`) no se cancelan nunca.

### Trabajar en borrador

Mientras el cambio está a medias, abrí el PR en borrador (`gh pr create --draft --base dev`): cada push corre solo `Borrador`. En esos commits los jobs de `CI` figuran salteados y no hay ningún check `validate`, así que lo del borrador no alcanza para mergear.

Cuando está terminado, `gh pr ready <N>` (o "Ready for review") corre `CI` entero sobre el mismo commit, sin otro push. `gh pr ready <N> --undo` lo vuelve a borrador.

### Si el CI falla

Una falla que no tiene que ver con el cambio se arregla de raíz: no hay reintentos automáticos ni `continue-on-error`. Lo que más se repitió:

- **Esperas reales.** Un test que mide cuánto tarda algo, o que espera segundos de verdad, falla en una máquina lenta. Se inyecta la espera o el reloj, o se afirma otra cosa: cuántas consultas hace, no cuántos milisegundos. Una base dañada recién escrita se vuelve a mirar 3 s antes de apartarla: en los tests va con fecha vieja.
- **El disco de Windows.** El temporal del sistema está en `C:`, donde sincronizar tarda unas 10 veces más que en `D:` (medido el 22/12), y a veces una escritura quedaba trabada unos 30 s: el CI lo pasa a `D:` (`RUNNER_TEMP`), y los procesos de `data.e2e.ts` no esperan a que se sincronice.
- **Un campo del asistente que queda abierto.** Al terminar el proceso rechaza su promesa y la corrida sale en rojo con todos los tests en verde: el test lo cierra con un `AbortController`.

### Sacar una versión

1. Crear la rama `release/vX.Y.Z` desde `dev` (desde `main` si es un hotfix).
2. En `CHANGELOG.md`, pasar las entradas de "Sin publicar" a una sección `[X.Y.Z] - AAAA-MM-DD` (con ` · Nombre` en una versión menor o mayor con funciones nuevas), ordenarlas por importancia, sumar el resumen, los destacados y, si algo puede afectar scripts, el aviso, y actualizar los links de comparación del final. El formato está en [`.claude/skills/changelog/SKILL.md`](../.claude/skills/changelog/SKILL.md) y lo controla `src/cli/__tests__/changelog-format.test.ts`.
3. Subir la versión en `package.json` y en `src/cli/version.ts`, si no se subió al abrir la rama de la versión (`bun run test:e2e` y `pack:check` verifican que coincidan). Si cambió `packages/pdf/src`, también la de `@arcli/pdf` (ver [Los dos paquetes en npm](#los-dos-paquetes-en-npm)).
   - **En febrero y agosto, además, la tabla del monotributo.** ARCLI trae una copia de la tabla de categorías (`src/modules/monotributo/monotributo.bundled.ts`) para cuando no puede leer la página de ARCA. ARCA la actualiza en febrero y agosto: en la primera release después de que publique los valores nuevos, corré `bun run monotributo:tabla` (lee la página con el mismo parser y control que `arcli monotributo --actualizar`, y no escribe nada si no pasa), después `bun run lint:prettier:fix`, y revisá el diff: la vigencia nueva y los importes. Si la página no se puede leer, `bun run monotributo:tabla pagina.html` toma una copia guardada desde el navegador. Si el formato cambió, actualizá también el HTML de prueba (`src/modules/monotributo/__tests__/fixtures/categorias.html`).
   - **En una versión menor o mayor, las demos** (ver [Imágenes y GIF del README](#imágenes-y-gif-del-readme)): se regraban con la versión ya subida, que es la que muestran.
4. Abrir el PR contra `main`, esperar el CI y mergear con squash.
5. Crear la release de GitHub `vX.Y.Z` sobre `main`, con las notas del changelog: crea el tag y dispara `Release`. Cuando `build` termina, aprobá el deploy al environment `npm` en Actions y `publish` publica en npm.
6. Si `Release` falla, arreglar la causa y usar "Re-run jobs" en Actions: vuelve a correr sobre el mismo tag.
7. Abrir el PR `main` → `dev` y mergearlo con merge commit (ver [Ramas](#ramas)).

Versionado: cambios que rompen el contrato del CLI → mayor; flags, comandos o claves nuevas y validaciones que adelantan rechazos de ARCA → menor; correcciones sin cambio de contrato → patch.

### Paquetes del repo

`packages/` tiene los paquetes que van aparte de ARCLI, como workspaces de Bun: `bun install` en la raíz instala sus dependencias, y `typecheck`, `lint` y `test` los incluyen. `bun run build` los compila antes que ARCLI.

Hoy hay uno, `packages/pdf` (`@arcli/pdf`): dibuja el PDF de los comprobantes sin navegador, y ARCLI lo usa como dependencia. Sus pruebas leen el texto y el QR del PDF terminado y los comparan con los golden de `packages/pdf/src/__tests__/golden/`; después de un cambio buscado, `UPDATE_GOLDEN=1 bun run test packages/pdf` los regenera. Más en su [README](../packages/pdf/README.md).

### Los dos paquetes en npm

`arcli` depende de una versión exacta de `@arcli/pdf`, así que esa versión tiene que estar en npm antes que él: si no, `npm install -g arcli` falla. `Release` los sube en ese orden y saltea `@arcli/pdf` si la versión ya está.

**Si cambió algo en `packages/pdf/src` desde la última release:** subí `version` en `packages/pdf/package.json` y, a la misma, `@arcli/pdf` en `dependencies` de la raíz; después, `bun install`. Va en el PR que hace el cambio o en el de la release. Si falta, el job `build` de `Release` frena: esa versión ya está en npm con otro código. La dependencia no puede ser `workspace:*`: npm no la entiende y el paquete no se podría instalar.

**La primera versión de `@arcli/pdf`** la sube a mano quien mantiene ARCLI, antes de la release de `arcli` que lo estrena: npm no deja configurar un publicador de confianza en un paquete que no existe. Hasta que esté y tenga ese publicador, no se puede sacar la release. Es una sola vez, con la verificación en dos pasos activada en la cuenta de npm:

1. Con la release cerca, desde `dev` actualizada y sin cambios: `bun install --frozen-lockfile` y `bun run build`.
2. `npm login` y `npm publish ./packages/pdf --access public`. Comprobalo con `npm view @arcli/pdf version`.
3. En npmjs.com, en el paquete: Settings → Trusted publisher → GitHub Actions, con usuario `LcsGrz`, repo `arcli`, workflow `release.yml`, environment `npm` y el permiso para `npm publish` marcado.
4. En los 2 días siguientes, sacar la release de `arcli` con una versión nueva de `@arcli/pdf` (por ejemplo, de `0.1.0` a `0.1.1`), aunque su código no haya cambiado: npm da de baja al publicador si no publica nada en ese plazo, y `Release` saltea una versión que ya está. Si venció, se crea de nuevo.

## Trabajar con agentes

Las instrucciones para agentes están en [AGENTS.md](../AGENTS.md) y la referencia para quien usa el CLI desde un agente, en [llms.txt](../llms.txt). Para Claude Code, el repo trae además `.claude/settings.json`, las skills de `.claude/skills/` y los agentes de `.claude/agents/`. Quien mantiene ARCLI revisa los PRs de terceros con `/revisar-pr <N>`. Cómo se decide y cuánto control lleva cada cambio está en [estandares.md](estandares.md). Tu config personal para este repo va en `.claude/settings.local.json`, que está ignorado.

### Verificación al terminar (hook Stop)

`scripts/agent/stop-check.mjs` corre cada vez que Claude termina una respuesta:

- Si `src/` y `packages/*/src` no cambiaron desde la última verificación verde de la sesión, sale enseguida (~0,1 s).
- Si cambiaron, corre `eslint --fix` y `vitest related`, como el pre-commit, sobre los archivos cambiados y `tsc` sobre todo el proyecto (~3 s). Si algo falla, le pasa a Claude las primeras 40 líneas de cada error y Claude sigue trabajando.
- Nunca bloquea dos veces por el mismo diff: si Claude vuelve a terminar sin cambiar nada, solo te muestra un aviso.
- Si cambió `src/cli/` o `src/modules/` (salvo tests, `storybook/` y `*.internal.ts`) y en la rama no se tocó ningún doc (`docs/`, `README.md`, `llms.txt`, `CHANGELOG.md`), le recuerda a Claude la [tabla de documentación](../CONTRIBUTING.md#documentación). Una vez por sesión.

Ve todos los cambios, también los hechos por Bash, porque compara contra `git diff HEAD`. No reemplaza a `bun run test` completo ni al CI. Lo que ya está commiteado no lo vuelve a mirar (eso lo cubre lint-staged).

Para probarlo a mano, con un error en un archivo de `src/` o de un paquete:

```bash
echo '{"session_id":"prueba","cwd":"'"$PWD"'"}' | node scripts/agent/stop-check.mjs; echo "exit $?"
```

Sale con 2 y muestra el error; sin cambios en el código, sale con 0 sin imprimir nada. El sello de la sesión está en `$TMPDIR/arcli-stop-check-<sesión>.json`; borralo para forzar otra verificación.

Los agentes que editan código (`nucleo`, `interfaz`, `tester`) corren el mismo script al terminar (hook `SubagentStop`). Ahí compara contra `origin/dev` y no contra `HEAD`, porque el agente suele commitear antes de terminar en su worktree, y si el worktree no tiene `node_modules` usa las herramientas del checkout principal. Se registra en `settings.json` (`SubagentStop` con esos tres nombres): declarado en el frontmatter del agente no corre. Si un agente termina con su informe, el bloqueo puede no llegarle, así que además muestra un aviso a quien lo lanzó; antes de mergear, la verificación del worktree y el CI siguen siendo obligatorios.

Para desactivarlo: `"disableAllHooks": true` en `.claude/settings.local.json`, o `/hooks` dentro de la sesión.

### Comandos frenados (hook PreToolUse)

`scripts/agent/guard-bash.mjs` mira cada comando de Bash antes de que corra, en la sesión y en los agentes:

| Comando                                                              | Qué hace                                                                                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `stryker run` directo (con `npx`, `bunx`, `bun run` o el binario)    | Lo bloquea: Stryker va solo con `node scripts/agent/stryker.mjs` ([Mutation testing](#mutation-testing))                               |
| `gh pr create` sin `--base dev`                                      | Lo bloquea, salvo a la rama de una versión (`--base 2.10`), `--base main` desde `release/…` o `hotfix/…`, o un PR a otro repo con `-R` |
| ARCLI (`arcli`, `bun run dev`, `dist/cli/index.js`) con `produccion` | Pregunta antes de correrlo                                                                                                             |
| `bun run dev:prod`                                                   | Pregunta antes de correrlo: usa la config real ([Config de desarrollo](#config-de-desarrollo))                                         |

Reconoce el programa de cada parte del comando y saltea lo que está entre comillas y los heredocs, así que `grep "stryker run"` pasa. Los casos están en `scripts/agent/__tests__/guard-bash.test.mjs`.

### Agentes y skills del equipo

| Pieza                                        | Para qué                                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Agente `nucleo`                              | Lógica: `src/modules`, `src/services`, `src/lib`, reglas de ARCA y el motor del asistente                                                  |
| Agente `interfaz`                            | Superficie: `src/cli`, `src/ui`, flujos y pantallas del asistente, textos y comando equivalente                                            |
| Agente `tester`                              | Tests de aceptación antes del código, evaluar tests, `test:arca` y mutation testing                                                        |
| Agente `revisor`                             | Revisión independiente de solo lectura, de un PR de un tercero o de un cambio propio                                                       |
| Skill `tarea-de-agente`                      | Lo común de los tres agentes que editan (base del worktree, verificación e informe); se precarga en cada uno                               |
| Skills `planificar-tarea` y `revisar-cambio` | Armar el plan (nivel, reutilización, paridad, criterios) antes de implementar, y lanzar al revisor sobre un cambio propio antes de mergear |
| Skill `regrabar-demos`                       | Preparar, grabar y revisar las demos del sitio y del README; la usa la skill `release`                                                     |

Los agentes trabajan en un worktree propio desde `origin/dev` y devuelven un informe con formato fijo. No hablan entre sí: todo pasa por la sesión principal.

### Mutation testing

Stryker cambia el código a propósito (mutantes) y mira si algún test falla: un mutante que sobrevive es un comportamiento que ningún test fija. No es dependencia del proyecto ni corre en el CI. Se corre antes de cada versión menor o mayor (lo hace la skill `release`) y al cerrar un refactor grande, siempre con el script:

```bash
node scripts/agent/stryker.mjs                    # lo cambiado en src/ desde el último tag
node scripts/agent/stryker.mjs --desde origin/dev # lo cambiado en la rama
node scripts/agent/stryker.mjs --lineas           # solo las líneas cambiadas, no los archivos enteros
node scripts/agent/stryker.mjs src/modules/billing
```

El script instala Stryker con versión fija en `node_modules/.cache/arcli-stryker`, corre todo con `HOME` y `ARCLI_CONFIG_DIR` temporales y `pool: 'forks'` (`vitest.stryker.config.ts`, que falla si no lo lanza el script), y vigila la carpeta de config de siempre, y la de `ARCLI_CONFIG_DIR` si es otra, cada 3 s: si cambia alguna, corta Stryker y sale con 3. El informe queda en `reports/stryker/` (ignorado), junto con el archivo incremental: la próxima corrida reusa los resultados de lo que no cambió. Usa 8 procesos a la vez por defecto (`--concurrencia <n>` para cambiarlo). Un archivo chico tarda un par de minutos; un módulo grande, decenas; lo nuevo de una menor, horas.

Los estáticos (lo que se evalúa al cargar el módulo, como una tabla de constantes) se mutan por defecto (TEST-24): con `ignoreStatic`, Stryker 10.1.1 con vitest no los ignora sino que los informa como vivos, y los tests sí los matan. `--sin-estaticos` los saltea (más rápido en módulos grandes, pero vuelven esos falsos vivos) y `--cobertura <perTest|all|off>` cambia la cobertura por test (`perTest` por defecto; `all` no mejoró en la medición y no admite `--sin-estaticos`). Antes de pedir un test por un vivo, aplicá el mutante a mano y corré los tests del archivo: si alguno falla, era falso.

### Permisos

`.claude/settings.json` le impide a Claude leer o editar certificados, claves y tickets de ARCA (`*.key`, `*.pem`, `*.p12`, `*.pfx`, `TA-*.json`, en el repo y en tu home) y correr `npm publish` o `bun run publish`: se publica solo con el workflow `Release`. Las reglas de lectura frenan las herramientas de archivos de Claude, no a un script que los abra, así que no es una barrera completa. El repo no habilita mergear PRs ni publicar sin confirmación: si mantenés ARCLI y lo querés, sumalo en tu `.claude/settings.local.json`.

## Sitio de documentación

[arcli.com.ar](https://arcli.com.ar) es un sitio de [Starlight](https://starlight.astro.build) que vive en `site/`, con su propio `package.json`: Astro no entra a las dependencias del CLI ni al paquete de npm.

Las páginas **no se editan en `site/`**: `site/scripts/sync-docs.mjs` las genera desde `docs/`, `README.md` (el prompt para instalar con IA, que copian la portada y "Instalar y configurar") y `CHANGELOG.md`, y lo generado está en el `.gitignore` de `site/`. Así `docs/` sigue siendo la única fuente, los links de GitHub no se rompen y los tests de docs no cambian. El script saca el título al frontmatter, cambia los links entre docs por los del sitio, manda a GitHub los que apuntan a archivos que no están en el sitio (arquitectura, desarrollo, design system) y apunta "Editar esta página" al archivo original en `dev`. Lo que es solo del sitio, como la portada (`site/src/components/landing/`, con los textos en `site/src/data/landing.ts`), sí se edita ahí.

`sync-docs.mjs` solo orquesta: las páginas están en `site/scripts/pages.mjs`; cada cambio al Markdown, en un archivo de `site/scripts/transforms/` (el orden en que corren, en `transforms/index.mjs`), y lo que se escribe aparte (menú, `brand.json`, `llms-full.txt`, imágenes), en `site/scripts/outputs/`. Las transformaciones son funciones de Markdown a Markdown y tienen tests en `__tests__/` (los corre `bun run test`); para cambiar una, sumá el caso a su test. `bun run lint` también revisa `site/scripts/`, los `.ts` de `site/src/` y el formato de `site/astro.config.mjs` (los `.astro` no pasan por ESLint), y los `scripts/` de la raíz.

Para sumar una página, agregala a `PAGES` en `site/scripts/pages.mjs`: el orden de esa lista es el del menú. Su descripción (la de los buscadores y la vista previa al compartir el link) sale del primer párrafo después del título: las oraciones enteras que entran en 160 caracteres, y en los comprobantes, antes, "Cómo emitir una Factura A con ARCLI.". Si ese párrafo no dice para qué sirve la página, escribí una oración en `description` dentro de `PAGES`. El build falla si una página queda sin descripción, pasa de 160 caracteres o repite la de otra. Los avisos de GitHub (`> [!TIP]`, `> [!CAUTION]`…) se convierten en los avisos de colores del sitio. `obtencion-certificados.md` y `usage-patterns.md` quedan en `docs/` como índice, porque hay links que ya circulan y las versiones publicadas del CLI imprimen el de los certificados; en el sitio, sus links van a la página que tiene el contenido (`ALIASES`).

Lo que en el sitio se ve distinto que en GitHub se marca en `docs/` con un comentario, que GitHub no muestra:

| Comentario                                        | En el sitio                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `<!-- arcli: pasos -->`                           | Los `### 1. …` hasta el próximo `##`, como pasos numerados unidos por una línea                |
| `<!-- arcli: opciones=req\|opt\|run -->`          | Cada `### opción` (tabla Largo \| Corto \| Qué es) como tarjeta; lo genera `docs:comprobantes` |
| `<!-- arcli: familia="…" icono="…" orden="…" -->` | La familia arriba del título y el lugar en el menú de comprobantes                             |
| `<!-- arcli: chat -->`                            | La cita con **Vos:** y **Tu asistente:** como una conversación                                 |
| `<!-- arcli: muestra=error\|vista -->`            | El bloque de texto siguiente como un cartel chico                                              |
| `<!-- arcli: formas -->`                          | La tabla siguiente como filas que llevan a cada forma de uso                                   |
| `<!-- arcli: pestañas=grupo -->`                  | Los `### …` hasta el próximo `##` como pestañas; la elección se recuerda por grupo             |
| `<!-- arcli: atajos -->`                          | La tabla siguiente como la grilla de atajos por letra                                          |
| `<!-- arcli: prompt-instalacion -->`              | La línea siguiente pasa a ser el prompt de instalación del README, para copiar                 |

Un ejemplo de cada una, y los tokens, componentes y reglas de CSS del sitio, en el [design system del sitio](design-system-sitio.md). `site/scripts/transforms/__tests__/markers-docs.test.mjs` falla si una marca de los transforms no está en esta tabla o en esa página.

Además, Problemas frecuentes pasa cada problema a un desplegable con buscador, y Novedades pliega las versiones viejas, muestra el nombre de cada versión al lado del número y pasa los destacados de `CHANGELOG.md` a tarjetas y el aviso "Puede afectar scripts" a un aviso de color (ver el [design system del sitio](design-system-sitio.md)). Las páginas con `hidden: true` en `PAGES` (las guías completas) se generan pero no van en el menú: se llega desde el link de su versión corta. El menú y sus iconos salen de `PAGES` (`src/generated/sidebar.json`), y el comportamiento de esas páginas (pestañas, desplegables y el buscador) está en `site/src/lib/docs/`, que carga `site/src/components/MarkdownContent.astro`.

El sitio también publica `robots.txt` (permite todo y apunta a `sitemap-index.xml`, que arma Starlight), `site.webmanifest` y los íconos de respaldo del favicon (ver [Ícono](#imágenes-y-gif-del-readme)); esos están en `site/public/` y se commitean. Las visitas se cuentan con Cloudflare Web Analytics (sin cookies): el script va en `head` de `astro.config.mjs` y solo sale en el build, no en `bun run dev`.

Para asistentes de IA, el build publica en la raíz del sitio `llms.txt` (el mismo del repo), `llms-full.txt` (todas las páginas juntas) y cada página en Markdown (`/referencia/comandos.md`).

```bash
cd site
bun install
bun run dev       # genera las páginas y abre el sitio en localhost:4321
bun run build     # genera, construye y revisa los links internos y las descripciones (scripts/check-links.mjs)
```

Se publica desde `main` con la release, así que el sitio muestra lo que está en npm. Para publicarlo sin release: Actions → Docs → Run workflow sobre `main`.

## Imágenes y GIF del README

Están en `docs/assets/demo/` y se regeneran con scripts para que no queden desactualizados:

- **Demos de la terminal** (`interactivo`, `consultar`, `comandos`) y **video promocional** (`promo.mp4`, 16:9 para redes): salen de los guiones de `docs/assets/tapes/`, que son la única fuente. Cada demo tiene dos grabaciones del mismo guion: el `.gif`, que graba [VHS](https://github.com/charmbracelet/vhs) y es lo que muestran GitHub y npm, y el `.cast` (formato [asciicast v2](https://docs.asciinema.org/manual/asciicast/v2/), texto), que escribe `scripts/demo/tape-to-cast.py` y es lo que reproduce el sitio. `scripts/demo/record.sh` hace las dos cosas. Usa un `HOME` temporal con una config armada solo con el CUIT, el punto de venta, el ticket y las credenciales de testing de la tuya, así la grabación no muestra tus rutas ni el aviso de vencimiento de ese certificado, y **emite comprobantes reales en testing**. Es para quien mantiene el repo. El certificado de testing siempre es del CUIT de quien lo genera, así que `scripts/demo/mask-cuit.mjs` lo reemplaza por `20-11111111-2` en todo lo que ARCLI escribe en la terminal; la config tiene que tener `cuit` (con varios CUIT no sirve: usá una de uno solo).

  ```bash
  brew install vhs
  ARCLI_DEMO_CONFIG=~/Library/Preferences/arcli/config.json scripts/demo/record.sh
  ```

  Para grabar solo algunos, pasá los guiones: `scripts/demo/record.sh docs/assets/tapes/consultar.tape`. Con `--cast` como primer argumento graba solo los `.cast` y no hace falta VHS. `consultar.tape` solo lee; `interactivo.tape`, `comandos.tape` y `promo.tape` emiten, y con las dos grabaciones, dos veces.

  El runner de los `.cast` (Python 3, macOS o Linux) entiende solo lo que usan los guiones: `Output`, `Require`, `Set` (`Shell`, `FontSize`, `Width`, `Height`, `Padding`, `TypingSpeed`, `WindowBar`, `Theme`), `Type` entre comillas dobles, `Enter`, `Escape`, `Space`, las flechas, `Sleep`, `Hide` y `Show`. Ante otra cosa corta: sumala en `parse`. Graba con 92 columnas como máximo, el ancho de las cajas de ARCLI, así la demo queda centrada en el sitio. No escribe la grabación si en ella aparece el CUIT o una carpeta de tu máquina, y `site/scripts/__tests__/casts.test.mjs` controla lo mismo en las que están en el repo. Mirá igual cada grabación antes de commitearla. Como en VHS, un `Sleep` corto hace que se tipee antes de que aparezca la pregunta, y lo tipeado se pierde.

  Para el README siguen los GIF de VHS. [agg](https://docs.asciinema.org/manual/agg/usage/) los podría generar desde los mismos `.cast` (una sola grabación para todo), pero todavía no se probó si quedan igual de bien: no dibuja la barra de la ventana.

- **PDF de ejemplo** (`pdf-factura.png`): `scripts/demo/pdf-sample.mts` arma una Factura C de $ 15.000 a consumidor final, con datos ficticios, sin consultar ARCA. Necesita macOS (`qlmanage`).

  ```bash
  node --import tsx scripts/demo/pdf-sample.mts
  ```

- **Ícono** (`docs/assets/imagenes/arcliIcon.*`, los de `assets/acceso-directo/` que usa `arcli acceso-directo` y los del sitio en `site/public/`: `favicon.ico`, `apple-touch-icon.png`, `icon-192.png` e `icon-512.png`): `scripts/icono/generar.py` los arma a partir del logo ASCII. Necesita macOS (`iconutil`) y `rsvg-convert` (`brew install librsvg`).

  ```bash
  python3 scripts/icono/generar.py
  ```

El README las enlaza con URLs absolutas de `raw.githubusercontent.com` porque npmjs.com no muestra imágenes con rutas relativas.

En `docs/` van en PNG o GIF, que es lo que muestra GitHub. Donde hay un GIF con su `.cast` al lado, el sitio reproduce el `.cast` con los colores del sitio (`<arcli-cast>`, ver el [design system del sitio](design-system-sitio.md#componentes)); sin JavaScript muestra el último cuadro del GIF. Del resto sirve un WebP sin pérdida (los mismos píxeles y cuadros, con la mitad o menos de peso). Los dos los genera `site/scripts/outputs/assets.mjs` con sharp al construirlo y lo guarda en `site/node_modules/.cache/arcli-webp/`, así `bun run dev` no lo rehace si la imagen no cambió. Una captura nueva va a unos 1400 px de ancho, no a la resolución de una pantalla retina.
