import type { Command } from 'commander';

import { taxpayerNotFoundError } from '../../modules/padron/padron';
import { formatPadronAsText, serializePadron } from '../../modules/padron/padron.presenter';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { createArcaQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';

import { parseCuitArgument } from './cuit-argument';

export async function queryPadron(rawCuit: string, self: Command): Promise<void> {
  const cuit = parseCuitArgument(rawCuit);
  const { gateway, runtime } = createArcaQuery(self, (arca) => new ArcaPadronGateway(arca));
  const taxpayer = await withQuerySpinner(runtime, () => gateway.getTaxpayer(cuit), 'Consultando el padrón...');

  if (!taxpayer) {
    throw taxpayerNotFoundError(cuit, runtime.environment);
  }

  const report = { environment: runtime.environment, taxpayer };

  writeQueryOutput(runtime, { json: () => serializePadron(report), text: () => formatPadronAsText(report) });
}
