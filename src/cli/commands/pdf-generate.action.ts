import type { Command } from 'commander';

import type { IssuedPdfOptions } from './issued-pdf.options';
import { generateIssuedPdf, writeIssuedPdf } from './issued-pdf.shared';

export async function generatePdf(
  shortcut: string,
  number: string,
  options: IssuedPdfOptions,
  self: Command,
): Promise<void> {
  await writeIssuedPdf(await generateIssuedPdf(shortcut, number, options, self));
}
