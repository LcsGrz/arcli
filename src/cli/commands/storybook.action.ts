import { buildVoucherReview } from '../../modules/billing/voucher-review';
import {
  renderStorybookShowcase,
  STORYBOOK_SCENE_ORDER,
  type StorybookAppScenes,
  type StorybookScene,
} from '../../modules/storybook/showcase';
import { writeTerminalOutput } from '../../ui';
import { showStorybookScenes } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { CLI_VERSION } from '../version';

import { formatVoucherReviewAsText } from './voucher-review.output';

/** La revisión de `--revisar` de un lote de ejemplo: uno con avisos y dos con errores. */
function voucherReviewSample(): string {
  return formatVoucherReviewAsText(
    buildVoucherReview({
      errors: [
        {
          code: 'INPUT_VALIDATION_ERROR',
          index: 2,
          message: 'El monto "0" no es válido: tiene que ser mayor a 0.',
          suggestion: null,
        },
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

export async function showStorybook(scene: StorybookScene | undefined, options: { completo?: boolean }): Promise<void> {
  const fromApp: StorybookAppScenes = { comprobantes: [voucherReviewSample()] };

  // En una terminal, de a una escena con ←/→: todas seguidas no dejan ver el comienzo. A un archivo o un pipe, todas.
  if (!scene && !options.completo && isInteractiveTerminal()) {
    await showStorybookScenes(
      STORYBOOK_SCENE_ORDER.map((name, position) => ({
        index: position + 1,
        panel: renderStorybookShowcase(name, CLI_VERSION, fromApp),
      })),
    );

    return;
  }

  writeTerminalOutput(renderStorybookShowcase(scene, CLI_VERSION, fromApp));
}
