import type { Command } from 'commander';

import {
  checkVoucher,
  isChecked,
  resolveVoucherCheckRequest,
  type VoucherCheckInput,
} from '../../modules/voucher-check/voucher-check';
import { formatVoucherCheckAsText, serializeVoucherCheck } from '../../modules/voucher-check/voucher-check.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { withQuerySpinner, writeQueryOutput } from '../arca-query';
import { resolveArcaRuntime } from '../arca-runtime';
import { getGlobalOptions } from '../global-options';

import { REJECTED_EXIT_CODE } from './billing.command.shared';

export interface VoucherCheckOptions {
  readonly cae?: string;
  readonly caea?: string;
  readonly cuil?: string;
  readonly cuit?: string;
  readonly dni?: string;
  readonly emisor?: string;
  readonly fecha?: string;
  readonly monto?: number;
  readonly qr?: string;
}

export async function checkReceivedVoucher(
  kind: string | undefined,
  voucher: string | undefined,
  options: VoucherCheckOptions,
  self: Command,
): Promise<void> {
  const input: VoucherCheckInput = {
    amount: options.monto,
    cae: options.cae,
    caea: options.caea,
    cuil: options.cuil,
    cuit: options.cuit,
    date: options.fecha,
    dni: options.dni,
    issuer: options.emisor,
    kind,
    qr: options.qr,
    voucher,
  };
  // Antes del runtime: un error de entrada no pide el ticket ni avisa del certificado.
  const request = resolveVoucherCheckRequest(input, systemClock.now());
  const runtime = resolveArcaRuntime(getGlobalOptions(self));
  const gateway = new ArcaClientFactory().createVoucherCheckGateway(runtime);
  const report = await withQuerySpinner(
    runtime,
    () => checkVoucher(gateway, request, runtime.environment),
    'Constatando en ARCA...',
  );

  writeQueryOutput(runtime, {
    json: () => serializeVoucherCheck(report),
    text: () => formatVoucherCheckAsText(report),
  });

  // No constatado: la consulta salió bien, pero ARCA no lo reconoce. Como un rechazo al emitir.
  if (!isChecked(report)) {
    process.exitCode = REJECTED_EXIT_CODE;
  }
}
