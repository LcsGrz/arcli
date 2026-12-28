/**
 * El HTML de una grabacion de terminal (`<arcli-cast>`, ver `lib/cast.ts`): lo arman `TerminalCast.astro` y, en las
 * docs, `scripts/transforms/gifs.mjs`. Las medidas (`info`) salen del `.cast` al construir el sitio, asi la ventana no
 * cambia de alto al cargar el reproductor.
 */

/** La forma de la ventana: cada letra mide 0,6 × 1,333, mas el margen del reproductor (2,5 columnas y 7/6 filas). */
const ratio = ({ cols, rows }) => `${Math.round((cols + 2.5) * 600)} / ${Math.round((rows + 7 / 6) * 1333)}`;

const escapeAttribute = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * `folder` es la URL de `assets/demo`, con la grabacion y su cuadro final (`outputs/assets.mjs`). Sin JavaScript queda
 * la imagen de ese cuadro, con el texto alternativo. Todo en una linea: va adentro del Markdown.
 */
export function castMarkup({ alt, folder, info, name }) {
  const final = `${folder}/${name}-final.webp`;
  const attributes = {
    'aria-label': alt,
    class: 'arcli-cast not-content',
    'data-cols': info.cols,
    'data-end': info.duration,
    'data-final': final,
    'data-rows': info.rows,
    'data-src': `${folder}/${name}.cast`,
    role: 'group',
    style: `--cast-ratio: ${ratio(info)}`,
  };
  const written = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`)
    .join('');

  return `<arcli-cast${written}><noscript><img src="${escapeAttribute(final)}" alt="${escapeAttribute(alt)}"></noscript></arcli-cast>`;
}
