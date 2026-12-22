import type { Command } from 'commander';

/** Si quien corre el comando escribió ese flag (un default no cuenta). */
export function isWritten(command: Command, flag: string): boolean {
  const option = command.options.find((candidate) => candidate.long === flag);

  return option !== undefined && command.getOptionValueSource(option.attributeName()) === 'cli';
}
