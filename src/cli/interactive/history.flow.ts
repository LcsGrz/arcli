import { Separator } from '@inquirer/core';

import { EXPORT_VOUCHER_KINDS, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP, VOUCHER_SHORTCUTS, voucherKindsOf } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherLabel } from '../../modules/catalog/voucher-names';
import type { FacturaA } from '../../modules/catalog/voucher-values';
import { formatExportVoucherDetailAsText } from '../../modules/export/export.history.presenter';
import { voucherKindKeywords } from '../../modules/interactive/choices';
import { BACK } from '../../modules/interactive/wizard';
import { formatVoucherDetailAsText, savedLegend } from '../../modules/vouchers/voucher-history.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { uiSymbol, withIcon, writeTerminalOutput } from '../../ui';
import { type ExportCountryNames, readExportCountryNames } from '../export-country-names';

import { waitForArca } from './arca-wait';
import { runImportVouchersFlow } from './import-vouchers.flow';
import { pickExportVoucher, pickInvoice } from './invoice-picker';
import { offerIssuedExportPdf, offerIssuedPdf, type QueriedFrom } from './issued-pdf.flow';
import { markIfNew } from './new-mark';
import { requirePointOfSale } from './point-of-sale';
import { type Choice, chooseStep } from './prompts';
import type { InteractiveSession } from './session';

const IMPORT = 'importar';

/** Solo en producción: lo de Mis Comprobantes es de ahí. */
function importChoices(): Array<Choice<typeof IMPORT> | Separator> {
  return [
    markIfNew(
      {
        description: 'Sumá lo que emitiste por fuera de ARCLI, desde el CSV de Mis Comprobantes',
        name: withIcon('add', `Importar de ARCA${uiSymbol('ellipsis')}`),
        short: 'Importar de ARCA',
        value: IMPORT,
      },
      'importar-comprobantes',
    ),
    new Separator(),
  ];
}

const COUNTRIES_TEXT = 'Consultando los países de WSFEX...';

/** A, B y C van por wsfe; la E (`fe`, `nde`, `nce`), por wsfex, igual que `arcli ultimos` y `arcli consultar`. */
type HistoryVoucherKind =
  | { readonly kind: VoucherKindDefinition; readonly service: 'wsfe' }
  | { readonly kind: ExportVoucherKind; readonly service: 'wsfex' };

/** Todos los que se consultan: también los ofrece el filtro por tipo de "Comprobantes de un período". */
export const HISTORY_VOUCHER_KINDS: readonly HistoryVoucherKind[] = [
  ...VOUCHER_SHORTCUTS.map((shortcut) => ({ kind: VOUCHER_KIND_MAP[shortcut], service: 'wsfe' as const })),
  ...EXPORT_VOUCHER_KINDS.map((kind) => ({ kind, service: 'wsfex' as const })),
];

/** Con `emisor.facturaA` configurada, al lado de cada A va el sujeto a retención: es otra lista, con su numeración. */
const historyVoucherKinds = (facturaA: FacturaA | undefined): readonly HistoryVoucherKind[] =>
  facturaA === undefined
    ? HISTORY_VOUCHER_KINDS
    : HISTORY_VOUCHER_KINDS.flatMap((option): HistoryVoucherKind[] =>
        option.service === 'wsfe'
          ? voucherKindsOf(option.kind.shortcut).map((kind) => ({ kind, service: 'wsfe' as const }))
          : [option],
      );

/**
 * Lista de comprobantes E: el gateway de WSFEX se crea recien al elegir uno, como en `arcli ultimos fe`. El detalle
 * nombra el pais de destino con la tabla de WSFEX, como `consultar`: se pide al ver el primero y queda en memoria
 * mientras se recorre la lista.
 */
async function browseExportVouchers(
  session: InteractiveSession,
  voucherKind: ExportVoucherKind,
  query: QueriedFrom,
): Promise<boolean> {
  const { pointOfSale } = query;
  const gateway = new ArcaClientFactory().createExportGateway(session.runtime);
  // Si no contestó, al ver el siguiente se vuelve a pedir.
  let names: Promise<ExportCountryNames> | undefined;
  const countryNames = (): Promise<ExportCountryNames> =>
    (names ??= readExportCountryNames(gateway).then((read) => {
      if (read.size === 0) names = undefined;

      return read;
    }));

  const left = await pickExportVoucher(session, gateway, {
    message: `¿Qué ${formatVoucherLabel(voucherKind)} querés ver?`,
    onPick: async (picked) => {
      const countries = await waitForArca(COUNTRIES_TEXT, countryNames);

      const detail = {
        environment: session.runtime.environment,
        pointOfSale: picked.pointOfSale,
        service: 'wsfex' as const,
        voucher: picked.invoice,
        voucherKind,
      };

      writeTerminalOutput(
        formatExportVoucherDetailAsText(detail, {
          countryName: countries.get(picked.invoice.destinationCountry),
          legend: savedLegend(picked.origin),
        }),
      );
      return offerIssuedExportPdf(session, detail, gateway, query);
    },
    pointOfSale,
    showOrigins: true,
    voucherKind,
  });

  return left !== BACK;
}

/**
 * Devuelve `true` si desde un comprobante se terminó una nota o un repetir.
 *
 * Consultar comprobantes de cualquier tipo, tambien la E: la lista de los ultimos, cargar mas o buscar por numero.
 * Al elegir uno muestra el detalle, ofrece su PDF y vuelve a la lista. Como `ultimos` y `consultar`: lo guardado en esta computadora
 * primero, con la leyenda de origenes bajo la lista y el pie "Guardado en esta computadora" en el detalle. Sin punto de
 * venta en la config, despues del tipo se elige de la lista de WSFE o de WSFEX (TUI-38), con todos (tambien los
 * bloqueados y los de baja: sirve para buscar comprobantes viejos); Esc ahi vuelve al tipo.
 */
export async function runHistoryFlow(baseSession: InteractiveSession): Promise<boolean> {
  const { config, environment } = baseSession.runtime;
  const imports = environment === 'produccion' ? importChoices() : [];
  const kinds = historyVoucherKinds(config.emisor.facturaA);
  // Con "Importar de ARCA" arriba, lo marcado al abrir sigue siendo el primer tipo.
  let selected: HistoryVoucherKind | undefined = imports.length > 0 ? kinds[0] : undefined;

  for (;;) {
    const answer = await chooseStep<HistoryVoucherKind | typeof IMPORT>(
      '¿Qué comprobantes querés consultar?',
      [
        ...imports,
        ...kinds.map((option) => ({
          keywords: voucherKindKeywords(option.kind),
          name: option.kind.displayName,
          value: option,
        })),
      ],
      selected,
      undefined,
      { filter: true },
    );

    if (answer === BACK) {
      return false;
    }

    if (answer === IMPORT) {
      await runImportVouchersFlow(baseSession);
      continue;
    }

    selected = answer;

    const ready = await requirePointOfSale(baseSession, selected.service, undefined, 'all');

    if (ready) {
      return browseVouchers(ready.session, selected, { pointOfSale: ready.pointOfSale, session: baseSession });
    }
  }
}

async function browseVouchers(
  session: InteractiveSession,
  selected: HistoryVoucherKind,
  query: QueriedFrom,
): Promise<boolean> {
  const { pointOfSale } = query;

  if (selected.service === 'wsfex') {
    return browseExportVouchers(session, selected.kind, query);
  }

  const voucherKind = selected.kind;

  const left = await pickInvoice(session, {
    message: `¿Qué ${formatVoucherLabel(voucherKind)} querés ver?`,
    onPick: async (picked) => {
      const detail = {
        environment: session.runtime.environment,
        pointOfSale: picked.pointOfSale,
        service: 'wsfe' as const,
        voucher: picked.invoice,
        voucherKind,
      };

      writeTerminalOutput(formatVoucherDetailAsText(detail, { legend: savedLegend(picked.origin) }));
      return offerIssuedPdf(session, detail, query);
    },
    pointOfSale,
    showOrigins: true,
    voucherKind,
  });

  return left !== BACK;
}
