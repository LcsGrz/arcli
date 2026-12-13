import { at } from './indices';

/** Slug de cada titulo (`##` a `####`) como lo arman GitHub y Starlight: minusculas, sin puntuacion, espacios a guiones. */
export function headingSlugs(markdown: string): Set<string> {
  return new Set(
    [...markdown.matchAll(/^#{2,4} (.+)$/gm)].map((match) =>
      at(match, 1)
        .toLowerCase()
        .replace(/[^\p{L}\p{N} -]/gu, '')
        .replace(/ /g, '-'),
    ),
  );
}
