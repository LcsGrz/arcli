import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { formatCuit } from '../lib/identity/format-cuit';
import { upperFirst } from '../lib/text/title-case';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../modules/config/config.schemas';
import { FCE_REGISTRY_STATE_LABELS } from '../modules/fce/fce-registry';
import type { FceStatusListing } from '../modules/fce/fce-status';
import { formatVoucherTableLines } from '../modules/vouchers/voucher-list.presenter';
import { listingPanel, noticePanel, uiSymbol } from '../ui';

import { plural } from './output-texts';
import { formatRange, tableRows } from './period-vouchers-output';

/* Lo que ve quien corre `arcli fce-estado`: la tabla de `comprobantes`, con el estado debajo de cada uno. */

type Voucher = FceStatusListing['vouchers'][number];

/** `Recibido (25/12/2026) · se puede contestar hasta el 17/01/2027`. */
function stateLine({ aceptacion, contestarHasta, estado, estadoDesde }: Voucher): string {
  // Una informada conserva cómo se aceptó, pero no se informó por el plazo.
  const expired = estado === 'Aceptado' && aceptacion === 'tacita' ? ' por vencerse el plazo' : '';
  const state = `${upperFirst(FCE_REGISTRY_STATE_LABELS[estado])}${expired}`;
  const deadline =
    contestarHasta === undefined
      ? ''
      : ` ${uiSymbol('separator')} se puede contestar hasta el ${formatArgentineDate(contestarHasta)}`;

  return `${state} (${formatArgentineDate(estadoDesde)})${deadline}`;
}

export function formatFceStatusAsText(
  { query, vouchers }: FceStatusListing,
  { environment }: { readonly environment: ArcliEnvironment },
): string {
  const { cuit, estado, periodo, rol } = query;
  const kind = rol === 'emisor' ? 'emitidas' : 'recibidas';
  const filtered = cuit !== undefined || estado !== undefined ? ' con esos filtros' : '';
  const range = formatRange(periodo);

  if (vouchers.length === 0) {
    return noticePanel(`No hay FCE ${kind}${filtered}: ${range}, ${formatEnvironmentLabel(environment)}.`, 'muted');
  }

  const rows = tableRows(vouchers, ({ contraparte }) => contraparte.nombre ?? formatCuit(contraparte.cuit));

  return listingPanel(
    [`FCE ${kind}`, range, formatEnvironmentLabel(environment)].join(` ${uiSymbol('separator')} `),
    formatVoucherTableLines(
      rows.map((row, index) => ({ ...row, below: vouchers[index] && stateLine(vouchers[index]) })),
      rol === 'emisor' ? 'Receptor' : 'Emisor',
    ),
    {
      legend: [
        `${plural(vouchers.length, 'comprobante', 'comprobantes')}${filtered}.`,
        // `tipoAcep: Tacita` del WSDL de wsfecred; en testing (26/12/2026), ARCA las pasa a aceptadas al otro día del vencimiento.
        ...(vouchers.some(({ contestarHasta }) => contestarHasta !== undefined)
          ? ['Si el plazo vence sin respuesta, ARCA la da por aceptada.']
          : []),
      ],
    },
  );
}
