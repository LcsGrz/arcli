---
name: release
description: Saca una versión de arcli a npm. Arma el PR release/vX.Y.Z de dev a main, crea la release de GitHub (que crea el tag y dispara el workflow Release) y vuelve a llevar main a dev.
disable-model-invocation: true
argument-hint: '[patch|minor|major]'
---

# Release de arcli

Solo para quien mantiene arcli: publicar necesita permisos de escritura en el repo, el workflow Release y npm. Un colaborador no la necesita.

El procedimiento base está en [docs/development.md](../../../docs/development.md#sacar-una-versión). Esta skill lo ejecuta con los formatos y gates que se usan en el repo. Antes de seguir, leé esa sección y la regla de versionado que trae.

Hay cuatro **gates**: puntos donde mostrás lo que vas a hacer y esperás un "dale" explícito del usuario. Lo que pasa después de un gate es público o irreversible, así que un gate aprobado habilita solo esa acción.

## 1. Estado de partida

La base es `dev`. Solo para un hotfix (un arreglo que ya se mergeó a `main`, ver [Ramas](../../../docs/development.md#ramas)) es `main`. En lo que sigue, `<base>` es una de las dos.

- `git fetch` y sin cambios en archivos versionados. Lo que no se versiona (por ejemplo `.claude/settings.local.json`) no importa.
- `main` es ancestro de `origin/dev` (`git merge-base --is-ancestor origin/main origin/dev`). Si no lo es, falta volver a llevar a `dev` la release o el hotfix anterior: hacé el paso 7 antes de seguir.
- `## [Sin publicar]` en [CHANGELOG.md](../../../CHANGELOG.md) de `<base>` tiene entradas. Si está vacío, revisá `git log --no-merges vANTERIOR..origin/<base>`: si hay cambios que afectan a quien usa el CLI y les falta entrada, avisá y frená. Si no hay nada que publicar, frená.

- `bun run build && ARCLI_ARCA_PV_E=<pv de la E> bun run test:arca` pasa contra ARCA testing, desde `<base>` actualizada (ver [Contra ARCA testing](../../../docs/development.md#contra-arca-testing)). Usa el certificado de testing de la config y nunca producción; puede emitir comprobantes de prueba. Si falla, frená y mostrale al usuario qué caso falló: un "ARCA aprobó" es una regla local más estricta que ARCA y un código distinto es un manual que cambió, y en los dos casos decide el usuario antes de la release.

- `npm view @arcli/pdf version` contesta. Si da 404, frená: la primera versión la publica a mano el usuario (ver [Los dos paquetes en npm](../../../docs/development.md#los-dos-paquetes-en-npm)). Si la publicó recién, el CI tiene 2 días para publicar la siguiente: en esta release sube su versión aunque no haya cambiado.
- `git diff --stat vANTERIOR..origin/<base> -- packages/pdf/src packages/pdf/package.json`: si hay cambios y su versión es la que ya está en npm, hay que subirla en el paso 3.

**Listo cuando:** sabés qué PRs entran (los `#N` de `git log --oneline --no-merges vANTERIOR..origin/<base>`), tenés las entradas de "Sin publicar" y `bun run test:arca` está en verde.

## 2. Versión

Elegí patch, minor o major con la regla de versionado de `docs/development.md`, leyendo las entradas y no los títulos de commit. Si el usuario pasó un argumento y no coincide con lo que dice la regla, decíselo antes de seguir. Una clave de config nueva o un default que cambia es minor. Un cambio que rompe comandos, flags, claves o `--json` es major y necesita una sección que explique qué cambia para quien ya lo usa.

**Listo cuando:** tenés `X.Y.Z` y una frase con el motivo.

## 3. Rama y cambios

Creá `release/vX.Y.Z` desde `origin/<base>` y tocá exactamente estos archivos (más los de `@arcli/pdf`, si sube, y los de las demos, en una minor o major):

- `CHANGELOG.md`:
  - Renombrá las entradas a `## [X.Y.Z] - AAAA-MM-DD` (fecha de hoy, con ` · Nombre` si es una X.Y.0 o X.0.0 con funciones nuevas) y dejá arriba un `## [Sin publicar]` vacío.
  - Con la skill `changelog` (sección "En /release"): ordená las entradas por importancia y armá el resumen, el nombre, los destacados y el aviso "Puede afectar scripts". Mostráselos al usuario y esperá su ok antes del Gate 1.
  - Al final: `[Sin publicar]` compara `vX.Y.Z...HEAD` y se suma `[X.Y.Z]: .../compare/vANTERIOR...vX.Y.Z`.
- `package.json`: `"version"`.
- `src/cli/version.ts`: `CLI_VERSION`. Un test verifica que coincida con `package.json`.
- `docs/que-se-probo.md` (minor y major): mirá la tabla contra lo que emitió `test:arca` y lo que contaron los usuarios, y poné la fecha y la versión. Un comprobante nuevo entra aunque no se haya probado. Un test falla si la versión quedó vieja.
- Solo si sube `@arcli/pdf`: `version` en `packages/pdf/package.json`, la misma en `dependencies` de la raíz, y `bun install` para `bun.lock`.

- En una minor o major, `docs/assets/demo/`: con la versión ya subida, corré la skill `regrabar-demos`, así el sitio, el README y el video muestran la versión que sale. Va después de `bun run test:arca`, que emite en el mismo punto de venta. En un parche, solo si cambió algo que se ve en ellas.

Después corré `bun run lint && bun run open-source:check` (lo mismo que el CI: typecheck, tests, build, e2e y `pack:check`), y `node dist/cli/index.js --version` tiene que imprimir `X.Y.Z`. Anotá cuántos tests pasaron.

**Mutation testing (minor y major, no en los parches):** `node scripts/agent/stryker.mjs` muta lo cambiado en `src/` desde el último tag, con la config real aislada. Nunca `npx stryker` directo. Tarda horas (la de la 2.7, solo sobre lo nuevo: más de 6.000 mutantes): corrélo en segundo plano y apenas empieza la release; usa 8 procesos por defecto (`--concurrencia <n>` para cambiarlo). No bloquea la release: mostrale al usuario el puntaje de lo cambiado y los mutantes que sobrevivieron en lógica (no en textos ni en vista previa), y que decida si se arreglan antes o quedan como ticket. Si el script sale con 3, la config real cambió: frená y avisá.

**Listo cuando:** el diff toca solo esos archivos, todo pasa, la versión compilada es `X.Y.Z` y, si es minor o major, el usuario vio las demos nuevas y el resultado de Stryker.

## 4. Gate 1: commit, push y PR

Mostrá el diff y el cuerpo del PR, y esperá el ok. El commit y el título del PR son `vX.Y.Z`, y el PR va contra `main` (`gh pr create --base main`). Cuerpo:

```markdown
## Release X.Y.Z

Prepara la versión X.Y.Z con #A y #B. El detalle está en [`CHANGELOG.md`](https://github.com/LcsGrz/arcli/blob/release/vX.Y.Z/CHANGELOG.md).

- **Área:** resumen en una línea.

### Por qué es <patch|minor|major>

Qué cambia del contrato y qué no.

### Verificación

- `bun run lint` y `bun run open-source:check` (N tests) pasan.
- `arcli --version` devuelve `X.Y.Z`.
```

Después esperá el CI del PR con `gh pr checks --watch`. Si falla, arreglalo en la rama y repetí la verificación del paso 3.

**Listo cuando:** el PR está abierto y el CI en verde.

## 5. Gate 2: merge

Pedí el ok para mergear. El merge es squash: `gh pr merge <N> --squash --delete-branch`, que deja en `main` un solo commit `vX.Y.Z (#N)` con todo lo que traía `<base>`. Después `git switch main && git pull`.

**Listo cuando:** `main` local apunta al commit `vX.Y.Z (#N)` y `src/cli/version.ts` dice `X.Y.Z`.

## 6. Gate 3: tag, release de GitHub y npm

Pedí el ok una sola vez, con las notas a la vista: crear la release dispara la publicación en npm, y una versión publicada no se puede reusar.

1. Notas: el cuerpo de la sección `[X.Y.Z]` del CHANGELOG, sin la línea `## [X.Y.Z] - fecha`. Guardalo en un archivo del scratchpad.
2. `gh release create vX.Y.Z --target main --title "vX.Y.Z · Nombre" --notes-file <archivo>`, con el nombre de la versión del título del CHANGELOG; sin nombre (un patch), `--title vX.Y.Z`. El commit y el título del PR siguen siendo `vX.Y.Z`. Esto crea también el tag y dispara el workflow `Release`, que publica en npm.
3. Buscá el run con `gh run list --workflow release.yml --limit 1` y seguilo con `gh run watch <id> --exit-status`. Cuando `build` termina, `publish` espera la aprobación del environment `npm`: avisale al usuario que la apruebe en Actions ("Review deployments"). No la apruebes vos.
4. Confirmá con `npm view arcli version`, que tiene que devolver `X.Y.Z`, y con `npm view @arcli/pdf version`, que tiene que ser la de `packages/pdf/package.json`. Puede tardar unos minutos en propagarse.

Si el workflow falla, mostrá el log (`gh run view <id> --log-failed`) y frená. La salida es arreglar la causa y usar "Re-run jobs" en Actions sobre el mismo tag; el tag y la release se borran solo si el usuario lo pide.

**Listo cuando:** la release de GitHub `vX.Y.Z` existe, el run de Release terminó en verde y npm sirve `X.Y.Z` y su `@arcli/pdf`.

## 7. Gate 4: `main` vuelve a `dev`

El squash deja en `main` un commit que `dev` no tiene. Hasta que `main` vuelva a `dev`, el próximo PR a `main` choca. Va siempre, también después de un hotfix.

1. `gh pr create --base dev --head main --title "chore: main → dev después de vX.Y.Z"`, con un cuerpo de una línea que diga por qué.
2. Si GitHub marca conflictos (pasa si en `dev` se tocó el CHANGELOG mientras tanto), cerrá ese PR. Armá `sync/vX.Y.Z` desde `origin/dev`, corré `git merge origin/main`, resolvé los conflictos (las secciones publicadas salen de `main`, lo nuevo de "Sin publicar" queda) y abrí el PR desde esa rama.
3. Esperá el CI, pedí el ok y mergeá con **merge commit**: `gh pr merge <N> --merge`. Nunca con squash, porque volvería a dejar a `dev` sin el commit de `main`. Tampoco con `--delete-branch` si el head es `main`.
4. `git switch dev && git pull`.

**Listo cuando:** `git merge-base --is-ancestor origin/main origin/dev` da 0 y `src/cli/version.ts` de `dev` dice `X.Y.Z`.

## 8. Cierre

Reportá el link al PR, a la release, al run y al PR `main` → `dev`, y la versión que sirve npm. Si en el camino quedó algo pendiente (docs, GIF o entradas que faltaban en el CHANGELOG), listalo.
