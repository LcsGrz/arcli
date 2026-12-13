import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { buildVoucherReview } from '../../modules/billing/voucher-review';
import { renderStorybookShowcase, type StorybookScene } from '../../modules/storybook/showcase';
import { writeTerminalOutput } from '../../ui';
import { configureSpanishHelp, createStorybookHelp } from '../help';
import { CLI_VERSION } from '../version';

import { formatVoucherReviewAsText } from './voucher-review.output';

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
  'json',
];

/** `` `bordes`, `certificados`, … o `json` ``: para la ayuda del argumento y el error. */
const SCENE_LIST = `${STORYBOOK_SCENES.slice(0, -1)
  .map((scene) => `\`${scene}\``)
  .join(', ')} o \`${STORYBOOK_SCENES.at(-1) ?? ''}\``;

/** La revisión de `--revisar` de un lote de ejemplo: uno con avisos y dos con errores. */
function voucherReviewSample(): string {
  return formatVoucherReviewAsText(
    buildVoucherReview({
      errors: [
        { code: 'INPUT_VALIDATION_ERROR', index: 2, message: 'El monto debe ser mayor a 0.', suggestion: null },
        {
          code: 'INPUT_VALIDATION_ERROR',
          index: 5,
          message: 'La factura C requiere documento del receptor. Usá `--cuit`.',
          suggestion: null,
        },
      ],
      valid: [
        { index: 1, warnings: [] },
        {
          index: 3,
          warnings: [
            'La fecha del comprobante (25/11/2026) es futura: las próximas facturas C van a tener que llevarla.',
          ],
        },
        { index: 4, warnings: [] },
      ],
    }),
    { batch: true, environment: 'testing' },
  );
}

export function registerStorybookCommand(program: Command): void {
  const command = program
    // Herramienta de desarrollo: funciona, pero no se lista en la ayuda.
    .command('storybook', { hidden: true })
    .description('ver escenas visuales del CLI con datos de ejemplo')
    .argument('[escena]', SCENE_LIST)
    .action((scene?: string) => {
      if (scene && !STORYBOOK_SCENES.includes(scene as StorybookScene)) {
        throw new InputValidationError(`La escena "${scene}" no es válida. Usá ${SCENE_LIST}.`);
      }

      writeTerminalOutput(
        renderStorybookShowcase(scene as StorybookScene | undefined, CLI_VERSION, {
          comprobantes: [voucherReviewSample()],
        }),
      );
    })
    .addHelpText('after', createStorybookHelp());

  configureSpanishHelp(command);
}
