import { encodeRequest } from '../../arca/services/codec.js';
import { DEFINITIONS } from '../../arca/services/index.js';
import type { ClsFEXRequest } from '../../arca/services/wsfex/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { writeXml } from '../../arca/transport/xml-writer.js';
import { calcularImportes, type Importes } from '../amounts/amounts.js';
import { fromCents, multiply, readDecimal, toCents } from '../amounts/decimal.js';
import type { ComprobanteQr } from '../check/qr.js';
import { toArcaDate, todayInArgentina } from '../validation/dates.js';
import { isCuit, isDate } from '../validation/shape.js';

import type { ClaseExportacion, VentaExportacion } from './types.js';

export const EXPORT_CODES: Readonly<Record<ClaseExportacion, number>> = {
  factura: 19,
  'nota de credito': 21,
  'nota de debito': 20,
};
export const KINDS = { bienes: 1, otros: 4, servicios: 2 } as const;
export const LANGUAGES = { español: 1, inglés: 2, portugués: 3 } as const;
const UNITS = 7;
const MAX_POINT_OF_SALE = 99_998;
/** El WSDL pide el dato, y con 0 ARCA toma que no hay (visto en testing). */
const NO_COUNTRY_CUIT = 0;

export interface PreparedExport {
  readonly comprobante: Omit<ComprobanteQr, 'autorizacion' | 'numero'>;
  readonly detail: Omit<ClsFEXRequest, 'Cbte_nro' | 'Id'>;
  readonly importes: Importes;
}

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const isPositiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0;

function lookUp<Key extends string>(table: Readonly<Record<Key, number>>, key: Key, name: string): number {
  if (!Object.hasOwn(table, key)) throw invalid(`${name} tiene que ser uno de: ${Object.keys(table).join(', ')}.`);

  return table[key];
}

function required(value: string | undefined, name: string): string {
  const text = value?.trim();

  if (!text) throw invalid(`Falta ${name}.`);

  return text;
}

function date(value: string | undefined, name: string): string {
  if (value === undefined || !isDate(value)) throw invalid(`${name} tiene que ser una fecha que exista, AAAA-MM-DD.`);

  return toArcaDate(value);
}

function assertBasics({ moneda, pais, puntoVenta }: VentaExportacion): void {
  if (!isPositiveInteger(puntoVenta) || puntoVenta > MAX_POINT_OF_SALE) {
    throw invalid(`El punto de venta tiene que ser un número de 1 a ${MAX_POINT_OF_SALE}.`);
  }

  if (!isPositiveInteger(pais)) throw invalid('`pais` tiene que ser el código de la tabla de ARCA.');

  // Desde JavaScript puede faltar, y suponer pesos cambiaría lo que se factura.
  if (!(moneda as VentaExportacion['moneda'] | undefined)?.codigo || !(moneda.cotizacion > 0)) {
    throw invalid('Falta la moneda, con su código y su cotización: 1 si es en pesos (`PES`).');
  }

  if (moneda.codigo === 'PES' && (moneda.cotizacion !== 1 || moneda.seCobraEnElla !== undefined)) {
    throw invalid('En pesos la cotización es 1, y no va `seCobraEnElla`.');
  }
}

/** ARCA identifica al cliente por el CUIT de su país o por su número de contribuyente (1580). */
function readClient({ cliente }: VentaExportacion) {
  const cuit = String(cliente.cuitPais ?? '').replace(/[-.\s]/g, '');
  const taxId = cliente.idImpositivo?.trim() ?? '';

  if (cuit && !isCuit(cuit)) throw invalid('El CUIT del país del cliente no es válido.');
  if (!cuit && !taxId) throw invalid('Falta quién es el cliente: `cuitPais` o `idImpositivo`.');

  return {
    Cliente: required(cliente.nombre, 'el nombre del cliente'),
    Cuit_pais_cliente: cuit ? Number(cuit) : NO_COUNTRY_CUIT,
    Domicilio_cliente: required(cliente.domicilio, 'el domicilio del cliente'),
    Id_impositivo: taxId,
  };
}

/** Los campos que cambian según qué se exporta. ARCA rechaza los que sobran (1550, 1605, 1673, 1720). */
function readTerms(venta: VentaExportacion) {
  const { asociado, clase = 'factura', exporta, fechaPago, incoterm, moneda, permisos = [] } = venta;
  const isNote = clase !== 'factura';
  const isGoods = exporta === 'bienes';

  if (permisos.length > 0 && !isGoods) throw invalid('Los permisos de embarque van solo si se exportan bienes.');
  if (isNote ? exporta === 'servicios' && !asociado : asociado) {
    throw invalid(isNote ? 'Falta en `asociado` qué factura corrige la nota.' : 'Una factura no lleva `asociado`.');
  }
  if (!isNote && isGoods && !incoterm) throw invalid('Falta el `incoterm`: va siempre que se exportan bienes.');
  if (fechaPago !== undefined && (isNote || isGoods)) {
    throw invalid('`fechaPago` va solo en una factura de servicios u otros.');
  }
  if (isNote && moneda.seCobraEnElla !== undefined) throw invalid('Una nota no lleva `seCobraEnElla`.');
  if (asociado && ![asociado.numero, asociado.puntoVenta, asociado.tipo].every(isPositiveInteger)) {
    throw invalid('El asociado lleva `tipo`, `puntoVenta` y `numero`.');
  }

  return {
    ...(asociado
      ? {
          associated: {
            Cbte_nro: asociado.numero,
            Cbte_punto_vta: asociado.puntoVenta,
            Cbte_tipo: asociado.tipo,
          },
        }
      : {}),
    fields: {
      ...(isNote || moneda.codigo === 'PES' ? {} : { CanMisMonExt: moneda.seCobraEnElla ? 'S' : 'N' }),
      ...(isNote || isGoods ? {} : { Fecha_pago: date(fechaPago, '`fechaPago`') }),
      Incoterms: incoterm?.codigo.trim() ?? '',
      Incoterms_Ds: incoterm?.descripcion?.trim() ?? '',
      Permiso_existente: isNote || !isGoods ? '' : permisos.length > 0 ? 'S' : 'N',
      ...(permisos.length > 0
        ? {
            Permisos: {
              Permiso: [...new Set(permisos.map((permiso) => required(permiso, 'el permiso de embarque')))].map(
                (Id_permiso) => ({ Dst_merc: venta.pais, Id_permiso }),
              ),
            },
          }
        : {}),
    },
  };
}

/** Todo va como neto, igual que en una C: una E no lleva IVA. */
function readItems({ items }: VentaExportacion) {
  const importes = calcularImportes({
    items: items.map(({ cantidad, descuento, precio }) => ({
      ...(cantidad === undefined ? {} : { cantidad }),
      ...(descuento ? { descuento } : {}),
      precio,
    })),
    letra: 'C',
  });
  const rows = items.map(({ cantidad = 1, codigo, descripcion, precio, unidad = UNITS }, index) => {
    const total = BigInt(Math.round((importes.items[index] ?? 0) * 100));
    const full = toCents(multiply(readDecimal(precio, 'El precio', 6), readDecimal(cantidad, 'La cantidad', 6)));

    if (!isPositiveInteger(unidad))
      throw invalid(`La \`unidad\` del ítem ${index + 1} es el código de la tabla de ARCA.`);

    return {
      Pro_bonificacion: fromCents(full - total),
      Pro_codigo: codigo?.trim() ?? '',
      Pro_ds: required(descripcion, `la descripción del ítem ${index + 1}`),
      Pro_precio_uni: Number(precio),
      Pro_qty: Number(cantidad),
      Pro_total_item: fromCents(total),
      Pro_umed: unidad,
    };
  });

  return { importes, rows };
}

/** Revisa la venta y la pasa a los nombres de ARCA. No habla con ARCA: lo que está mal falla acá. */
export function prepareExport(venta: VentaExportacion, cuit: string, now: number): PreparedExport {
  assertBasics(venta);

  const { actividad, clase = 'factura', exporta, idioma = 'español', moneda, pais, puntoVenta } = venta;
  const tipo = lookUp(EXPORT_CODES, clase, 'La clase');
  const kind = lookUp(KINDS, exporta, '`exporta`');
  const client = readClient(venta);
  const { associated, fields } = readTerms(venta);
  const { importes, rows } = readItems(venta);
  const fecha = venta.fecha ?? todayInArgentina(now);
  const detail: PreparedExport['detail'] = {
    ...(actividad === undefined ? {} : { Actividades: { Actividad: [{ Id: actividad }] } }),
    ...client,
    ...(associated ? { Cmps_asoc: { Cmp_asoc: [{ ...associated, Cbte_cuit: Number(cuit) }] } } : {}),
    ...fields,
    Cbte_Tipo: tipo,
    Dst_cmp: pais,
    Fecha_cbte: date(fecha, 'La fecha'),
    Forma_pago: required(venta.formaPago, 'la forma de pago'),
    Idioma_cbte: lookUp(LANGUAGES, idioma, 'El idioma'),
    Imp_total: importes.total,
    Items: { Item: rows },
    Moneda_ctz: moneda.cotizacion,
    Moneda_Id: moneda.codigo,
    Obs: venta.observaciones?.trim() ?? '',
    Obs_comerciales: venta.observacionesComerciales?.trim() ?? '',
    Punto_vta: puntoVenta,
    Tipo_expo: kind,
  };
  const { FEXAuthorize } = DEFINITIONS.wsfex.operations;

  // Lo que no se podría escribir falla acá, y no después de pedir los números.
  if (FEXAuthorize?.input)
    writeXml(encodeRequest(DEFINITIONS.wsfex, FEXAuthorize.input, { Cmp: { ...detail, Cbte_nro: 1, Id: 1 } }));

  return {
    comprobante: {
      cotizacion: moneda.cotizacion,
      cuit,
      fecha,
      moneda: moneda.codigo,
      puntoVenta,
      ...(client.Cuit_pais_cliente ? { receptor: { numero: String(client.Cuit_pais_cliente), tipo: 80 } } : {}),
      tipo,
      total: importes.total,
    },
    detail,
    importes,
  };
}
