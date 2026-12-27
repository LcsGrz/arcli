import { defineConfig } from 'vitest/config';

// `bun run test:arca`: el `dist/` compilado contra ARCA testing, con tu config. Solo local; ver el archivo de tests.
export default defineConfig({
  test: {
    // Tampoco estos instalan la tarea, muestran notificaciones ni abren ventanas (system-guard.ts).
    env: { ARCLI_SIN_SISTEMA: '1' },
    fileParallelism: false,
    include: ['src/**/*.arca.ts'],
    testTimeout: 180_000,
  },
});
