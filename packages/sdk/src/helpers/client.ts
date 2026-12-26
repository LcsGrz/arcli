import { type AccessOptions, ArcaAccess, type ArcaEnvironment } from '../arca/access/access.js';
import {
  createServices,
  readCuit,
  type ReadOnlyArcaServices,
  type ServicesOptions,
} from '../arca/services/create-services.js';
import type { ArcaServices } from '../arca/services/index.js';

import { type CodigosCaea, type ConsultasCaea, createCaea } from './caea/caea.js';
import { type ConsultasExportacion, createExports, type Exportacion } from './exports/exports.js';
import { type ConsultasFce, createFce, type Fce } from './fce/fce.js';
import { type ConsultasFacturas, createInvoices, type Facturas } from './invoices/invoices.js';
import { type Cola, createQueue } from './queue/queue.js';
import type { GuardadoVentas } from './queue/store.js';
import { createRegistry, type Padron } from './registry/registry.js';
import { createTables, type Tablas } from './tables/tables.js';

export interface OpcionesArca extends AccessOptions, Pick<ServicesOptions, 'direcciones'> {
  /** El CUIT que factura: el del certificado, u otro que lo haya autorizado. */
  readonly cuit: number | string;
  /** Con `true` no se puede emitir ni cambiar nada en ARCA. */
  readonly soloLectura?: boolean;
}

export interface Arca {
  /** Pedir el CAEA de cada quincena, para facturar cuando ARCA no anda. */
  readonly caea: CodigosCaea;
  /** Emite con una clave por venta, guarda cada una y reintenta sin emitir dos veces. */
  readonly cola: (guardado: GuardadoVentas) => Cola;
  /** Facturas y notas E. */
  readonly exportacion: Exportacion;
  /** Emitir y consultar facturas, recibos y notas A, B, C, M y FCE. */
  readonly facturas: Facturas;
  /** Seguir las Facturas de Crédito Electrónicas, y contestar las recibidas. */
  readonly fce: Fce;
  /** Lo mismo por otro CUIT que haya autorizado a este certificado. Comparte los tickets. */
  readonly paraCuit: (cuit: number | string) => Arca;
  /** Los datos de un contribuyente, según ARCA. */
  readonly padron: Padron;
  /** Los servicios de ARCA tal como son, con el mismo acceso. */
  readonly servicios: ArcaServices;
  /** Los códigos que usa ARCA, con su descripción, y la cotización. */
  readonly tablas: Tablas;
}

export interface ArcaSoloLectura {
  readonly caea: ConsultasCaea;
  readonly exportacion: ConsultasExportacion;
  readonly facturas: ConsultasFacturas;
  readonly fce: ConsultasFce;
  readonly paraCuit: (cuit: number | string) => ArcaSoloLectura;
  readonly padron: Padron;
  readonly servicios: ReadOnlyArcaServices;
  readonly tablas: Tablas;
}

/** Las ayudas sobre unos servicios ya armados. */
export function assembleArca(
  servicios: ArcaServices,
  identity: { readonly cuit: string; readonly entorno: ArcaEnvironment },
  paraCuit: Arca['paraCuit'],
): Arca {
  const key = `${identity.entorno}|${identity.cuit}`;
  const tablas = createTables(servicios);

  return {
    caea: createCaea(servicios.wsfe),
    cola: (guardado) => createQueue(servicios, { cuit: identity.cuit, key }, guardado),
    exportacion: createExports(servicios, key, identity.cuit, tablas.exportacion),
    facturas: createInvoices(servicios, identity),
    fce: createFce(servicios),
    paraCuit,
    padron: createRegistry(servicios),
    servicios,
    tablas,
  };
}

/** El ticket de ARCA es del certificado y no del CUIT: el mismo acceso sirve para todos los que lo autorizaron. */
function open(opciones: OpcionesArca, acceso: ArcaAccess): Arca {
  const { agente, alPedir, direcciones, entorno, soloLectura } = opciones;
  const cuit = readCuit(opciones.cuit);
  const servicios = createServices({
    acceso,
    ...(agente ? { agente } : {}),
    ...(alPedir ? { alPedir } : {}),
    cuit,
    ...(direcciones ? { direcciones } : {}),
    entorno,
    ...(soloLectura === undefined ? {} : { soloLectura }),
  });

  return assembleArca(servicios, { cuit, entorno }, (other) => open({ ...opciones, cuit: other }, acceso));
}

/** Sin lo que emite, que antes de fallar pediría el número. */
function openReadOnly(opciones: OpcionesArca, acceso: ArcaAccess): ArcaSoloLectura {
  const { caea, exportacion, facturas, fce, padron, servicios, tablas } = open(opciones, acceso);
  const { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero } = facturas;
  const { corresponde, cuenta, emitidas, recibidas } = fce;

  return {
    caea: { consultar: caea.consultar },
    exportacion: {
      consultar: exportacion.consultar,
      existePermiso: exportacion.existePermiso,
      prepararAnulacion: exportacion.prepararAnulacion,
      prepararPdf: exportacion.prepararPdf,
      recorrer: exportacion.recorrer,
      ultimoNumero: exportacion.ultimoNumero,
    },
    facturas: { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero },
    fce: { corresponde, cuenta, emitidas, recibidas },
    padron,
    paraCuit: (cuit) => openReadOnly({ ...opciones, cuit }, acceso),
    servicios,
    tablas,
  };
}

/** Todo lo que hace falta para facturar con un certificado y un CUIT. No se conecta hasta el primer pedido. */
export function crearArca(opciones: OpcionesArca & { readonly soloLectura: true }): ArcaSoloLectura;
export function crearArca(opciones: OpcionesArca & { readonly soloLectura?: false }): Arca;
export function crearArca(opciones: OpcionesArca): Arca | ArcaSoloLectura;
export function crearArca(opciones: OpcionesArca): Arca | ArcaSoloLectura {
  const acceso = new ArcaAccess(opciones);

  return opciones.soloLectura ? openReadOnly(opciones, acceso) : open(opciones, acceso);
}
