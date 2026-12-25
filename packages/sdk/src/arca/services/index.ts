// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
/* eslint-disable simple-import-sort/exports, simple-import-sort/imports -- los ordena el generador */
import { veconsumerws } from './veconsumerws/definition.js';
import { ws_sr_constancia_inscripcion } from './ws_sr_constancia_inscripcion/definition.js';
import { ws_sr_padron_a10 } from './ws_sr_padron_a10/definition.js';
import { ws_sr_padron_a100 } from './ws_sr_padron_a100/definition.js';
import { ws_sr_padron_a13 } from './ws_sr_padron_a13/definition.js';
import { ws_sr_padron_a4 } from './ws_sr_padron_a4/definition.js';
import { wsaa } from './wsaa/definition.js';
import { wsapoc } from './wsapoc/definition.js';
import { wsbfe } from './wsbfe/definition.js';
import { wscdc } from './wscdc/definition.js';
import { wsct } from './wsct/definition.js';
import { wsfe } from './wsfe/definition.js';
import { wsfecred } from './wsfecred/definition.js';
import { wsfex } from './wsfex/definition.js';
import { wslpg } from './wslpg/definition.js';
import { wsmtxca } from './wsmtxca/definition.js';
import type { Service_veconsumerws } from './veconsumerws/types.js';
import type { Service_ws_sr_constancia_inscripcion } from './ws_sr_constancia_inscripcion/types.js';
import type { Service_ws_sr_padron_a10 } from './ws_sr_padron_a10/types.js';
import type { Service_ws_sr_padron_a100 } from './ws_sr_padron_a100/types.js';
import type { Service_ws_sr_padron_a13 } from './ws_sr_padron_a13/types.js';
import type { Service_ws_sr_padron_a4 } from './ws_sr_padron_a4/types.js';
import type { Service_wsaa } from './wsaa/types.js';
import type { Service_wsapoc } from './wsapoc/types.js';
import type { Service_wsbfe } from './wsbfe/types.js';
import type { Service_wscdc } from './wscdc/types.js';
import type { Service_wsct } from './wsct/types.js';
import type { Service_wsfe } from './wsfe/types.js';
import type { Service_wsfecred } from './wsfecred/types.js';
import type { Service_wsfex } from './wsfex/types.js';
import type { Service_wslpg } from './wslpg/types.js';
import type { Service_wsmtxca } from './wsmtxca/types.js';

export type * as veconsumerws from './veconsumerws/types.js';
export type * as ws_sr_constancia_inscripcion from './ws_sr_constancia_inscripcion/types.js';
export type * as ws_sr_padron_a10 from './ws_sr_padron_a10/types.js';
export type * as ws_sr_padron_a100 from './ws_sr_padron_a100/types.js';
export type * as ws_sr_padron_a13 from './ws_sr_padron_a13/types.js';
export type * as ws_sr_padron_a4 from './ws_sr_padron_a4/types.js';
export type * as wsaa from './wsaa/types.js';
export type * as wsapoc from './wsapoc/types.js';
export type * as wsbfe from './wsbfe/types.js';
export type * as wscdc from './wscdc/types.js';
export type * as wsct from './wsct/types.js';
export type * as wsfe from './wsfe/types.js';
export type * as wsfecred from './wsfecred/types.js';
export type * as wsfex from './wsfex/types.js';
export type * as wslpg from './wslpg/types.js';
export type * as wsmtxca from './wsmtxca/types.js';

/** Los servicios de ARCA, con sus nombres. */
export interface ArcaServices {
  /** Comunicaciones del Domicilio Fiscal Electrónico. */
  readonly veconsumerws: Service_veconsumerws;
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
  /** Contribuyentes apócrifos. */
  readonly wsapoc: Service_wsapoc;
  /** Bonos fiscales electrónicos. */
  readonly wsbfe: Service_wsbfe;
  /** Constatación de comprobantes. */
  readonly wscdc: Service_wscdc;
  /** Comprobantes de turismo. */
  readonly wsct: Service_wsct;
  /** Factura electrónica A, B, C, M y FCE. */
  readonly wsfe: Service_wsfe;
  /** Registro de Facturas de Crédito Electrónicas. */
  readonly wsfecred: Service_wsfecred;
  /** Factura electrónica de exportación. */
  readonly wsfex: Service_wsfex;
  /** Liquidación primaria y secundaria de granos, y certificados de depósito. */
  readonly wslpg: Service_wslpg;
  /** Factura electrónica con detalle de ítems. */
  readonly wsmtxca: Service_wsmtxca;
}

export const DEFINITIONS = {
  veconsumerws,
  ws_sr_constancia_inscripcion,
  ws_sr_padron_a10,
  ws_sr_padron_a100,
  ws_sr_padron_a13,
  ws_sr_padron_a4,
  wsaa,
  wsapoc,
  wsbfe,
  wscdc,
  wsct,
  wsfe,
  wsfecred,
  wsfex,
  wslpg,
  wsmtxca,
} as const;
