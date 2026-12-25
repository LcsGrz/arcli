import { type AccessOptions, ArcaAccess, type ArcaEnvironment } from '../arca/access/access.js';
import {
  createServices,
  readCuit,
  type ReadOnlyArcaServices,
  type ServicesOptions,
} from '../arca/services/create-services.js';
import type { ArcaServices } from '../arca/services/index.js';

import { type ConsultasFacturas, createInvoices, type Facturas } from './invoices/invoices.js';
import { createRegistry, type Padron } from './registry/registry.js';
import { createTables, type Tablas } from './tables/tables.js';

export interface OpcionesArca extends AccessOptions, Pick<ServicesOptions, 'direcciones'> {
  /** El CUIT que factura: el del certificado, u otro que lo haya autorizado. */
  readonly cuit: number | string;
  /** Con `true` no se puede emitir ni cambiar nada en ARCA. */
  readonly soloLectura?: boolean;
}

export interface Arca {
  readonly facturas: Facturas;
  readonly padron: Padron;
  /** Los servicios de ARCA tal como son, con el mismo acceso. */
  readonly servicios: ArcaServices;
  readonly tablas: Tablas;
}

export interface ArcaSoloLectura {
  readonly facturas: ConsultasFacturas;
  readonly padron: Padron;
  readonly servicios: ReadOnlyArcaServices;
  readonly tablas: Tablas;
}

/** Las ayudas sobre unos servicios ya armados. */
export function assembleArca(
  servicios: ArcaServices,
  identity: { readonly cuit: string; readonly entorno: ArcaEnvironment },
): Arca {
  return {
    facturas: createInvoices(servicios, identity),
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

  const { facturas, ...rest } = assembleArca(servicios, { cuit, entorno });

  if (soloLectura) {
    const { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero } = facturas;

    // Sin `emitir`, que antes de fallar pediría el número.
    return { ...rest, facturas: { comparar, consultar, prepararAnulacion, prepararPdf, recorrer, ultimoNumero } };
  }

  return { ...rest, facturas };
}
