import type { Command } from 'commander';

import { type FceStatusInput, listFceStatus, resolveFceStatusQuery } from '../../modules/fce/fce-status';
import { serializeFceStatus } from '../../modules/fce/fce-status.export';
import { ArcaFceStatusGateway } from '../../services/arca/arca-fce-status.gateway';
import { systemClock } from '../../services/time/system-clock';
import { createArcaQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { formatFceStatusAsText } from '../fce-status-output';

export type FceStatusOptions = FceStatusInput;

export async function queryFceStatus(options: FceStatusOptions, self: Command): Promise<void> {
  const now = systemClock.now();
  const query = resolveFceStatusQuery(options, now);
  const { gateway, runtime } = createArcaQuery(self, (arca) => new ArcaFceStatusGateway(arca));
  const listing = await withQuerySpinner(runtime, () => listFceStatus(gateway, query, now));

  writeQueryOutput(runtime, {
    json: () => serializeFceStatus(listing, runtime),
    text: () => formatFceStatusAsText(listing, runtime),
  });
}
