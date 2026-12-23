/** Los seguidos juntos: de tres en adelante, el rango (`#3 a #5`). Tambien la linea de la vista del lote. */
export function formatIndexRuns(indexes: readonly number[]): string[] {
  const runs: number[][] = [];

  for (const index of indexes) {
    const run = runs.at(-1);

    if (run?.at(-1) === index - 1) {
      run.push(index);
    } else {
      runs.push([index]);
    }
  }

  return runs.flatMap((run) =>
    run.length < 3 ? run.map((index) => `#${index}`) : [`#${run[0]} a #${run[run.length - 1]}`],
  );
}
