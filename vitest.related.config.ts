import { defineConfig, mergeConfig } from 'vitest/config';

import base from './vitest.config';

// `vitest related` del pre-commit (lint-staged en package.json) y del hook Stop (scripts/agent/stop-check.mjs): 30 s por
// test y por hook (beforeEach, beforeAll y los demás). Ahí se mira qué hacen los tests y no cuánto tardan: con varios
// agentes corriendo la suite a la vez, uno de 1 s pasaba los 5 s y frenaba el commit de quien no lo tocó. El límite de
// siempre lo siguen poniendo `bun run test` y el CI.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  }),
);
