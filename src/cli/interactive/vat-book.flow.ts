import { resolve } from 'node:path';

import { monthArcaPeriod } from '../../lib/dates/periods';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { upperFirst } from '../../lib/text/title-case';
import { BACK } from '../../modules/interactive/wizard';
import { notApplicableByCondition } from '../../modules/vat-book/vat-book';
import { formatVatBookMonth, parseVatBookPeriod } from '../../modules/vat-book/vat-book.period';
import { formatPeriod } from '../../modules/vat-book/vat-book.presenter';
import { attentionPanel, writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT } from '../local-records';
import { formatVatBookAsText } from '../vat-book-output';
import { prepareVatBook, writeVatBook } from '../vat-book-run';

import { waitForArca } from './arca-wait';
import { askTextStep, type Choice, chooseStep, confirm } from './prompts';
import type { InteractiveSession } from './session';

/** Los meses que se ofrecen: el último cerrado y los once anteriores. El mes en curso no, porque todavía no terminó. */
const MONTHS_OFFERED = 12;

/** Los meses cerrados, del más nuevo al más viejo, como `Noviembre de 2026`; el valor es `AAAA-MM`. */
function monthChoices(now: Date): Array<Choice<string>> {
  return Array.from({ length: MONTHS_OFFERED }, (_, index) => {
    const { from } = monthArcaPeriod(now, index + 1);
    const periodo = `${from.slice(0, 4)}-${from.slice(4, 6)}`;

    return { name: upperFirst(formatVatBookMonth(periodo)), value: periodo };
  });
}

/** El mes y la carpeta; volver desde la carpeta vuelve al mes, y desde el mes, a Consultas. */
async function askMonthAndFolder(
  now: Date,
): Promise<typeof BACK | { readonly folder: string; readonly periodo: string }> {
  const choices = monthChoices(now);
  let periodo = choices[0]?.value;

  for (;;) {
    const month = await chooseStep('¿De qué mes es el libro?', choices, periodo);

    if (month === BACK) {
      return BACK;
    }

    periodo = month;

    const answer = await askTextStep('¿En qué carpeta lo guardamos?', {
      defaultValue: process.cwd(),
      hint: '(podés arrastrar la carpeta)',
    });

    if (answer === BACK) {
      continue;
    }

    return { folder: normalizeDroppedPath(answer, process.platform) || process.cwd(), periodo };
  }
}

/**
 * "Libro IVA", como `arcli libro-iva`: pide el mes (el anterior marcado) y la carpeta (la actual por defecto) y muestra
 * lo mismo que el comando. Si falta algo, el error con lo que falta y sus comandos sale como en el comando y se vuelve a
 * Consultas. Si el libro ya está en la carpeta, pregunta si reemplazarlo en lugar de pedir `--reemplazar`. Con la
 * condición de monotributo (o exento) en la config, se niega antes de preguntar nada.
 */
export async function runVatBookQuery(session: InteractiveSession): Promise<void> {
  const { runtime } = session;
  const notApplicable = notApplicableByCondition(runtime.config.emisor.condicionIva);

  if (notApplicable) {
    throw notApplicable;
  }

  const now = new Date();
  const answers = await askMonthAndFolder(now);

  if (answers === BACK) {
    return;
  }

  const period = parseVatBookPeriod(answers.periodo, now);
  const folder = resolve(answers.folder);
  // Como el comando: sin `--carpeta` si es la actual, así el comando que sugiere un libro incompleto es el más corto.
  const carpeta = folder === process.cwd() ? undefined : folder;
  // Solo lee y arma: Ctrl+C mientras espera a la base vuelve al menú sin que nada se escriba después.
  const prepared = await waitForArca(
    'Armando el libro con lo guardado en esta computadora...',
    (_signal, setText) =>
      prepareVatBook({
        ...(carpeta === undefined ? {} : { carpeta }),
        onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT),
        period,
        reemplazar: false,
        runtime: { ...runtime, outputJson: false },
      }),
    { pending: true },
  );
  let result = writeVatBook(prepared, false);

  if (result.kind === 'exists') {
    // Como las otras confirmaciones que reemplazan: la caja dice qué hay, la pregunta es corta y arranca en "No".
    writeTerminalOutput(
      attentionPanel('Reemplazar libro', `Ya hay un libro de ${formatPeriod(result.periodo)} en ${result.folder}.`),
    );

    const replace = await confirm('¿Lo reemplazamos?', 'Sí, reemplazar', 'No, dejar el que está', undefined, {
      compactTop: true,
      defaultAnswer: false,
    });

    if (!replace) {
      return;
    }

    result = writeVatBook(prepared, true);
  }

  if (result.kind === 'written') {
    writeTerminalOutput(formatVatBookAsText(result.output));
  }
}
