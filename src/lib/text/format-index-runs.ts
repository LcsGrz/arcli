/** Los seguidos juntos: de tres en adelante, el rango (`#3 a #5`). `mark`, lo que va antes de cada número. */
export function formatIndexRuns(indexes: readonly number[], mark = '#'): string[] {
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
    run.length < 3 ? run.map((index) => `${mark}${index}`) : [`${mark}${run[0]} a ${mark}${run[run.length - 1]}`],
  );
}
