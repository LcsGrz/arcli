import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';

import base from './vitest.config';

// Solo para scripts/agent/stryker.mjs, la única forma permitida de correr Stryker (ver ese archivo).
if (process.env.ARCLI_STRYKER_AISLADO !== '1') {
  throw new Error('Stryker se corre solo con `node scripts/agent/stryker.mjs`: aísla la config real de ARCLI.');
}

export default mergeConfig(
  base,
  defineConfig({
    test: {
      // Estos leen src/ como texto, y en el código instrumentado los literales no están igual: public-contract busca los
      // códigos de error, y components-catalog-scenes, la lista de escenas de storybook.command.ts.
      exclude: [
        ...configDefaults.exclude,
        '.claude/worktrees/**',
        '.stryker-tmp/**',
        'src/cli/__tests__/public-contract.test.ts',
        'src/modules/storybook/__tests__/components-catalog-scenes.test.ts',
      ],
      pool: 'forks',
      // El código instrumentado es más lento: en la corrida inicial, las propiedades de precedencia (fast-check) pasaban
      // los 5 s de siempre y Stryker cortaba antes de mutar.
      testTimeout: 30_000,
    },
  }),
);
