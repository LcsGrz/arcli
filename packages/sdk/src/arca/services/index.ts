// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
/* eslint-disable simple-import-sort/exports, simple-import-sort/imports -- los ordena el generador */
import { djprocessorcontribuyente } from './djprocessorcontribuyente/definition.js';
import { miargentina_ws } from './miargentina-ws/definition.js';
import { sire_ws } from './sire-ws/definition.js';
import { veconsumerws } from './veconsumerws/definition.js';
import { wDigDepFiel } from './wDigDepFiel/definition.js';
import { wEnysa } from './wEnysa/definition.js';
import { wGesTabRef } from './wGesTabRef/definition.js';
import { wconsdepfiel } from './wconsdepfiel/definition.js';
import { wdepMovimientos } from './wdepMovimientos/definition.js';
import { wdiautides } from './wdiautides/definition.js';
import { wgesinv } from './wgesinv/definition.js';
import { wgesprecintosdepfis } from './wgesprecintosdepfis/definition.js';
import { wgestiendaslibres } from './wgestiendaslibres/definition.js';
import { ws_sr_constancia_inscripcion } from './ws_sr_constancia_inscripcion/definition.js';
import { ws_sr_padron_a10 } from './ws_sr_padron_a10/definition.js';
import { ws_sr_padron_a100 } from './ws_sr_padron_a100/definition.js';
import { ws_sr_padron_a13 } from './ws_sr_padron_a13/definition.js';
import { ws_sr_padron_a4 } from './ws_sr_padron_a4/definition.js';
import { wsaa } from './wsaa/definition.js';
import { wsagr } from './wsagr/definition.js';
import { wsapoc } from './wsapoc/definition.js';
import { wsbfe } from './wsbfe/definition.js';
import { wscdc } from './wscdc/definition.js';
import { wscec } from './wscec/definition.js';
import { wscpe } from './wscpe/definition.js';
import { wsct } from './wsct/definition.js';
import { wscta } from './wscta/definition.js';
import { wsfe } from './wsfe/definition.js';
import { wsfecred } from './wsfecred/definition.js';
import { wsfex } from './wsfex/definition.js';
import { wsicdb } from './wsicdb/definition.js';
import { wsjaza } from './wsjaza/definition.js';
import { wslca } from './wslca/definition.js';
import { wslpg } from './wslpg/definition.js';
import { wslsp } from './wslsp/definition.js';
import { wsltv } from './wsltv/definition.js';
import { wslum } from './wslum/definition.js';
import { wsmtxca } from './wsmtxca/definition.js';
import { wsremazucar } from './wsremazucar/definition.js';
import { wsremcarne } from './wsremcarne/definition.js';
import { wsremharina } from './wsremharina/definition.js';
import { wsrgiva } from './wsrgiva/definition.js';
import { wsseg } from './wsseg/definition.js';
import { wssv } from './wssv/definition.js';
import { wstabaco } from './wstabaco/definition.js';
import type { Service_djprocessorcontribuyente } from './djprocessorcontribuyente/types.js';
import type { Service_miargentina_ws } from './miargentina-ws/types.js';
import type { Service_sire_ws } from './sire-ws/types.js';
import type { Service_veconsumerws } from './veconsumerws/types.js';
import type { Service_wDigDepFiel } from './wDigDepFiel/types.js';
import type { Service_wEnysa } from './wEnysa/types.js';
import type { Service_wGesTabRef } from './wGesTabRef/types.js';
import type { Service_wconsdepfiel } from './wconsdepfiel/types.js';
import type { Service_wdepMovimientos } from './wdepMovimientos/types.js';
import type { Service_wdiautides } from './wdiautides/types.js';
import type { Service_wgesinv } from './wgesinv/types.js';
import type { Service_wgesprecintosdepfis } from './wgesprecintosdepfis/types.js';
import type { Service_wgestiendaslibres } from './wgestiendaslibres/types.js';
import type { Service_ws_sr_constancia_inscripcion } from './ws_sr_constancia_inscripcion/types.js';
import type { Service_ws_sr_padron_a10 } from './ws_sr_padron_a10/types.js';
import type { Service_ws_sr_padron_a100 } from './ws_sr_padron_a100/types.js';
import type { Service_ws_sr_padron_a13 } from './ws_sr_padron_a13/types.js';
import type { Service_ws_sr_padron_a4 } from './ws_sr_padron_a4/types.js';
import type { Service_wsaa } from './wsaa/types.js';
import type { Service_wsagr } from './wsagr/types.js';
import type { Service_wsapoc } from './wsapoc/types.js';
import type { Service_wsbfe } from './wsbfe/types.js';
import type { Service_wscdc } from './wscdc/types.js';
import type { Service_wscec } from './wscec/types.js';
import type { Service_wscpe } from './wscpe/types.js';
import type { Service_wsct } from './wsct/types.js';
import type { Service_wscta } from './wscta/types.js';
import type { Service_wsfe } from './wsfe/types.js';
import type { Service_wsfecred } from './wsfecred/types.js';
import type { Service_wsfex } from './wsfex/types.js';
import type { Service_wsicdb } from './wsicdb/types.js';
import type { Service_wsjaza } from './wsjaza/types.js';
import type { Service_wslca } from './wslca/types.js';
import type { Service_wslpg } from './wslpg/types.js';
import type { Service_wslsp } from './wslsp/types.js';
import type { Service_wsltv } from './wsltv/types.js';
import type { Service_wslum } from './wslum/types.js';
import type { Service_wsmtxca } from './wsmtxca/types.js';
import type { Service_wsremazucar } from './wsremazucar/types.js';
import type { Service_wsremcarne } from './wsremcarne/types.js';
import type { Service_wsremharina } from './wsremharina/types.js';
import type { Service_wsrgiva } from './wsrgiva/types.js';
import type { Service_wsseg } from './wsseg/types.js';
import type { Service_wssv } from './wssv/types.js';
import type { Service_wstabaco } from './wstabaco/types.js';

export type * as djprocessorcontribuyente from './djprocessorcontribuyente/types.js';
export type * as miargentina_ws from './miargentina-ws/types.js';
export type * as sire_ws from './sire-ws/types.js';
export type * as veconsumerws from './veconsumerws/types.js';
export type * as wDigDepFiel from './wDigDepFiel/types.js';
export type * as wEnysa from './wEnysa/types.js';
export type * as wGesTabRef from './wGesTabRef/types.js';
export type * as wconsdepfiel from './wconsdepfiel/types.js';
export type * as wdepMovimientos from './wdepMovimientos/types.js';
export type * as wdiautides from './wdiautides/types.js';
export type * as wgesinv from './wgesinv/types.js';
export type * as wgesprecintosdepfis from './wgesprecintosdepfis/types.js';
export type * as wgestiendaslibres from './wgestiendaslibres/types.js';
export type * as ws_sr_constancia_inscripcion from './ws_sr_constancia_inscripcion/types.js';
export type * as ws_sr_padron_a10 from './ws_sr_padron_a10/types.js';
export type * as ws_sr_padron_a100 from './ws_sr_padron_a100/types.js';
export type * as ws_sr_padron_a13 from './ws_sr_padron_a13/types.js';
export type * as ws_sr_padron_a4 from './ws_sr_padron_a4/types.js';
export type * as wsaa from './wsaa/types.js';
export type * as wsagr from './wsagr/types.js';
export type * as wsapoc from './wsapoc/types.js';
export type * as wsbfe from './wsbfe/types.js';
export type * as wscdc from './wscdc/types.js';
export type * as wscec from './wscec/types.js';
export type * as wscpe from './wscpe/types.js';
export type * as wsct from './wsct/types.js';
export type * as wscta from './wscta/types.js';
export type * as wsfe from './wsfe/types.js';
export type * as wsfecred from './wsfecred/types.js';
export type * as wsfex from './wsfex/types.js';
export type * as wsicdb from './wsicdb/types.js';
export type * as wsjaza from './wsjaza/types.js';
export type * as wslca from './wslca/types.js';
export type * as wslpg from './wslpg/types.js';
export type * as wslsp from './wslsp/types.js';
export type * as wsltv from './wsltv/types.js';
export type * as wslum from './wslum/types.js';
export type * as wsmtxca from './wsmtxca/types.js';
export type * as wsremazucar from './wsremazucar/types.js';
export type * as wsremcarne from './wsremcarne/types.js';
export type * as wsremharina from './wsremharina/types.js';
export type * as wsrgiva from './wsrgiva/types.js';
export type * as wsseg from './wsseg/types.js';
export type * as wssv from './wssv/types.js';
export type * as wstabaco from './wstabaco/types.js';

/** Los servicios de ARCA, con sus nombres. */
export interface ArcaServices {
  /** Presentar declaraciones juradas. */
  readonly djprocessorcontribuyente: Service_djprocessorcontribuyente;
  /** Información laboral de un trabajador. */
  readonly 'miargentina-ws': Service_miargentina_ws;
  /** Certificados de retención de IVA (SIRE). */
  readonly 'sire-ws': Service_sire_ws;
  /** Comunicaciones del Domicilio Fiscal Electrónico. */
  readonly veconsumerws: Service_veconsumerws;
  /** Aduana: avisos de digitalización del depositario fiel. */
  readonly wDigDepFiel: Service_wDigDepFiel;
  /** Aduana: vehículos que entran y salen del país. */
  readonly wEnysa: Service_wEnysa;
  /** Aduana: tablas de referencia. */
  readonly wGesTabRef: Service_wGesTabRef;
  /** Aduana: legajos del depositario fiel. */
  readonly wconsdepfiel: Service_wconsdepfiel;
  /** Aduana: movimientos de depósitos. */
  readonly wdepMovimientos: Service_wdepMovimientos;
  /** Aduana: precintos electrónicos de tránsito (PEMA). */
  readonly wdiautides: Service_wdiautides;
  /** Aduana: despachos que aprueba el INV. */
  readonly wgesinv: Service_wgesinv;
  /** Aduana: precintos electrónicos de depósitos. */
  readonly wgesprecintosdepfis: Service_wgesprecintosdepfis;
  /** Aduana: tiendas libres. */
  readonly wgestiendaslibres: Service_wgestiendaslibres;
  /** Constancia de inscripción. */
  readonly ws_sr_constancia_inscripcion: Service_ws_sr_constancia_inscripcion;
  /** Padrón, alcance 10. */
  readonly ws_sr_padron_a10: Service_ws_sr_padron_a10;
  /** Tablas del padrón. */
  readonly ws_sr_padron_a100: Service_ws_sr_padron_a100;
  /** Padrón, alcance 13. */
  readonly ws_sr_padron_a13: Service_ws_sr_padron_a13;
  /** Padrón, alcance 4. */
  readonly ws_sr_padron_a4: Service_ws_sr_padron_a4;
  /** Login. Para entrar, `ArcaAccess`. */
  readonly wsaa: Service_wsaa;
  /** Situación de un proveedor para retenerle (Reproweb). */
  readonly wsagr: Service_wsagr;
  /** Contribuyentes apócrifos. */
  readonly wsapoc: Service_wsapoc;
  /** Bonos fiscales electrónicos. */
  readonly wsbfe: Service_wsbfe;
  /** Constatación de comprobantes. */
  readonly wscdc: Service_wscdc;
  /** Exportaciones de economía del conocimiento. */
  readonly wscec: Service_wscec;
  /** Carta de porte electrónica. */
  readonly wscpe: Service_wscpe;
  /** Comprobantes de turismo. */
  readonly wsct: Service_wsct;
  /** Certificados de transferencia de automotores. */
  readonly wscta: Service_wscta;
  /** Factura electrónica A, B, C, M y FCE. */
  readonly wsfe: Service_wsfe;
  /** Registro de Facturas de Crédito Electrónicas. */
  readonly wsfecred: Service_wsfecred;
  /** Factura electrónica de exportación. */
  readonly wsfex: Service_wsfex;
  /** Beneficios del impuesto a los débitos y créditos. */
  readonly wsicdb: Service_wsicdb;
  /** Juegos de azar. */
  readonly wsjaza: Service_wsjaza;
  /** Liquidación de caña de azúcar. */
  readonly wslca: Service_wslca;
  /** Liquidación primaria y secundaria de granos, y certificados de depósito. */
  readonly wslpg: Service_wslpg;
  /** Liquidaciones del sector pecuario y avícola. */
  readonly wslsp: Service_wslsp;
  /** Liquidación de tabaco verde. */
  readonly wsltv: Service_wsltv;
  /** Liquidación mensual única de leche. */
  readonly wslum: Service_wslum;
  /** Factura electrónica con detalle de ítems. */
  readonly wsmtxca: Service_wsmtxca;
  /** Remito electrónico de azúcar. */
  readonly wsremazucar: Service_wsremazucar;
  /** Remito electrónico cárnico. */
  readonly wsremcarne: Service_wsremcarne;
  /** Remito electrónico de harinas de trigo. */
  readonly wsremharina: Service_wsremharina;
  /** Percepción de IVA en plataformas digitales. */
  readonly wsrgiva: Service_wsrgiva;
  /** Seguros de caución. */
  readonly wsseg: Service_wsseg;
  /** Aduana: seguimiento de vehículos. */
  readonly wssv: Service_wssv;
  /** Régimen tabacalero. */
  readonly wstabaco: Service_wstabaco;
}

export const DEFINITIONS = {
  djprocessorcontribuyente,
  'miargentina-ws': miargentina_ws,
  'sire-ws': sire_ws,
  veconsumerws,
  wDigDepFiel,
  wEnysa,
  wGesTabRef,
  wconsdepfiel,
  wdepMovimientos,
  wdiautides,
  wgesinv,
  wgesprecintosdepfis,
  wgestiendaslibres,
  ws_sr_constancia_inscripcion,
  ws_sr_padron_a10,
  ws_sr_padron_a100,
  ws_sr_padron_a13,
  ws_sr_padron_a4,
  wsaa,
  wsagr,
  wsapoc,
  wsbfe,
  wscdc,
  wscec,
  wscpe,
  wsct,
  wscta,
  wsfe,
  wsfecred,
  wsfex,
  wsicdb,
  wsjaza,
  wslca,
  wslpg,
  wslsp,
  wsltv,
  wslum,
  wsmtxca,
  wsremazucar,
  wsremcarne,
  wsremharina,
  wsrgiva,
  wsseg,
  wssv,
  wstabaco,
} as const;
