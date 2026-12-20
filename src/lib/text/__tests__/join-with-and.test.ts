import { describe, expect, it } from 'vitest';

import { joinWithAnd } from '../join-with-and';

describe('joinWithAnd', () => {
  it('une con comas y una y al final', () => {
    expect(joinWithAnd([])).toBe('');
    expect(joinWithAnd(['a'])).toBe('a');
    expect(joinWithAnd(['a', 'b'])).toBe('a y b');
    expect(joinWithAnd(['a', 'b', 'c'])).toBe('a, b y c');
  });

  it('acepta otro separador final', () => {
    expect(joinWithAnd(['A'], ' o ')).toBe('A');
    expect(joinWithAnd(['A', 'B', 'C'], ' o ')).toBe('A, B o C');
    expect(joinWithAnd(['x', 'y'], ', y ')).toBe('x, y y');
  });
});
