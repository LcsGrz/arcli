import type { Motivo } from './types.js';

export type Explicacion =
  | {
      /** El dato de la venta que lo causó, si es uno. */
      readonly campo?: string;
      readonly conocido: true;
      readonly queHacer: string;
      readonly quePaso: string;
      /**
       * - `corregir`: tal como está, ARCA la va a rechazar siempre.
       * - `reintentar`: la misma venta puede salir, después de lo que dice `queHacer`. No es para repetir en un bucle.
       * - `nada`: es un aviso. No es la causa de un rechazo.
       */
      readonly siguiente: 'corregir' | 'nada' | 'reintentar';
    }
  /** El SDK no lo tiene explicado: `quePaso` es lo que dijo ARCA. */
  | { readonly conocido: false; readonly quePaso: string };

type Row = Omit<Extract<Explicacion, { readonly conocido: true }>, 'conocido'> & {
  readonly codes: readonly number[];
  /** Para los que ARCA manda sin código, o con uno que usa para varias cosas. */
  readonly pattern?: RegExp;
};

const CATEGORY_LIMIT: Omit<Row, 'codes'> = {
  queHacer: 'Tenerlo en cuenta para la próxima recategorización.',
  quePaso: 'El importe del comprobante pasa el tope de la categoría de Monotributo del emisor.',
  siguiente: 'nada',
};
const MAX_CATEGORY_LIMIT: Omit<Row, 'codes'> = {
  queHacer: 'Consultarlo con un contador: quedaría excluido del Monotributo y pasaría al régimen general.',
  quePaso: 'El importe del comprobante pasa el tope de la categoría más alta del Monotributo.',
  siguiente: 'nada',
};

/** WSFEv1 v4.7. */
const WSFE: readonly Row[] = [
  {
    campo: 'puntoVenta',
    codes: [10_005, 11_002],
    pattern: /punto de venta.*tipo RECE/i,
    queHacer: 'Usar uno de `arca.tablas.puntosDeVenta()`, o dar de alta uno para web services en ARCA.',
    quePaso: 'El punto de venta no es de web services: los de "Factura en línea" no sirven.',
    siguiente: 'corregir',
  },
  {
    campo: 'fecha',
    codes: [10_016],
    queHacer:
      'Revisar la fecha: cerca de hoy y no anterior a la del último emitido. Si está bien, otro sistema tomó el número: emitir de nuevo pide el que sigue.',
    quePaso: 'El número no es el que sigue, o la fecha está fuera de rango o es anterior a la del último emitido.',
    siguiente: 'reintentar',
  },
  {
    campo: 'fecha',
    codes: [10_152],
    queHacer: 'Usar una fecha de este mes.',
    quePaso: 'La fecha es futura y cae en otro mes, y con productos ARCA no lo acepta.',
    siguiente: 'corregir',
  },
  {
    campo: 'receptor.condicionIva',
    codes: [10_243],
    queHacer: 'Revisar la condición del receptor en el padrón y la letra que le toca, con `letraPara`.',
    quePaso: 'La condición frente al IVA del receptor no va con la letra del comprobante.',
    siguiente: 'corregir',
  },
  {
    campo: 'opcionales',
    codes: [10_174],
    queHacer: 'Usar un CBU propio que esté registrado en ARCA.',
    quePaso: 'El CBU no está registrado a nombre del emisor.',
    siguiente: 'corregir',
  },
  {
    campo: 'asociado',
    codes: [10_154],
    pattern: /NO rechazado por el Comprador/i,
    queHacer: 'Pedirle que lo rechace en el Registro de Facturas de Crédito Electrónica y emitir después.',
    quePaso: 'Para anular una FCE, el comprador la tiene que haber rechazado antes, y no la rechazó.',
    siguiente: 'reintentar',
  },
  {
    campo: 'moneda.cotizacion',
    codes: [10_119],
    queHacer: 'Compararla con la oficial, `arca.tablas.cotizacion`.',
    quePaso: 'La cotización está lejos de la oficial: ARCA acepta entre el 2 % y el 500 %.',
    siguiente: 'corregir',
  },
  {
    campo: 'moneda.cotizacion',
    codes: [10_038],
    queHacer: 'Pedirla con `arca.tablas.cotizacion` y la fecha del comprobante.',
    quePaso: 'Si se cobra en esa moneda, la cotización tiene que ser exactamente la oficial.',
    siguiente: 'corregir',
  },
  {
    campo: 'receptor.documento',
    codes: [10_017],
    queHacer: 'Consultarlo en el padrón: si no está activo, revisar si le corresponde una A.',
    quePaso: 'El CUIT del receptor no figura activo en el padrón, y en una A o una M ARCA lo pide.',
    siguiente: 'corregir',
  },
  {
    codes: [10_217],
    queHacer: 'Si el receptor no es monotributista, revisarlo en el padrón.',
    quePaso:
      'ARCA ve al receptor como monotributista: solo puede computar el crédito fiscal si pasa al régimen general.',
    siguiente: 'nada',
  },
  { ...CATEGORY_LIMIT, codes: [10_236, 817] },
  { ...MAX_CATEGORY_LIMIT, codes: [10_235, 816] },
  {
    campo: 'receptor.documento',
    codes: [10_069],
    pattern: /DocNro no puede ser igual al del emisor/i,
    queHacer: 'Usar el documento del cliente.',
    quePaso: 'El receptor es el mismo CUIT que emite.',
    siguiente: 'corregir',
  },
  {
    codes: [500, 501, 502],
    pattern: /transacci[oó]n activa|error interno de base de datos/i,
    queHacer: 'Consultar el último número: si no se emitió, probar de nuevo.',
    quePaso: 'Falló algo dentro de ARCA.',
    siguiente: 'reintentar',
  },
  {
    // ARCA usa la 10015 para varias cosas del documento: se reconoce por el texto.
    campo: 'receptor.documento',
    codes: [],
    pattern: /no se encuentra registrado en los padrones|cuit receptora.*no existe/i,
    queHacer: 'Revisar el número. En testing faltan muchos CUIT reales: hay que usar uno de prueba.',
    quePaso: 'ARCA no encuentra el documento del receptor en sus padrones.',
    siguiente: 'corregir',
  },
  {
    campo: 'items',
    codes: [],
    pattern: /objeto IVA es obligatorio/i,
    queHacer: 'Revisar el IVA de los ítems.',
    quePaso: 'Falta el detalle del IVA.',
    siguiente: 'corregir',
  },
];

/** WSFEX v3.1.0. Sin `campo`: los datos son los de ARCA. */
const WSFEX: readonly Row[] = [
  {
    codes: [1535],
    pattern: /correlativ/i,
    queHacer: 'Pedir el último número y usar el que sigue, con una fecha que no sea anterior a la de la última.',
    quePaso: 'El número no es el que sigue, o la fecha es anterior a la de la última factura de exportación.',
    siguiente: 'corregir',
  },
  {
    codes: [1749, 2048],
    pattern: /punto de venta.*asociad|asociad.*punto de venta/i,
    queHacer: 'Consultar el comprobante asociado y corregir sus datos.',
    quePaso: 'ARCA no encuentra autorizado el comprobante asociado, o su punto de venta no es de exportación.',
    siguiente: 'corregir',
  },
  {
    codes: [1510],
    pattern: /punto de venta/i,
    queHacer: 'Usar uno de `arca.tablas.exportacion.puntosDeVenta()`: no son los de las facturas A, B y C.',
    quePaso: 'El punto de venta no es de exportación por web services.',
    siguiente: 'corregir',
  },
  {
    codes: [1500],
    queHacer: 'Usar una fecha más cercana.',
    quePaso: 'La fecha está a más de 5 días de hoy o, en servicios, en un mes que todavía no empezó.',
    siguiente: 'corregir',
  },
  {
    codes: [1570, 1580],
    pattern: /cuit.*(pais|país)/i,
    queHacer: 'Usar el de `arca.tablas.exportacion.cuitsPaises()`, o mandar el ID impositivo del cliente.',
    quePaso: 'El CUIT del país no está en la tabla de ARCA, y tampoco va el ID impositivo.',
    siguiente: 'corregir',
  },
  {
    codes: [1604],
    queHacer: 'Usar la oficial.',
    quePaso: 'Si se cobra en esa moneda, la cotización tiene que ser exactamente la oficial.',
    siguiente: 'corregir',
  },
  {
    codes: [2053],
    queHacer: 'En una factura, usar la del día hábil anterior a su fecha; en una nota, la del comprobante asociado.',
    quePaso: 'En servicios ARCA pide una cotización exacta, y la que se mandó es otra.',
    siguiente: 'corregir',
  },
  {
    codes: [1590, 1667],
    pattern: /moneda|cotizaci[oó]n/i,
    queHacer: 'Revisar el código en `arca.tablas.exportacion.monedas()` y la cotización contra la oficial.',
    quePaso: 'La moneda no está en la tabla de ARCA, o la cotización está lejos de la oficial.',
    siguiente: 'corregir',
  },
  {
    codes: [1640, 1641, 1642],
    pattern: /incoterm/i,
    queHacer: 'Usar uno de `arca.tablas.exportacion.incoterms()`, con una descripción de hasta 20 caracteres.',
    quePaso: 'Falta el incoterm, que en una factura de bienes es obligatorio, o su descripción está mal.',
    siguiente: 'corregir',
  },
  {
    codes: [1720, 1730, 1740, 1750],
    pattern: /permiso/i,
    queHacer: 'Revisar cada permiso y su país de destino.',
    quePaso: 'Falta un permiso de embarque, o ARCA no lo reconoce para ese destino.',
    siguiente: 'corregir',
  },
  {
    codes: [1668],
    queHacer: 'Revisar la inscripción como exportador. Si es un servicio, el tipo de exportación es 2.',
    quePaso: 'El emisor no está registrado como exportador, y para exportar bienes hace falta.',
    siguiente: 'corregir',
  },
  {
    codes: [2102, 2105],
    pattern: /actividad/i,
    queHacer: 'Usar una de `arca.tablas.exportacion.actividades()` que el emisor tenga activa.',
    quePaso: 'La actividad no está en la tabla de exportación, o el emisor no la tiene activa.',
    siguiente: 'corregir',
  },
  {
    codes: [2049, 2050, 2051],
    queHacer: 'Copiarlos del comprobante asociado.',
    quePaso: 'En una nota de servicios, el tipo de exportación, el destino y la moneda son los del asociado.',
    siguiente: 'corregir',
  },
  {
    codes: [2052],
    queHacer: 'Usar la fecha del asociado o una posterior.',
    quePaso: 'La nota tiene una fecha anterior a la del comprobante que corrige.',
    siguiente: 'corregir',
  },
  { ...CATEGORY_LIMIT, codes: [15] },
  { ...MAX_CATEGORY_LIMIT, codes: [14] },
  {
    codes: [17],
    queHacer: 'Si el importe era un error, hacer el ajuste que corresponda.',
    quePaso: 'La nota de crédito supera el importe del comprobante que corrige.',
    siguiente: 'nada',
  },
];

/**
 * Qué quiere decir un rechazo o un aviso de ARCA. Los códigos cambian de sentido según el servicio. No sabe si el
 * comprobante salió: con uno aprobado no se emite de nuevo, diga lo que diga `siguiente`.
 */
export function explicar(motivo: Motivo, servicio: 'wsfe' | 'wsfex' = 'wsfe'): Explicacion {
  const table = servicio === 'wsfex' ? WSFEX : WSFE;
  // Los textos de WSFEX se parecen entre sí: con un código que no está en la tabla, el texto llevaría a otra cosa.
  const usesText = servicio === 'wsfe' || motivo.codigo === 0;
  const row =
    table.find(({ codes }) => codes.includes(motivo.codigo)) ??
    (usesText ? table.find(({ pattern }) => pattern?.test(motivo.mensaje)) : undefined);

  if (!row) return { conocido: false, quePaso: motivo.mensaje };

  const { campo, queHacer, quePaso, siguiente } = row;

  return { ...(campo === undefined ? {} : { campo }), conocido: true, queHacer, quePaso, siguiente };
}
