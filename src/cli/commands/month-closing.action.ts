import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { resolveVoucherEmail } from '../../modules/email/email-request';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import { closingAttachments } from '../../modules/month-closing/month-closing';
import { closingDraftText, serializeClosing } from '../../modules/month-closing/month-closing.presenter';
import { parseVatBookPeriod } from '../../modules/vat-book/vat-book.period';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { writeQueryOutput } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { writeLocalDataNoticesAfterJson } from '../local-records';
import { formatClosingAsText } from '../month-closing-output';
import { openClosingDraft, runMonthClosing } from '../month-closing-run';
import { askImportConfirmation } from '../summary-run';

export interface MonthClosingOptions {
  readonly carpeta?: string;
  readonly email?: readonly string[];
  readonly periodo?: string;
  readonly reemplazar?: boolean;
  readonly todoImportado?: boolean;
}

export async function closeMonth(options: MonthClosingOptions, self: Command): Promise<void> {
  // Antes de abrir nada: lo mal escrito no toca la base ni ARCA.
  const now = systemClock.now();
  const periodo = parseVatBookPeriod(options.periodo, now);
  const { email: to } = resolveVoucherEmail({ email: options.email });
  const runtime = loadLocalRuntime(getGlobalOptions(self));

  // Como `email enviar --borrador`: lo envía una persona.
  if (to && (runtime.outputJson || !isInteractiveTerminal())) {
    throw new InputValidationError(
      '`--email` abre un borrador para que lo envíes vos: necesita una terminal y no va con `--json`.',
    );
  }

  // En testing no se pregunta: ARCA no informa los puntos de venta y no hay nada presentado.
  const confirmation = options.todoImportado
    ? 'todo-importado'
    : runtime.environment === 'produccion' && !runtime.outputJson && isInteractiveTerminal()
      ? await askImportConfirmation(periodo)
      : 'sin-preguntar';
  const closing = await runMonthClosing(self, runtime, {
    ...(options.carpeta === undefined ? {} : { carpeta: options.carpeta }),
    confirmation,
    now,
    periodo,
    reemplazar: options.reemplazar === true,
  });

  writeQueryOutput(runtime, {
    json: () => serializeClosing(closing, process.platform),
    text: () => formatClosingAsText(closing),
  });
  await writeLocalDataNoticesAfterJson(
    describeLocalLookup(closing.numeracion.local, {
      environment: runtime.environment,
      pointOfSale: runtime.pointOfSale ?? 0,
      shortcut: '',
    }),
  );

  if (!to) {
    return;
  }

  if (closingAttachments(closing).length === 0) {
    writeTerminalOutput(noticePanel('No se abrió el borrador del email: no hay archivos de este mes.', 'muted'));

    return;
  }

  // Se relee: la razón social puede ser de las que se escribieron recién, para los PDF.
  const { emisor } = loadLocalRuntime(getGlobalOptions(self)).config;
  const draft = await openClosingDraft(closing, to, emisor.razonSocial);

  writeTerminalOutput(
    noticePanel(closingDraftText({ ...draft, folder: closing.carpeta, to }), draft.attached ? 'success' : 'warning'),
  );
}
