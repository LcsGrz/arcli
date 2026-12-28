import { castMarkup } from '../../src/lib/cast-markup.mjs';
import { castName } from '../lib/casts.mjs';
import { inlineHtml } from '../lib/markdown.mjs';

/**
 * Un GIF solo en su linea pasa a una figura con marco y, abajo, su texto alternativo como leyenda. Si tiene al lado su
 * grabacion (`ctx.casts`, los `.cast` de `docs/assets/demo`), en vez del GIF va la grabacion.
 */
export function gifs(text, { casts = {} } = {}) {
  return text.replace(/^!\[([^\]]+)\]\(([^)\s]+\.gif)\)$/gm, (_, alt, src) => {
    const name = castName(src);
    const content = casts[name]
      ? castMarkup({ alt, folder: src.slice(0, src.lastIndexOf('/')), info: casts[name], name })
      : `<img src="${src}" alt="${alt}" loading="lazy">`;

    return `<figure class="arcli-gif">${content}<figcaption>${inlineHtml(alt)}</figcaption></figure>`;
  });
}
