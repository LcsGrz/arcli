import net from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type ArcaServer, startArcaServer } from '../../../testing/arca-server';
import { waitForConnection } from '../connection';

/** El pedido de verdad, con el ARCA falso: la dirección se encuentra siempre, así que solo cuenta si contesta. */
const { connect } = net.Socket.prototype;
let server: ArcaServer;
let isUp = true;
const wait = vi.fn(() => Promise.resolve());

const stop = async () => {
  if (isUp) {
    isUp = false;
    await server.stop();
  }
};

beforeEach(async () => {
  wait.mockReset().mockResolvedValue(undefined);
  server = await startArcaServer({ redirect: true });
  isUp = true;
});
afterEach(stop);

it.each(['testing', 'produccion'] as const)('en %s, si contesta sigue enseguida', async (environment) => {
  expect(await waitForConnection(environment, wait)).toBe(true);
  expect(wait).not.toHaveBeenCalled();
  expect(server.requests.map(({ operation }) => operation)).toEqual(['FEDummy']);
});

it('ARCA caída, pero que contesta, es conexión', async () => {
  server.respond(() => ({ estado: 503 }));
  expect(await waitForConnection('testing', wait)).toBe(true);
});

it('recién despierta, espera a que vuelva la red', async () => {
  let cuts = 3;

  server.respond(() => (cuts-- > 0 ? { corta: () => undefined } : undefined));
  expect(await waitForConnection('testing', wait)).toBe(true);
  expect(wait).toHaveBeenCalledTimes(3);
});

it('si la dirección se encuentra y nadie acepta la conexión, se rinde', async () => {
  // El puerto 1 de esta computadora: nadie escucha.
  const refused = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function refuse(this: net.Socket) {
    return Reflect.apply(connect, this, [{ host: '127.0.0.1', port: 1 }]) as net.Socket;
  });

  try {
    expect(await waitForConnection('testing', wait)).toBe(false);
  } finally {
    refused.mockRestore();
  }

  expect(wait).toHaveBeenCalledTimes(7);
  expect(server.requests).toEqual([]);
});
