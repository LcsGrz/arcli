import { afterEach, describe, expect, it, vi } from 'vitest';

import { noticePanel } from '../../../ui';
import { CANCELLED_NOTICE } from '../../emission-texts';
import { runEmissionFromMenu } from '../emission-from-menu';

/**
 * Ctrl+C al emitirle a un cliente desde Clientes ("Emitir una factura a este cliente"): el aviso gris de "no se hizo
 * nada" (design system, "Un tipo, un componente"), no una línea suelta, y vuelve al menú.
 */
describe('runEmissionFromMenu', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('Ctrl+C: el aviso gris en su panel y vuelve sin error', async () => {
    vi.stubEnv('FORCE_COLOR', '1');

    let output = '';

    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });

    const cancelled = Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' });

    await expect(runEmissionFromMenu(() => Promise.reject(cancelled))).resolves.toBeUndefined();
    expect(output).toContain(noticePanel(CANCELLED_NOTICE, 'muted'));
  });
});
