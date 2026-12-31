import type { Command } from 'commander';

import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { formatFceObligationAsText, serializeFceObligation } from '../../modules/fce/fce-obligation.presenter';
import { ArcaFceObligationGateway } from '../../services/arca/arca-fce-obligation.gateway';
import { createArcaQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';

import { parseCuitArgument } from './cuit-argument';

export async function queryFceObligation(rawCuit: string, options: { fecha?: string }, self: Command): Promise<void> {
  const cuit = parseCuitArgument(rawCuit);
  const now = new Date();
  const issueDate = options.fecha ? parseDateInputAsArcaDate(options.fecha, 'day', now) : formatDateAsArcaDate(now);
  const { gateway, runtime } = createArcaQuery(self, (arca) => new ArcaFceObligationGateway(arca));
  const obligation = await withQuerySpinner(runtime, () => gateway.getObligation(cuit, issueDate));
  const report = { cuit, environment: runtime.environment, issueDate, obligation };

  writeQueryOutput(runtime, {
    json: () => serializeFceObligation(report),
    text: () => formatFceObligationAsText(report),
  });
}
