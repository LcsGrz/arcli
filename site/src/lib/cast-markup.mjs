/**
 * El HTML de una grabacion de terminal (`<arcli-cast>`, ver `lib/cast.ts`): lo arman `TerminalCast.astro` y, en las
 * docs, `scripts/transforms/gifs.mjs`. Las medidas (`info`) salen del `.cast` al construir el sitio, asi la ventana no
 * cambia de alto al cargar el reproductor.
 */

/** La forma de la ventana: cada letra mide 0,6 × 1,333, mas el margen del reproductor (2,5 columnas y 7/6 filas). */
const ratio = ({ cols, rows }) => `${Math.round((cols + 2.5) * 600)} / ${Math.round((rows + 7 / 6) * 1333)}`;

const escapeAttribute = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Las grabaciones y su cuadro final (`outputs/assets.mjs`), a partir de la URL de `assets/demo`. */
export const castUrls = (folder, name) => ({ final: `${folder}/${name}-final.webp`, src: `${folder}/${name}.cast` });

/**
 * `options` son las del reproductor que se quieran cambiar: `autoplay`, `loop`, `speed` e `idleTimeLimit`. Sin
 * JavaScript queda la imagen del cuadro final, con el texto alternativo. Todo en una linea: va adentro del Markdown.
 */
export function castMarkup({ alt, folder, info, name, options = {} }) {
  const { final, src } = castUrls(folder, name);
  const attributes = {
    'aria-label': alt,
    class: 'arcli-cast not-content',
    'data-cols': info.cols,
    'data-end': info.duration,
    'data-final': final,
    'data-rows': info.rows,
    'data-src': src,
    role: 'group',
    style: `--cast-ratio: ${ratio(info)}`,
    ...(Object.keys(options).length > 0 && { 'data-options': JSON.stringify(options) }),
  };
  const written = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`)
    .join('');

  return `<arcli-cast${written}><noscript><img src="${escapeAttribute(final)}" alt="${escapeAttribute(alt)}"></noscript></arcli-cast>`;
}
