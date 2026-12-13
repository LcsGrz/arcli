import { POINT_OF_SALE_GUIDE_URL, TROUBLESHOOTING_URL } from '../../lib/links';
import {
  type ArcaRejection,
  MONOTRIBUTO_CATEGORY_LIMIT,
  MONOTRIBUTO_MAX_CATEGORY_LIMIT,
} from '../billing/arca-rejections';

const E_REJECTIONS_GUIDE = `${TROUBLESHOOTING_URL}#rechazos-de-la-factura-e-por-código`;

/**
 * Los rechazos y observaciones de WSFEX, como `ARCA_REJECTIONS` para A, B y C. Los codigos son de WSFEX v3.1.0:
 * `FEXErr` en 2.1.6 (validaciones de negocio) y `Motivos_Obs` en 2.1.8 (otras observaciones). Casi todos los valida
 * ARCLI antes de enviar; si ARCA los devuelve igual, el texto ayuda. Cada codigo tiene su fila en la tabla "Rechazos de
 * la Factura E por codigo" de docs/troubleshooting.md (un test lo verifica). Los patrones son para los mensajes sin
 * codigo, con la palabra clave que usaba ARCLI antes de la tabla.
 *
 * Las que piden corregir un dato llevan `retry`: corregirlo es emitir de nuevo, y con CAE eso duplicaria la E.
 */
export const EXPORT_REJECTIONS: readonly ArcaRejection[] = [
  {
    // 1535: el comprobante tiene que ser el proximo a autorizar; ARCA lo usa tambien para una fecha anterior a la de la
    // ultima E de ese tipo y punto de venta (ver arca-rules.arca.ts).
    codes: [1535],
    guide: `${TROUBLESHOOTING_URL}#factura-e-el-número-no-es-el-que-sigue`,
    pattern: /correlativ/i,
    retry: true,
    todo: 'Sacá `--numero` para que ARCLI pida el próximo a ARCA (los últimos, con `arcli ultimos fe`, `nce` o `nde`), usá una fecha igual o posterior a la de la última y volvé a emitir.',
    what: 'El número del comprobante no es el próximo a autorizar para ese tipo y punto de venta, o la fecha es anterior a la de la última.',
  },
  {
    // 1510: un punto de venta "Comprobantes de Exportacion - Web Services" (FEEWS). El patron deja afuera el del
    // asociado y el de la secuencia, que tienen su fila. Sin comando: `parametros puntos-venta` lista los de wsfe.
    codes: [1510],
    guide: POINT_OF_SALE_GUIDE_URL,
    pattern: /^(?!.*(?:asociad|correlativ)).*punto de venta/i,
    retry: true,
    todo: 'Revisá el punto de venta (`--punto-venta` o `puntoVenta` de la config) y volvé a emitir.',
    what: 'ARCA no aceptó el punto de venta: en producción la E pide uno de exportación por web service (WSFEX), distinto de los de A, B y C.',
  },
  {
    // 1749: el asociado electronico tiene que estar autorizado y su punto de venta ser de exportacion; 2048: en
    // servicios, tiene que ser electronico y existir en ARCA.
    codes: [1749, 2048],
    guide: E_REJECTIONS_GUIDE,
    pattern: /punto de venta.*asociad|asociad.*punto de venta/i,
    retry: true,
    todo: 'Revisá el asociado (`--ar`, `--apv` y `--ac`) con `arcli consultar` y volvé a emitir.',
    what: 'ARCA no encuentra autorizado el comprobante asociado, o su punto de venta no es de exportación.',
  },
  {
    // 1500: de N-5 a N+5 y, en servicios, no posterior al mes en curso.
    codes: [1500],
    guide: `${TROUBLESHOOTING_URL}#factura-e-la-fecha-está-fuera-de-rango-o-es-anterior-a-la-de-la-última`,
    retry: true,
    todo: 'Corregí `--fecha` y volvé a emitir.',
    what: 'La fecha está fuera de lo que acepta ARCA: de 5 días antes a 5 días después de hoy y, en servicios, no posterior al mes en curso.',
  },
  {
    // 1570: el CUIT del pais tiene que estar en la tabla; 1580: va el CUIT del pais o el ID impositivo.
    codes: [1570, 1580],
    guide: E_REJECTIONS_GUIDE,
    pattern: /cuit.*(pais|país)/i,
    retry: true,
    todo: 'Revisá `--cuit-pais` (tiene que ser del país de destino) o pasá `--id-impositivo`, y volvé a emitir.',
    what: 'ARCA no aceptó el CUIT del país del cliente: tiene que ser uno de su tabla, y si no va, pide el ID impositivo.',
  },
  {
    // 1590: la moneda de la tabla (en servicios, con cotizacion); 1604 y 1667: la cotizacion cerca de la oficial; 2053:
    // en servicios, la del dia habil anterior.
    codes: [1590, 1604, 1667, 2053],
    guide: E_REJECTIONS_GUIDE,
    pattern: /moneda|cotizaci[oó]n/i,
    retry: true,
    todo: 'Revisá `--moneda` y `--cotizacion-moneda`: sin `--cotizacion-moneda`, ARCLI usa la de ARCA. Después volvé a emitir.',
    what: 'ARCA no aceptó la moneda o la cotización: la moneda tiene que estar en su tabla y la cotización, cerca de la oficial (en servicios, la del día hábil anterior).',
  },
  {
    // 1640: obligatorio en una factura de bienes; 1641: la descripcion va con incoterm; 1642: hasta 20 caracteres.
    codes: [1640, 1641, 1642],
    guide: E_REJECTIONS_GUIDE,
    pattern: /incoterm/i,
    retry: true,
    todo: 'Usá uno de la tabla con `--incoterm` (los más comunes son `FOB`, `CIF`, `EXW` y `FCA`) y volvé a emitir.',
    what: 'ARCA no aceptó el incoterm: en una factura de bienes es obligatorio, y la descripción va solo con incoterm y hasta 20 caracteres.',
  },
  {
    // 1720: los permisos segun el tipo de exportacion y `Permiso_existente`; 1730, 1740 y 1750: cada permiso con su
    // destino, valido y del pais del permiso.
    codes: [1720, 1730, 1740, 1750],
    guide: `${TROUBLESHOOTING_URL}#factura-e-arca-no-reconoce-el-permiso-de-embarque`,
    pattern: /permiso/i,
    retry: true,
    todo: 'Revisá `--permiso` y `--permiso-existente` y volvé a emitir.',
    what: 'ARCA no aceptó los permisos de embarque: en una factura de bienes con permiso existente son obligatorios, y cada uno tiene que ser válido para el país de destino.',
  },
  {
    // 1668: en bienes (Tipo_expo 1), el emisor tiene que estar registrado como exportador.
    codes: [1668],
    guide: E_REJECTIONS_GUIDE,
    retry: true,
    todo: 'Revisá tu inscripción como exportador en ARCA; si lo que facturás es un servicio, pasá `--tipo-expo 2` y volvé a emitir.',
    what: 'ARCA no te tiene registrado como exportador, y para una exportación de bienes (`--tipo-expo 1`) lo pide.',
  },
  {
    // 2102: la actividad de la tabla de WSFEX; 2105: activa para el emisor.
    codes: [2102, 2105],
    guide: `${TROUBLESHOOTING_URL}#factura-e-la-actividad-no-está-en-la-tabla-de-wsfex`,
    pattern: /actividad/i,
    retry: true,
    todo: 'Revisá las actividades habilitadas en ARCA o indicá otra con `--actividad`, y volvé a emitir.',
    what: 'La actividad no está en la tabla de WSFEX o no está vinculada al emisor y activa.',
  },
  {
    // 2049 a 2052: en una nota de servicios, lo mismo que el asociado. ARCLI lo hereda del asociado.
    codes: [2049, 2050, 2051, 2052],
    guide: E_REJECTIONS_GUIDE,
    retry: true,
    todo: 'Sacá los flags que cambian esos datos, para que ARCLI los tome del asociado, y volvé a emitir.',
    what: 'En una nota de servicios, el tipo de exportación, el país de destino y la moneda tienen que ser los del asociado (o pesos), y la fecha, igual o posterior a la suya.',
  },
  // Observaciones de 2.1.8: llegan en `Motivos_Obs` con el CAE. 15 y 14, como 10236 y 10235 en A, B y C.
  { ...MONOTRIBUTO_CATEGORY_LIMIT, codes: [15] },
  { ...MONOTRIBUTO_MAX_CATEGORY_LIMIT, codes: [14] },
  {
    codes: [17],
    guide: E_REJECTIONS_GUIDE,
    todo: 'No es un rechazo: la nota está emitida. Si el importe era un error, hacé el ajuste o la anulación que corresponda.',
    what: 'ARCA avisa que la nota de crédito supera el importe del comprobante asociado.',
  },
];
