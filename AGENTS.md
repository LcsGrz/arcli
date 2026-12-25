# AGENTS.md

Instrucciones para agentes que modifican el código de este repo. Para usar el CLI desde un agente, ver [llms.txt](llms.txt).

## Proyecto

`arcli` es un CLI de TypeScript (ESM, Node.js) para previsualizar y emitir comprobantes ARCA, publicado en npm. Usa `@arcasdk/core` para hablar con ARCA. Tiene dos formas de uso: comandos con flags y un modo interactivo (`arcli` sin argumentos).

Alcance de comprobantes del CLI (no ampliar sin pedido explícito): Factura, Nota de Crédito y Nota de Débito A, B y C, sus versiones de Factura de Crédito Electrónica (FCE), la Factura de exportación E (WSFEX) con sus notas de crédito y débito, y Recibo A, B y C.

Ese límite es del CLI. El SDK propio, `@arcli/sdk` (`packages/sdk`, en construcción), apunta a todos los servicios de ARCA. ARCLI todavía no lo usa: sigue con `@arcasdk/core`, que es de terceros.

## Mapa del código

- `src/cli/`: registro de comandos, ayuda y modo interactivo (`interactive/`). Sin lógica de negocio: las reglas del modo interactivo van en `src/modules/interactive/`.
- `src/modules/`: lógica por dominio (`catalog`, `billing`, `config`, `pdf`, `parameters`, `vouchers`, `fce`, etc.).
- `src/services/`: adaptadores sobre `@arcasdk/core` (`arca/`) y los archivos PDF (`pdf/`).
- `src/ui/`: primitivas, componentes y presenters de terminal.
- `src/lib/`: utilidades puras.
- Tests colocados en `src/**/__tests__/`.
- `packages/pdf/`: `@arcli/pdf`, el PDF de los comprobantes dibujado sin navegador. Es un paquete aparte (workspace de Bun): no importa nada de `src/` y ARCLI lo usa como dependencia, con la versión exacta; va a npm antes que `arcli`. Ver su [README](packages/pdf/README.md).
- `packages/sdk/`: `@arcli/sdk`, el SDK de ARCA propio, sin importar nada de `src/` ni `@arcasdk/core`. `arca/` es lo de ARCA, con sus nombres; `helpers/` es lo que suma ARCLI y llama a `arca/`, nunca al revés.
- `src/testing/`: helpers compartidos de los tests (gateways falsos). No entra en el build y producción no lo importa.
- `skills/arcli/`: la skill para que un programa de IA use ARCLI (la de quien usa el CLI; las de `.claude/skills/` son de quien programa el repo). No repite `llms.txt`, manda ahí; `examples-valid.test.ts` controla los comandos, flags y herramientas que nombra.
- `site/`: sitio de documentación (Starlight, GitHub Pages) con su propio `package.json`. Sus páginas se generan desde `docs/`: se edita `docs/`, nunca lo generado en `site/`.

Detalle de capas y cómo extender: [docs/architecture.md](docs/architecture.md).

Reglas de la salida en terminal (paneles, colores, símbolos, formatos y textos): [docs/design-system.md](docs/design-system.md). Las del sitio (tokens, componentes, marcas `<!-- arcli: … -->` y CSS): [docs/design-system-sitio.md](docs/design-system-sitio.md).

El núcleo (`modules` y `lib`) no sabe quién lo llama y devuelve datos, no texto: ver [Núcleo y adaptadores](docs/architecture.md#núcleo-y-adaptadores). Las fronteras entre capas las hace cumplir ESLint; un `warn` es deuda con ticket, no un patrón para copiar.

## Comandos

Gestor de paquetes: `bun` (no mezclar lockfiles). El CLI y los tests corren con Node: `bun run test` es vitest, no `bun test`.

- `bun run dev <comando>`: correr el CLI desde `src/`, con una carpeta de datos propia (`arcli-dev`, solo testing) y no la real; `bun run dev:prod` usa la real. `bun run dev storybook` muestra la UI sin llamar a ARCA. Detalle en [docs/development.md](docs/development.md#config-de-desarrollo).
- `bun run open-source:check`: lo mismo que el CI. Los scripts están en `package.json` y [docs/development.md](docs/development.md#scripts).

Antes de dar por terminado un cambio: `bun run typecheck`, `bun run lint` y `bun run test`. En Claude Code, un hook al terminar cada respuesta ya corre typecheck, ESLint y los tests relacionados si cambió `src/` o `packages/*/src`, así que no hace falta correrlos a mano después de cada edición. Antes de abrir un PR: `bun run lint` y `bun run open-source:check` (incluye build y e2e). Detalle en [docs/development.md](docs/development.md#trabajar-con-agentes).

- Editá archivos con la herramienta de edición del agente. `sed` o scripts solo para reemplazos mecánicos en muchos archivos: fallan sin aviso y no se ven en el diff hasta el final.
- Para esperar el CI de un PR, `gh pr checks <N> --watch` en segundo plano, no `sleep` en loop.

## Ramas

`main` es lo publicado en npm (y la rama default de GitHub, para que quien entra al repo vea lo publicado) y `dev`, donde se trabaja. Detalle en [docs/development.md](docs/development.md#ramas).

- Todo cambio sale de `dev` y vuelve con un PR a `dev` (squash): `gh pr create --base dev`, porque sin `--base` va a `main`. La base es `dev`, nunca la rama de otro PR. Mientras `dev` espera que se publique una versión, lo de la siguiente sale de su rama (`2.10`) y vuelve a ella.
- Un PR a `main` es solo una release (`release/vX.Y.Z` desde `dev`, con la skill `release`) o un hotfix de algo ya publicado (rama desde `main`). Si un PR de trabajo apunta a `main`, cambiá la base a `dev` antes de mergear.
- Después de cada release o hotfix, `main` vuelve a `dev` con merge commit (ver la skill `release`).

## Convenciones de código

Mantené criterio propio: verificá siempre por tu cuenta y no asumas como correctas las respuestas o el código generado por otros agentes.

Cómo se decide (reutilizar antes de escribir, cuándo abstraer, cuánto control lleva cada cambio y cuándo está terminado): [docs/estandares.md](docs/estandares.md).

- Validar explícitamente toda entrada del usuario.
- Mantener el parseo de la CLI separado de las llamadas a ARCA y de las reglas de negocio.
- Preferir funciones puras en `lib` y `modules`.
- Modelar tipos de comprobante y flags con constantes tipadas o uniones discriminadas, no con números mágicos.
- No hardcodear CUITs, certificados, rutas de tickets, puntos de venta ni defaults de comprobantes en módulos reutilizables.
- Antes de agregar una dependencia, revisar si Node o lo que ya está instalado lo cubre; en `src/`, también `@arcasdk/core`. El SDK propio no usa `@arcasdk/core` ni para los tipos.
- El CLI tiene que seguir corriendo después de cada paso.

## Contrato público

Comandos, flags, claves de config y formatos JSON son contrato público y no cambian en silencio.

- Si un cambio saca o renombra un comando, flag, clave de config o campo de `--json`, o cambia lo que hace un comando existente (también un default), frená y planteale a la persona el tradeoff y la transición antes de implementarlo: hay usuarios externos, y lo viejo queda deprecado hasta la próxima versión mayor.
- La salida humana no es contrato; `--json` sí.
- Un cambio visible actualiza las filas que le tocan de la tabla de [CONTRIBUTING.md](CONTRIBUTING.md#documentación) (en Claude Code, skill `sincronizar-docs`) y, si afecta a quien usa el CLI, [CHANGELOG.md](CHANGELOG.md). `docs-sync.test.ts` controla que cada comando, flag y clave aparezca en `docs/` y `llms.txt`, y `examples-valid.test.ts` pasa por el parser real los ejemplos de facturación y los JSON de `--cargar`; el resto de los ejemplos se prueban con `bun run dev`. Si Prettier falla por tablas desalineadas, `bun run lint:prettier:fix`.
- Las decisiones de arquitectura se registran en [docs/architecture.md](docs/architecture.md).

## Seguridad

- No commitear certificados, claves privadas, tokens ni `.env`.
- Los secretos se resuelven desde rutas de archivo configuradas por el usuario, nunca desde el código.
- La salida y los logs muestran las respuestas crudas de ARCA solo con `--bruto`, y nunca el contenido de certificados, claves ni tickets.
- `testing` es el entorno por defecto y `emitir` es `false`: sin `--emitir`, en una terminal se pregunta antes de emitir. Con `entorno produccion` y `emitir true` en la config se emite en producción sin flags; es a propósito, para usuarios que no quieren confirmar cada vez.
