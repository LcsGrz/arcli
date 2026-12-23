import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportVoucherKind } from '../../../modules/catalog/export-kinds';
import type { VoucherKindDefinition } from '../../../modules/catalog/voucher-kind.types';
import {
  exportInvoiceChoice,
  initialVoucherKind,
  invoiceKindChoices,
  reciboChoices,
} from '../../../modules/interactive/choices';
import { BACK } from '../../../modules/interactive/wizard';
import { type Choice, chooseStep } from '../prompts';

/*
 * Revisión de #375 (CI, `closed-output.e2e.ts`): en "¿Qué comprobante querés emitir?", escribir "factura c" coincide
 * con las tres facturas (la "c" está en "factura") y marcaba la primera: con el orden A, B, C, la Factura A. Con la
 * lista real (`listSelect`), lo escrito marca la que mejor coincide.
 */

const streams = vi.hoisted(() => ({ input: undefined as unknown, output: undefined as unknown }));

vi.mock('../list-select', async (importOriginal) => {
  const real = await importOriginal<typeof import('../list-select')>();

  return {
    ...real,
    listSelect: ((config: never, context: object = {}) =>
      real.listSelect(config, { ...context, input: streams.input, output: streams.output } as never)) as never,
  };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

type Kind = ExportVoucherKind | VoucherKindDefinition;

/** Abre la lista con la C marcada, escribe `term`, aprieta Enter y devuelve el atajo elegido. */
async function typeAndEnter(choices: ReadonlyArray<Choice<Kind>>, term: string): Promise<string | undefined> {
  const input = new PassThrough();

  streams.input = input;
  streams.output = new PassThrough();

  const answer = chooseStep<Kind>('¿Qué comprobante querés emitir?', choices, initialVoucherKind(choices), undefined, {
    filter: true,
  });

  await tick();
  input.write(term);
  await tick();
  input.write('\r');

  const chosen = await answer;

  return chosen === BACK ? undefined : chosen.shortcut;
}

const invoices = (): Array<Choice<Kind>> => [...invoiceKindChoices(), exportInvoiceChoice()];

describe('escribir en el selector de comprobantes marca la que mejor coincide', () => {
  afterEach(() => {
    streams.input = undefined;
    streams.output = undefined;
  });

  it.each([
    ['factura c', 'fc'],
    ['factura a', 'fa'],
    ['factura b', 'fb'],
    ['fce b', 'fceb'],
    ['credito b', 'fceb'],
    ['factura e', 'fe'],
  ])('"%s" marca %s', async (term, shortcut) => {
    expect(await typeAndEnter(invoices(), term)).toBe(shortcut);
  });

  it.each([
    ['recibo c', 'rc'],
    ['recibo a', 'ra'],
  ])('en los recibos, "%s" marca %s', async (term, shortcut) => {
    expect(await typeAndEnter(reciboChoices(), term)).toBe(shortcut);
  });
});
