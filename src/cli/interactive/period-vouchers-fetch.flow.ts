import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import type { PeriodVouchers } from '../../modules/period-vouchers/period-vouchers';
import {
  countNumbers,
  fetchMissingVouchers,
  type FetchReport,
  type NumberRange,
  resolveMissingRanges,
} from '../../modules/period-vouchers/period-vouchers.fetch';
import { voucherShortcut } from '../../modules/vouchers/voucher-fetch-command';
import { isArcaOnly } from '../../modules/vouchers/voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../../modules/vouchers/voucher-query';
import { voucherRangeLabel } from '../../modules/vouchers/voucher-types';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { plural } from '../output-texts';

import { waitForArca } from './arca-wait';
import type { PeriodContext } from './period-vouchers.flow';
import { confirm } from './prompts';

/*
 * "Traer de ARCA los que faltan", de "Comprobantes de un período".
 */

/** Con más, se avisa que puede tardar y se pregunta. */
const ASK_BEFORE_FETCHING = 50;

/** Cuántos se nombran de los que ARCA no dio; el resto se cuenta. */
const MAX_NAMED = 10;

/** El gateway del servicio de ese tipo, como `ultimos`. */
function sourcesOf({ session }: PeriodContext): (tipo: number) => VoucherSource {
  return (tipo) => {
    const voucher = resolveQueryableVoucher(voucherShortcut(tipo));

    return voucher.service === 'wsfex'
      ? { ...voucher, gateway: new ArcaClientFactory().createExportGateway(session.runtime) }
      : { ...voucher, gateway: session.historyGateway };
  };
}

function namedNumbers(ranges: readonly NumberRange[]): string {
  const names = ranges.slice(0, MAX_NAMED).map((range) => voucherRangeLabel(range.tipo, range.puntoVenta, range.desde));
  const more = ranges.length - MAX_NAMED;

  return [...names, ...(more > 0 ? [`${more} más`] : [])].join(', ');
}

/** Lo que pasó con la base al traer, sin repetir el mismo aviso. */
function writeFetchNotices({ owner }: PeriodContext, reports: readonly FetchReport[]): void {
  const notices = reports.flatMap(({ local, puntoVenta, tipo }) =>
    describeLocalLookup(local, {
      environment: owner.environment,
      pointOfSale: puntoVenta,
      shortcut: voucherShortcut(tipo),
    }),
  );

  writeLocalDataNotices([...new Map(notices.map((notice) => [notice.text, notice])).values()]);
}

/** Lo que se avisa debajo del resultado nuevo, para que quede a la vista. */
export type AfterFetch = () => void;

/**
 * Trae de ARCA los que faltan: dice cuántos va a pedir (si no se sabe hasta cuál, primero pregunta el último), con
 * muchos pide confirmación, y muestra cuántos van. Devuelve con qué avisar lo que no salió, o `undefined` si no se
 * quiso traer (el resultado no cambió).
 */
export async function fetchMissing(context: PeriodContext, result: PeriodVouchers): Promise<AfterFetch | undefined> {
  const { owner, runtime } = context;
  const sourceOf = sourcesOf(context);
  const records = openLocalVoucherRecords({ config: runtime.config, cuit: owner.cuit, environment: owner.environment });
  const { ranges, reports } = await waitForArca(
    'Preguntando a ARCA cuál es el último...',
    () =>
      resolveMissingRanges(
        result.faltantes,
        ({ puntoVenta, tipo }) => {
          const source = sourceOf(tipo);

          return source.service === 'wsfex'
            ? source.gateway.getLastVoucherNumber(tipo, puntoVenta)
            : source.gateway.getLastNumber(puntoVenta, tipo);
        },
        records,
      ),
    { pending: true, query: true },
  );
  const total = countNumbers(ranges);

  if (total === 0) {
    return () => {
      writeTerminalOutput(noticePanel('ARCA no tiene más comprobantes para traer.', 'muted'));
      writeFetchNotices(context, reports);
    };
  }

  const many = total > ASK_BEFORE_FETCHING;
  const count = plural(total, 'comprobante', 'comprobantes');

  writeTerminalOutput(
    noticePanel(
      `Vamos a pedirle a ARCA ${count}.${many ? ' Son muchos: puede tardar.' : ''}`,
      many ? 'warning' : 'info',
    ),
  );

  if (many && !(await confirm('¿Los traemos?', 'Sí, traerlos', 'No, volver'))) {
    return undefined;
  }

  const progress = (done: number) => `Trayendo de ARCA: ${done} de ${total}...`;
  const fetched = await waitForArca(
    progress(0),
    (signal, setText) =>
      fetchMissingVouchers({
        environment: owner.environment,
        lookup: { arcaOnly: isArcaOnly({}, runtime), records },
        onProgress: (done) => setText(progress(done)),
        ranges,
        signal,
        sourceOf,
      }),
    { query: true },
  );
  const problems = [
    ...(fetched.notFound.length > 0 ? [`ARCA no tiene: ${namedNumbers(fetched.notFound)}.`] : []),
    ...(fetched.unreadable.length > 0
      ? [`Existen en ARCA y ARCLI no los pudo leer: ${namedNumbers(fetched.unreadable)}.`]
      : []),
  ];

  return () => {
    if (problems.length > 0) {
      writeTerminalOutput(noticePanel(problems.join('\n'), 'warning'));
    }

    writeFetchNotices(context, [...reports, ...fetched.reports]);
  };
}
