import { type AccessOptions, ArcaAccess, type ArcaEnvironment } from '../arca/access/access.js';
import {
  createServices,
  readCuit,
  type ReadOnlyArcaServices,
  type ServicesOptions,
} from '../arca/services/create-services.js';
import type { ArcaServices } from '../arca/services/index.js';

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
  /** Emite con una clave por venta, guarda cada una y reintenta sin emitir dos veces. */
  readonly cola: (guardado: GuardadoVentas) => Cola;
  /** Facturas y notas E. */
  readonly exportacion: Exportacion;
  readonly facturas: Facturas;
  /** Seguir las Facturas de Crédito Electrónicas, y contestar las recibidas. */
  readonly fce: Fce;
  readonly padron: Padron;
  /** Los servicios de ARCA tal como son, con el mismo acceso. */
  readonly servicios: ArcaServices;
  readonly tablas: Tablas;
}

export interface ArcaSoloLectura {
  readonly exportacion: ConsultasExportacion;
  readonly facturas: ConsultasFacturas;
  readonly fce: ConsultasFce;
  readonly padron: Padron;
  readonly servicios: ReadOnlyArcaServices;
  readonly tablas: Tablas;
}

/** Las ayudas sobre unos servicios ya armados. */
export function assembleArca(
  servicios: ArcaServices,
  identity: { readonly cuit: string; readonly entorno: ArcaEnvironment },
): Arca {
  const key = `${identity.entorno}|${identity.cuit}`;

  return {
    cola: (guardado) => createQueue(servicios, { cuit: identity.cuit, key }, guardado),
    exportacion: createExports(servicios, key, identity.cuit),
    facturas: createInvoices(servicios, identity),
    fce: createFce(servicios),
    padron: createRegistry(servicios),
    servicios,
    tablas: createTables(servicios),
  };
}

/** Todo lo que hace falta para facturar con un certificado y un CUIT. No se conecta hasta el primer pedido. */
export function crearArca(opciones: OpcionesArca & { readonly soloLectura: true }): ArcaSoloLectura;
export function crearArca(opciones: OpcionesArca & { readonly soloLectura?: false }): Arca;
export function crearArca(opciones: OpcionesArca): Arca | ArcaSoloLectura;
export function crearArca(opciones: OpcionesArca): Arca | ArcaSoloLectura {
  const { agente, alPedir, direcciones, entorno, soloLectura } = opciones;
  const cuit = readCuit(opciones.cuit);
  const servicios = createServices({
    acceso: new ArcaAccess(opciones),
    ...(agente ? { agente } : {}),
    ...(alPedir ? { alPedir } : {}),
    cuit,
    ...(direcciones ? { direcciones } : {}),
    entorno,
    ...(soloLectura === undefined ? {} : { soloLectura }),
  });

  const { cola, exportacion, facturas, fce, ...rest } = assembleArca(servicios, { cuit, entorno });

  if (soloLectura) {
    const { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero } = facturas;

    const { consultar: consultarExportacion, existePermiso } = exportacion;
    const { corresponde, cuenta, emitidas, recibidas } = fce;

    // Sin `emitir`, que antes de fallar pediría el número.
    return {
      ...rest,
      exportacion: {
        consultar: consultarExportacion,
        existePermiso,
        recorrer: exportacion.recorrer,
        ultimoNumero: exportacion.ultimoNumero,
      },
      facturas: { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero },
      fce: { corresponde, cuenta, emitidas, recibidas },
    };
  }

  return { ...rest, cola, exportacion, facturas, fce };
}
