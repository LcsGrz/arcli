import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import type { StorybookScene } from '../../modules/storybook/showcase';
import { configureSpanishHelp, createStorybookHelp } from '../help';

const STORYBOOK_SCENES: StorybookScene[] = [
  'bordes',
  'certificados',
  'clientes',
  'colores',
  'componentes',
  'comprobantes',
  'configuracion',
  'consultas',
  'datos',
  'errores',
  'exportacion',
  'iconos',
  'json',
];

/** `` `bordes`, `certificados`, … o `json` ``: para la ayuda del argumento y el error. */
const SCENE_LIST = `${STORYBOOK_SCENES.slice(0, -1)
  .map((scene) => `\`${scene}\``)
  .join(', ')} o \`${STORYBOOK_SCENES.at(-1) ?? ''}\``;

export function registerStorybookCommand(program: Command): void {
  const command = program
    // Herramienta de desarrollo: funciona, pero no se lista en la ayuda.
    .command('storybook', { hidden: true })
    .description('ver escenas visuales del CLI con datos de ejemplo')
    .argument('[escena]', SCENE_LIST)
    .option('--completo', 'todas las escenas seguidas, aunque haya terminal')
    .action(async (scene: string | undefined, options: { completo?: boolean }) => {
      if (scene && !STORYBOOK_SCENES.includes(scene as StorybookScene)) {
        throw new InputValidationError(`La escena "${scene}" no es válida. Usá ${SCENE_LIST}.`);
      }

      const { showStorybook } = await import('./storybook.action');

      await showStorybook(scene as StorybookScene | undefined, options);
    })
    .addHelpText('after', createStorybookHelp());

  configureSpanishHelp(command);
}
