/**
 * Si corre como un solo programa (`bun run programa:armar`), con Bun adentro: quien lo usa puede no tener Node ni npm, y
 * los archivos de ARCLI no están en el disco.
 */
export function isStandaloneProgram(): boolean {
  const bun: unknown = Reflect.get(globalThis, 'Bun');

  return (
    typeof bun === 'object' && bun !== null && 'isStandaloneExecutable' in bun && bun.isStandaloneExecutable === true
  );
}
