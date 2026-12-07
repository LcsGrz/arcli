import { expect, it, vi } from 'vitest';

import { onceUntilFailure } from '../once';

it('sin `keepsFailure`, un error no se guarda: el pedido siguiente vuelve a consultar', async () => {
  const error = new Error('falló');
  const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
  const once = onceUntilFailure(query);

  await expect(once()).rejects.toBe(error);
  expect(await once()).toBe('ok');
  expect(await once()).toBe('ok');
  expect(query).toHaveBeenCalledTimes(2);
});

it('un error que `keepsFailure` acepta lo reciben los pedidos siguientes, sin volver a consultar', async () => {
  const error = new Error('no contestó');
  const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
  const once = onceUntilFailure(query, (failure) => failure === error);

  await expect(once()).rejects.toBe(error);
  await expect(once()).rejects.toBe(error);
  expect(query).toHaveBeenCalledTimes(1);
});

it('un error que `keepsFailure` no acepta se vuelve a consultar', async () => {
  const error = new Error('rápido');
  const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
  const once = onceUntilFailure(query, () => false);

  await expect(once()).rejects.toBe(error);
  expect(await once()).toBe('ok');
  expect(query).toHaveBeenCalledTimes(2);
});
