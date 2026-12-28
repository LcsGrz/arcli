import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { castName } from '../lib/casts.mjs';
import { toWebp } from '../lib/images.mjs';
import { repoDir, siteDir } from '../lib/paths.mjs';

/** Los WebP ya hechos, por el hash del original y el modo: `bun run dev` no los vuelve a generar si la imagen no cambio. */
const cacheDir = join(siteDir, 'node_modules/.cache/arcli-webp');

/**
 * Copia las imagenes de `docs/assets` a `public/assets` (sin los videos) y el icono al logo del menu y al favicon.
 * De cada PNG y GIF agrega su WebP sin perdida (los GIF, animado), que es el que usan las paginas (`toWebp`). De un GIF
 * con grabacion (`.cast`), que las paginas reproducen en su lugar, solo el ultimo cuadro: lo que se ve sin JavaScript.
 */
export async function copyAssets(folders, casts) {
  const assetsDir = join(siteDir, 'public/assets');

  rmSync(assetsDir, { force: true, recursive: true });

  for (const folder of folders) {
    const from = join(repoDir, 'docs/assets', folder);

    if (existsSync(from)) {
      cpSync(from, join(assetsDir, folder), { filter: (path) => !path.endsWith('.mp4'), recursive: true });
      await Promise.all(
        readdirSync(from)
          .filter((name) => /\.(?:png|gif)$/.test(name))
          .map((name) => {
            const isCast = casts[castName(name)];
            const target = isCast ? `${castName(name)}-final.webp` : toWebp(name);

            return writeWebp(join(from, name), join(assetsDir, folder, target), { lastFrame: Boolean(isCast) });
          }),
      );
    }
  }

  // El logo del menu tiene que estar en src para que Astro lo procese.
  mkdirSync(join(siteDir, 'src/assets'), { recursive: true });
  cpSync(join(repoDir, 'docs/assets/imagenes/arcliIcon.svg'), join(siteDir, 'src/assets/logo.svg'));
  cpSync(join(repoDir, 'docs/assets/imagenes/arcliIcon.svg'), join(siteDir, 'public/favicon.svg'));
}

async function writeWebp(source, target, { lastFrame }) {
  const input = readFileSync(source);
  const hash = createHash('sha1').update(input).digest('hex');
  const cached = join(cacheDir, `${hash}${lastFrame ? '-final' : ''}.webp`);

  if (!existsSync(cached)) {
    mkdirSync(cacheDir, { recursive: true });
    // Sin `limitInputPixels`: un GIF se lee con todos sus cuadros apilados y pasa el limite de sharp.
    const read = { animated: true, limitInputPixels: false };
    const image = lastFrame
      ? sharp(input, { limitInputPixels: false, page: (await sharp(input, read).metadata()).pages - 1 })
      : sharp(input, read);

    await image.webp({ effort: 4, lossless: true }).toFile(cached);
  }

  cpSync(cached, target);
}
