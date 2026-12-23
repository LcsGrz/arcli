import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Desde el fuente, como el typecheck: los tests corren sin compilar packages/pdf.
  resolve: {
    alias: [
      { find: /^@arcli\/pdf$/, replacement: fileURLToPath(new URL('packages/pdf/src/index.ts', import.meta.url)) },
    ],
  },
  test: {
    // Los worktrees de revisión y los sandbox de Stryker viven adentro del repo y traen su propia copia de los tests.
    exclude: [...configDefaults.exclude, '.claude/worktrees/**', '.stryker-tmp/**'],
    // Procesos, no worker threads: en un thread, el HOME que fija el setup no cambia `os.homedir()` y Conf (via
    // env-paths) apuntaria a la config real. Lo dejamos explicito por si el default de vitest o de quien lo corre
    // (el runner de Stryker usa threads) cambia; el setup igual fija ARCLI_CONFIG_DIR y lo controla (TEST-14).
    pool: 'forks',
    setupFiles: ['src/__tests__/setup.ts'],
    // 30 s por test y por hook en todos lados: el CI, el pre-commit y el hook Stop. Los tests miran qué hace el código y
    // no cuánto tarda. Con el runner frenado (hasta unos 20 s en Windows, ARQ-23) o varios agentes corriendo la suite,
    // uno de 1 s pasaba los 5 s de vitest y cortaba un cambio que no lo tocaba.
    hookTimeout: 30_000,
    testTimeout: 30_000,
    coverage: {
      exclude: ['src/**/__tests__/**', 'src/testing/**', 'src/modules/storybook/**'],
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Un punto debajo de lo medido, redondeado hacia abajo, para que una baja se note sin que la diferencia entre
      // sistemas operativos rompa el CI (19/11/2026, TEST-9: 91,5 ramas, 96,7 funciones, 96,2 líneas y 96,2
      // sentencias; billing 90,6, 99,2, 96,5 y 96,6). Si la cobertura sube, subilos.
      thresholds: {
        branches: 90,
        functions: 95,
        lines: 95,
        statements: 95,
        'src/modules/billing/**': {
          branches: 89,
          functions: 98,
          lines: 95,
          statements: 95,
        },
      },
    },
  },
});
