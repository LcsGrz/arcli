import { Command } from 'commander';
import { beforeEach, expect, it, vi } from 'vitest';

import { serveMcp } from '../mcp.action';
import { registerMcpCommand } from '../mcp.command';

vi.mock('../mcp.action', () => ({ serveMcp: vi.fn() }));

beforeEach(() => void vi.mocked(serveMcp).mockClear());

function mcp(...args: readonly string[]) {
  const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });

  registerMcpCommand(program);

  return program.parseAsync(['node', 'arcli', 'mcp', ...args]);
}

it.each([[[]], [['']], [['', '  ']]])('abre el servidor con %j: un argumento vacío no cuenta', async (args) => {
  await mcp(...args);

  expect(serveMcp).toHaveBeenCalledOnce();
});

it.each([[['otro']], [['', 'otro']]])('con %j sobra uno', async (args) => {
  await expect(mcp(...args)).rejects.toMatchObject({
    code: 'commander.excessArguments',
    message: expect.stringContaining('got 1: otro.') as string,
  });
  expect(serveMcp).not.toHaveBeenCalled();
});
