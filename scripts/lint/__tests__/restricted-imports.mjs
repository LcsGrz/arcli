import { ESLint, Linter } from 'eslint';
import eslintTS from 'typescript-eslint';

const eslint = new ESLint();

/**
 * Los errores de `no-restricted-imports` (la de ESLint y la de typescript-eslint) que da `code` con la config que
 * ESLint calcula para `file`, sin lint tipado: un test prueba una frontera con un import de ejemplo sin escribir
 * archivos.
 */
export async function restrictedImports(file, code) {
  const { rules = {} } = await eslint.calculateConfigForFile(file);
  const restricting = Object.fromEntries(
    Object.entries(rules).filter(([name]) => name.endsWith('no-restricted-imports')),
  );

  return new Linter()
    .verify(
      code,
      [
        {
          files: ['**/*.ts'],
          languageOptions: { parser: eslintTS.parser },
          plugins: { '@typescript-eslint': eslintTS.plugin },
          rules: restricting,
        },
      ],
      file,
    )
    .map(({ message, ruleId }) => `${ruleId}: ${message}`);
}
