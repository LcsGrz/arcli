---
name: regrabar-demos
description: Regraba las demos de la terminal (los .cast del sitio, los GIF del README y el video promocional) contra ARCA testing, las revisa y muestra el sitio en local. Usala cuando cambió algo que se ve en ellas (colores, textos, pantallas del asistente), cuando `sincronizar-docs` dice que un GIF quedó viejo y en cada versión menor o mayor, desde la skill `release`.
argument-hint: '[interactivo|consultar|comandos|promo]'
---

# Regrabar las demos

Solo para quien mantiene arcli: usa el certificado de testing y **emite comprobantes de prueba en ARCA testing**, nunca en producción. Cómo funciona la grabación está en [docs/development.md](../../../docs/development.md#imágenes-y-gif-del-readme): esta skill suma lo que hay que preparar antes y revisar después.

## 1. Preparar

- **La rama** es la que tiene lo que se quiere mostrar. En una release, `release/vX.Y.Z` con la versión ya subida: el logo de las demos muestra ese número.
- **Las herramientas:** `node`, `bun`, `jq`, `python3` y `vhs`. Sin `vhs` solo se puede grabar con `--cast`, y los GIF y el video quedan viejos: decilo.
- **La config:** una con `cuit` y las credenciales de testing. Se pasa su ruta en `ARCLI_DEMO_CONFIG`; la clave no se abre ni se muestra. Con varios CUIT en la config no sirve.
- **Nadie más emite** en ese punto de venta mientras se graba (`bun run test:arca`, otra sesión): sus comprobantes aparecen en `consultar`.

**Listo cuando:** `bun run build` pasa y `node dist/cli/index.js --version` dice la versión que se tiene que ver.

## 2. Cargar facturas creíbles

`consultar` muestra las últimas 10 facturas C. Las de las pruebas son de $ 1 o $ 200, así que se emiten otras 10 justo antes de grabar, en el punto de venta de la config:

```bash
export ARCLI_DEMO_CONFIG=/ruta/config.json
for monto in 85000 142500 38900 210000 64750 97300 156000 45200 118400 73600; do
  ARCLI_CONFIG_DIR="$(dirname "$ARCLI_DEMO_CONFIG")" node dist/cli/index.js \
    fc --monto "$monto" --consumidor-final --concepto productos --emitir --sin-pdf --testing --json
done
```

**Listo cuando:** las 10 salieron con `"estado": "aprobado"`. Hace falta solo si se graba `consultar`.

## 3. Grabar

```bash
scripts/demo/record.sh                                   # todas: .cast, GIF y video (unos 5 minutos)
scripts/demo/record.sh docs/assets/tapes/consultar.tape  # una sola
```

**Listo cuando:** termina con "Listo" y `git status` muestra cambiados solo archivos de `docs/assets/demo/`.

## 4. Revisar

Son públicas y no se arreglan después de publicar, así que se miran todas:

- `bun run vitest run site/scripts/__tests__/casts.test.mjs scripts/demo`: ni carpetas de la máquina ni un CUIT real en los `.cast`.
- **Cuadros sueltos de cada GIF y del video**, que ese test no mira. Con `ffmpeg`, una lámina por archivo (un cuadro cada 4 s, hasta 64 s), y se abre la imagen:

  ```bash
  ffmpeg -i docs/assets/demo/consultar.gif -vf "fps=1/4,scale=600:-1,tile=4x4" -frames:v 1 <carpeta temporal>/consultar.png
  ```

- En cada una: ningún nombre, DNI, email ni CUIT que no sea `20-11111111-2`; el entorno dice TESTING; ARCA figura funcionando, sin "sin respuesta" ni "sin verificar"; no hay errores; el flujo llega al final (en `interactivo`, el CAE); los importes son creíbles, y se ve la versión que corresponde.

Si algo no está bien, se repite solo esa grabación. Si sale igual, el guion (`docs/assets/tapes/`) quedó viejo respecto de las pantallas: se arregla ahí, no en la grabación.

**Listo cuando:** miraste las cuatro y cada una cumple todo.

## 5. Mostrar

En `site/`, `bun install --frozen-lockfile`, `bun run build` y `bunx astro preview`. En la portada, `/uso/asistente/` y `/uso/comandos/` la grabación arranca sola y queda centrada en su caja. Pasale a la persona el link local y esperá su ok; no se publica nada.

**Listo cuando:** la persona las vio. Los archivos van en un commit, `docs: regraba las demos`, o dentro de la rama de la release. Al terminar, `bunx astro preview stop`.
