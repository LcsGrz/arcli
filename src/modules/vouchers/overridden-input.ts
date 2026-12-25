/** Que flag hace que cada dato del archivo de `--cargar` no vaya. La tabla es de cada familia. */
export type Discards<Levels, File> = ReadonlyArray<
  readonly [when: (levels: Levels) => boolean, keys: ReadonlyArray<keyof File>]
>;

/**
 * Un flag que cambia a quien, que comprobante o que moneda descarta del archivo los datos que dependian del valor
 * anterior: despues se mezcla como si no estuvieran. Los del comprobante asociado se deciden al mezclarlo
 * (`mergeAssociatedVoucher`).
 */
export function dropOverridden<File extends object, Levels extends { readonly file: File }>(
  levels: Levels,
  discards: Discards<Levels, File>,
): { readonly discarded: ReadonlySet<keyof File>; readonly file: File } {
  const discarded = new Set(discards.flatMap(([when, keys]) => (when(levels) ? keys : [])));
  const file = Object.fromEntries(
    Object.entries(levels.file).filter(([key]) => !discarded.has(key as keyof File)),
  ) as File;

  return { discarded, file };
}
