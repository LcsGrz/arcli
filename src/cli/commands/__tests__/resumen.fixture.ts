import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { soapAnswer, soapFault } from '../../../testing/arca-server';
import { FEX_OK, readTag } from '../../../testing/arca-soap';

import { emitted, invoiceC, store } from './comprobantes.importar.fixture';
import { arca, location } from './pendientes.fixture';

/** Lo que comparten los tests de `arcli resumen` y los de "Cuánto te queda del tope" del asistente. */

export const ESC = '\u001B';
export const ENTER = '\r';
export const UP = '\u001B[A';
export const DOWN = '\u001B[B';

export const D =
  '<datosMonotributo><categoriaMonotributo><descripcionCategoria>D LOCACIONES DE SERVICIOS</descripcionCategoria><idCategoria>1</idCategoria><periodo>202508</periodo></categoriaMonotributo><impuesto><idImpuesto>20</idImpuesto><descripcionImpuesto>MONOTRIBUTO</descripcionImpuesto></impuesto></datosMonotributo>';
export const INSCRIPTO =
  '<datosRegimenGeneral><impuesto><idImpuesto>30</idImpuesto><descripcionImpuesto>IVA</descripcionImpuesto></impuesto></datosRegimenGeneral>';

const isLoginFor = (service: string, body: string) =>
  Buffer.from(readTag(body, 'in0'), 'base64').toString('latin1').includes(`<service>${service}</service>`);

/**
 * ARCA: el punto de venta 3, con esos últimos números por tipo, lo que dice el
 * padrón (`null`, falla), los puntos de venta que rechaza con ese código y los últimos de la E (`null`, sin autorizar).
 */
export function arcaSays(
  lastNumbers: Readonly<Record<number, number>>,
  padron: string | null = D,
  errorsByPoint: Readonly<Record<number, number>> = {},
  exported: Readonly<Record<number, number>> | null = {},
): void {
  const answers: Readonly<Record<string, (body: string) => string>> = {
    FECompUltimoAutorizado: (body) => {
      const error = errorsByPoint[Number(readTag(body, 'PtoVta'))];

      return error
        ? `<FECompUltimoAutorizadoResult><Errors><Err><Code>${error}</Code><Msg>No habilitado</Msg></Err></Errors></FECompUltimoAutorizadoResult>`
        : `<FECompUltimoAutorizadoResult><CbteNro>${lastNumbers[Number(readTag(body, 'CbteTipo'))] ?? 0}</CbteNro></FECompUltimoAutorizadoResult>`;
    },
    FEParamGetPtosVenta: () =>
      '<FEParamGetPtosVentaResult><ResultGet><PtoVenta><Nro>3</Nro><EmisionTipo>CAE</EmisionTipo><Bloqueado>N</Bloqueado><FchBaja>NULL</FchBaja></PtoVenta></ResultGet></FEParamGetPtosVentaResult>',
    // El punto de venta de exportación, el 6; sin `exported`, ninguno.
    FEXGetLast_CMP: (body) =>
      `<FEXGetLast_CMPResult><FEXResult_LastCMP><Cbte_nro>${exported?.[Number(readTag(body, 'Cbte_Tipo'))] ?? 0}</Cbte_nro></FEXResult_LastCMP>${FEX_OK}</FEXGetLast_CMPResult>`,
    FEXGetPARAM_PtoVenta: () =>
      `<FEXGetPARAM_PtoVentaResult>${Object.keys(exported ?? {}).length > 0 ? '<FEXResultGet><ClsFEXResponse_PtoVenta><Pve_Nro>6</Pve_Nro><Pve_Bloqueado>N</Pve_Bloqueado><Pve_FchBaja>NULL</Pve_FchBaja></ClsFEXResponse_PtoVenta></FEXResultGet>' : ''}${FEX_OK}</FEXGetPARAM_PtoVentaResult>`,
    getPersona_v2: () =>
      `<personaReturn><datosGenerales><estadoClave>ACTIVO</estadoClave></datosGenerales>${padron ?? ''}</personaReturn>`,
  };

  arca().respond((operation, _call, body) => {
    if (operation === 'getPersona_v2' && padron === null) {
      return { cuerpo: soapFault('Server', 'Servicio no disponible'), estado: 500 };
    }

    // El pedido del ticket va firmado (CMS), con el nombre del servicio adentro.
    if (exported === null && operation === 'loginCms' && isLoginFor('wsfex', body)) {
      return { cuerpo: soapFault('coe.notAuthorized', 'Computador no autorizado a acceder al servicio'), estado: 500 };
    }

    const answer = answers[operation];

    return answer && { cuerpo: soapAnswer(operation, answer(body)), estado: 200 };
  });
}

export const save = (...records: readonly VoucherRecord[]) => store().saveAll(records);

/** La 1 y la 2, de $ 1.000.000 cada una, y una nota de crédito de $ 250.000,50. */
export const saveAll = () =>
  save(
    emitted(invoiceC(1, { fecha: '2026-03-10', total: 100_000_000 })),
    emitted(invoiceC(2, { fecha: '2026-10-05', total: 100_000_000 })),
    emitted(invoiceC(1, { fecha: '2026-10-06', tipo: 13, total: 25_000_050 })),
  );

/** Ya se consultó una vez la página de categorías: vale la tabla incluida, sin salir a la red. */
export function seedCategoriesTable(): void {
  writeFileSync(join(location().dataDirectory, 'monotributo.json'), JSON.stringify({ primeraConsulta: '20261101' }));
}
