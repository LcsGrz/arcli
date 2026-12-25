import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { ArcaVoucherHistoryGateway } from '../../../services/arca/arca-voucher-history.gateway';
import type { VoucherRequest } from '../../billing/voucher-request';
import type { ExportIssuedVoucher, ExportVoucherPayload } from '../../export/export.types';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { matchVoucher, type VoucherMatch } from '../voucher-match';

/*
 * Lo que ARCA contesta de una solicitud, como sale del XML, y leído por los gateways de verdad: así los tests comparan
 * lo mismo que va a comparar la cola, con sus textos, sus listas ausentes y sus ceros.
 */

export type Row = Record<string, unknown>;
type SdkClient = ConstructorParameters<typeof ArcaVoucherHistoryGateway>[0];

const GOLDEN = join(import.meta.dirname, '../../../cli/__tests__/__golden__/solicitudes');

/** Las solicitudes congeladas de cada familia (`arca-request.characterization.test.ts`), por nombre de caso. */
const goldenRequests: ReadonlyMap<string, Row> = new Map(
  readdirSync(GOLDEN).map((file) => {
    const [, json = ''] = /--- SDK ---\n([\s\S]*?)\n--- SOAP ---/.exec(readFileSync(join(GOLDEN, file), 'utf8')) ?? [];

    return [file.replace('.txt', ''), JSON.parse(json) as Row];
  }),
);

const isExport = (request: Row) => 'Cmp' in request;

export const WSFE_CASES = [...goldenRequests.keys()].filter((name) => !isExport(goldenRequests.get(name) as Row));
export const EXPORT_CASES = [...goldenRequests.keys()].filter((name) => isExport(goldenRequests.get(name) as Row));

function golden(name: string): Row {
  const request = goldenRequests.get(name);

  if (!request) {
    throw new Error(`No hay una solicitud congelada ${name}.`);
  }

  return structuredClone(request);
}

export const wsfeRequest = (name: string) => golden(name) as unknown as VoucherRequest;
export const exportRequest = (name: string) => golden(name).Cmp as ExportVoucherPayload;

/** `ResultGet` de `FECompConsultar` para una solicitud: las listas van envueltas (`Iva.AlicIva`). */
export function wsfeRow(sent: VoucherRequest): Row {
  const { CbtesAsoc, Iva, Opcionales, ...scalars } = sent;

  return {
    ...scalars,
    ...(CbtesAsoc ? { CbtesAsoc: { CbteAsoc: CbtesAsoc } } : {}),
    CodAutorizacion: '75123456789012',
    EmisionTipo: 'CAE',
    FchVto: '20261120',
    ...(Iva ? { Iva: { AlicIva: Iva } } : {}),
    ...(Opcionales ? { Opcionales: { Opcional: Opcionales } } : {}),
    Resultado: 'A',
  };
}

/**
 * `FEXResultGet` de `FEXGetCMP`: `Cbte_tipo` en minúscula, el incoterm vacío con la descripción `0` y, porque el WSDL
 * los hace obligatorios, los números que no se mandaron en 0.
 */
export function exportRow(sent: ExportVoucherPayload): Row {
  const { Cbte_Tipo, ...rest } = sent;

  return {
    Cuit_pais_cliente: 0,
    ...rest,
    Cae: '76453017205088',
    Cbte_tipo: Cbte_Tipo,
    Fch_venc_Cae: '20261120',
    Incoterms_Ds: sent.Incoterms ? sent.Incoterms_Ds : '0',
    Resultado: 'A',
  };
}

/** El comprobante como lo lee el gateway de verdad de esa fila. */
export async function readWsfe(sent: VoucherRequest, row: Row = wsfeRow(sent)): Promise<IssuedVoucher> {
  const arca = {
    genericService: { call: async () => ({ FECompConsultarResult: { ResultGet: row } }) },
  } as unknown as SdkClient;
  const voucher = await new ArcaVoucherHistoryGateway(arca).getVoucher(sent.CbteDesde, sent.PtoVta, sent.CbteTipo);

  if (!voucher) {
    throw new Error('El gateway no leyó el comprobante.');
  }

  return voucher;
}

export async function readExport(sent: ExportVoucherPayload, row: Row = exportRow(sent)): Promise<ExportIssuedVoucher> {
  const arca = {
    wsfexService: { getCmp: async () => ({ FEXGetCMPResult: { FEXErr: { ErrCode: 0 }, FEXResultGet: row } }) },
  } as unknown as SdkClient;
  const voucher = await new ArcaExportGateway(arca).getVoucher({
    arcaType: sent.Cbte_Tipo,
    number: sent.Cbte_nro,
    pointOfSale: sent.Punto_vta,
  });

  if (!voucher) {
    throw new Error('El gateway no leyó el comprobante.');
  }

  return voucher;
}

/** Compara la solicitud con lo que el gateway lee de esa fila. */
export const matchWsfe = async (sent: VoucherRequest, row?: Row): Promise<VoucherMatch> =>
  matchVoucher({ arca: await readWsfe(sent, row), sent, service: 'wsfe' });

export const matchExport = async (sent: ExportVoucherPayload, row?: Row): Promise<VoucherMatch> =>
  matchVoucher({ arca: await readExport(sent, row), sent, service: 'wsfex' });
