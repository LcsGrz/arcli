import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

import { SENDING_EXPIRES_MS } from '../../../lib/time/times';

import { createStory, type Label, skipRechecks, type Step, storyText } from './pending-retry.model';

/*
 * Todas las historias de hasta `LENGTH` pasos con dos ventas y, más allá, una muestra con semilla fija: hasta tres ventas,
 * reintentos de a uno y esperas de distinto largo. Fuera de la suite se recorrieron una vez todas las de cinco pasos con dos
 * ventas y las de cuatro con tres y de a uno.
 */
const LENGTH = 4;
const SAMPLE = { maxLength: 10, numRuns: 200, seeds: [1, 2, 3, 4, 5, 6, 7, 8] };

const LINES = ['bien', 'llega y se corta', 'no llega'] as const;
const LOADS = [...LINES, 'pendiente'] as const;
const ANSWERS = [...LINES, 'sin número'] as const;

beforeAll(skipRechecks);

describe('un comprobante por venta, con lo que la persona sabe', () => {
  /** Las ventas ya cargadas y una nueva: así `a` y `b` cambiadas no son otra historia. */
  const salesFor = (steps: readonly Step[]): readonly Label[] =>
    steps.some((step) => 'carga' in step) ? ['a', 'b'] : ['a'];

  const nextSteps = (steps: readonly Step[]): readonly Step[] => [
    ...salesFor(steps).flatMap((carga) => LOADS.map((line) => ({ carga, line }))),
    ...LINES.map((line) => ({ line, reintenta: 'todas' as const })),
    ...ANSWERS.map((contesta) => ({ contesta })),
  ];

  let stories = 0;

  /** `false` si el último paso no hizo nada: las que siguen son otra historia. */
  async function holds(steps: readonly Step[]): Promise<boolean> {
    const story = createStory();
    let isStep = true;

    for (const step of steps) {
      // Lo que se mandó recién ya no puede llegar.
      story.wait('carga' in step ? 0 : SENDING_EXPIRES_MS);
      isStep = await story.take(step);
    }

    await (isStep && story.end());

    return isStep;
  }

  /** Esta y todas las que la siguen; las que fallan, con su motivo. */
  async function visit(steps: readonly Step[]): Promise<readonly string[]> {
    try {
      if (!(await holds(steps))) {
        return [];
      }
    } catch (error) {
      return [`${storyText(steps)}: ${(error as Error).message}`];
    }

    stories += 1;

    const broken: string[] = [];

    for (const step of steps.length < LENGTH ? nextSteps(steps) : []) {
      broken.push(...(await visit([...steps, step])));
    }

    return broken;
  }

  // De a una por comienzo, para que ninguna tarde mucho.
  const first = nextSteps([]).filter((step) => 'carga' in step);
  const starts = first.flatMap((step) => nextSteps([step]).map((next) => [step, next]));

  it.each(starts.map((start) => ({ name: storyText(start), start })))(
    `$name: todas las de hasta ${LENGTH} pasos`,
    async ({ start }) => {
      expect(await visit(start)).toEqual([]);
    },
  );

  it('se recorrieron todas', () => {
    expect(stories, 'si baja, el modelo dejó de dar pasos').toBe(2202);
  });

  it.each(SAMPLE.seeds)('una muestra de historias más largas, semilla %i', async (seed) => {
    const step: fc.Arbitrary<Step> = fc.oneof(
      fc.record({ carga: fc.constantFrom('a', 'b', 'c'), line: fc.constantFrom(...LOADS) }),
      fc.record({
        line: fc.constantFrom(...LINES),
        reintenta: fc.constantFrom('la más nueva', 'la más vieja', 'todas'),
      }),
      fc.record({ contesta: fc.constantFrom(...ANSWERS) }),
    );
    const wait = fc.constantFrom(0, 1000, SENDING_EXPIRES_MS / 2, SENDING_EXPIRES_MS);

    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(wait, step), { maxLength: SAMPLE.maxLength, minLength: LENGTH + 1, size: 'max' }),
        async (steps) => {
          const story = createStory();

          for (const [ms, next] of steps) {
            story.wait(ms);
            await story.take(next);
          }

          await story.end();
        },
      ),
      { numRuns: SAMPLE.numRuns, seed },
    );
  });
});
