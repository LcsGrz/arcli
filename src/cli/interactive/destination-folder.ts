import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { BACK, type Back } from '../../modules/interactive/wizard';

import { askTextStep } from './prompts';

/** "¿En qué carpeta lo guardamos?", para Libro IVA y los comprobantes de un período: Enter deja la actual. */
export async function askDestinationFolder(): Promise<Back | string> {
  const answer = await askTextStep('¿En qué carpeta lo guardamos?', {
    defaultValue: process.cwd(),
    hint: '(podés arrastrar la carpeta)',
  });

  return answer === BACK ? BACK : normalizeDroppedPath(answer, process.platform) || process.cwd();
}
