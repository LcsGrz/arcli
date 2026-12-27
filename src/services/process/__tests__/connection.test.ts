import { lookup } from 'node:dns';
import { beforeEach, expect, it, vi } from 'vitest';

import { waitForConnection } from '../connection';

vi.mock('node:dns', () => ({ lookup: vi.fn() }));

/** `failures`: cuántas veces no se encuentra ARCA antes de encontrarla. */
const offlineFor = (failures: number) => {
  let left = failures;

  vi.mocked(lookup).mockImplementation(((_host: string, done: (error: Error | null) => void) => {
    done(left > 0 ? new Error('ENOTFOUND') : null);
    left -= 1;
  }) as never);
};
const wait = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.mocked(lookup).mockReset();
  wait.mockClear();
});

it('con internet sigue enseguida', async () => {
  offlineFor(0);
  expect(await waitForConnection(wait)).toBe(true);
  expect(wait).not.toHaveBeenCalled();
});

it('recién despierta, espera a que vuelva la red', async () => {
  offlineFor(3);
  expect(await waitForConnection(wait)).toBe(true);
  expect(wait).toHaveBeenCalledTimes(3);
});

it('sin internet se rinde a los 2 minutos', async () => {
  offlineFor(Infinity);
  expect(await waitForConnection(wait)).toBe(false);
  expect(lookup).toHaveBeenCalledTimes(8);
  expect(wait).toHaveBeenCalledTimes(7);
});
