import type { PdfThemeOverrides } from './theme.js';

/**
 * Los datos del comprobante que se dibuja. Tienen la forma de los de `@arcasdk/pdf` 0.2.x, más lo que ese paquete no
 * traía (tributos y datos de la FCE). Fechas en `yyyymmdd`, importes en la moneda del comprobante.
 */
export interface InvoicePdfIssuer {
  readonly condicionIva: string;
  readonly cuit: string;
  readonly domicilioComercial: string;
  /** yyyymmdd */
  readonly fechaInicioActividades: string;
  readonly iibb: string;
  readonly razonSocial: string;
}

export interface InvoicePdfReceiver {
  readonly condicionIva: string;
  /** CUIT del país de destino con su descripción, como lo informa WSFEX. Solo en la letra E. */
  readonly cuitPais?: string;
  readonly documentoNro: string;
  /** "CUIT", "CUIL", "DNI" u otro: define el tipo de documento del QR. */
  readonly documentoTipo: string;
  readonly domicilio?: string;
  /** ID impositivo del receptor en el país de destino. Solo en la letra E. */
  readonly idImpositivo?: string;
  readonly razonSocial: string;
}

export interface InvoicePdfItem {
  readonly alicuotaIva?: number;
  /** Porcentaje de bonificación. */
  readonly bonificacion?: number;
  readonly cantidad: number;
  /** Código del producto; la letra E lo imprime en el detalle. */
  readonly codigo?: string;
  readonly descripcion: string;
  /** Importe bonificado; sin esto se calcula con el porcentaje. */
  readonly importeBonificacion?: number;
  /** La A lo imprime con los decimales que trae, de 2 a 6; la E, siempre con 6, y la B y la C, con 2. */
  readonly precioUnitario: number;
  readonly subtotal: number;
  readonly unidadMedida: string;
}

/** Una alícuota de IVA. Solo la A las imprime. */
export interface InvoicePdfIva {
  /** Cómo nombrar la alícuota si el código no es uno de los de `id`: "13,5%". */
  readonly descripcion: string;
  /** El código de ARCA: 3 (0 %), 4 (10,5 %), 5 (21 %), 6 (27 %), 8 (5 %) o 9 (2,5 %). */
  readonly id: number;
  readonly importe: number;
}

export interface InvoicePdfTax {
  readonly alicuota?: number;
  /** Uno de los renglones de "Otros Tributos" del tema ("Impuestos Internos", "Per./Ret. de IVA"). */
  readonly descripcion: string;
  readonly detalle?: string;
  readonly importe: number;
}

export interface InvoicePdfAssociatedVoucher {
  readonly fecha?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** El período que ajusta una nota sin comprobante asociado (`PeriodoAsoc` de WSFEv1). Fechas en yyyymmdd. */
export interface InvoicePdfPeriod {
  readonly desde: string;
  readonly hasta: string;
}

/** Datos de la Factura de Crédito Electrónica MiPyME (los `Opcionales` de WSFEv1). */
export interface InvoicePdfFce {
  /** Solo en las notas de crédito y débito FCE. */
  readonly anulacion?: boolean;
  readonly cbu?: string;
  readonly cbuAlias?: string;
  /** "SCA - Sistema de Circulación Abierta" o "ADC - Agente de Depósito Colectivo". */
  readonly transferencia?: string;
}

/** A dónde transferir el pago. */
export interface InvoicePdfPaymentAccount {
  readonly alias?: string;
  readonly cbu: string;
  /** El banco o el nombre de la cuenta. */
  readonly nombre?: string;
}

/** Los importes del Régimen de Transparencia Fiscal al Consumidor (RG 5614, Ley 27.743). */
export interface InvoicePdfFiscalTransparency {
  readonly ivaContenido: number;
  readonly otrosImpuestosNacionalesIndirectos: number;
}

export interface InvoicePdfData {
  readonly cae: string;
  /** yyyymmdd */
  readonly caeFechaVencimiento: string;
  readonly cbteDesde: number;
  /** yyyymmdd */
  readonly cbteFecha: string;
  /** Título del comprobante; sin esto sale el nombre del tipo ("FACTURA"). */
  readonly cbteDescripcion?: string;
  readonly cbteLetra: string;
  readonly cbteTipo: number;
  readonly cbtesAsociados?: readonly InvoicePdfAssociatedVoucher[];
  /** 1 productos, 2 servicios, 3 los dos. Con 2 o 3 se muestra el período facturado. */
  readonly concepto: number;
  /**
   * Solo en los recibos: el concepto dice cada ítem con su cantidad, su precio y su total. Sin esto, solo las
   * descripciones.
   */
  readonly conceptoDetallado?: boolean;
  /** Leyenda de IVA de la E, debajo de la condición del emisor. */
  readonly condicionIvaExportacion?: string;
  /** Condición de venta impresa ("Contado", "Cuenta Corriente"). Solo A, B y C. */
  readonly condicionVenta?: string;
  readonly cotizacion?: number;
  /**
   * La cuenta para cobrar, en un recuadro propio arriba del detalle. No es un dato fiscal: ARCA no la recibe, y el CBU de
   * una FCE va en `fce`. El paquete no deduce si corresponde: la dibuja si viene.
   */
  readonly cuentaPago?: InvoicePdfPaymentAccount;
  /** País de destino de la E. */
  readonly destinoComprobante?: string;
  /** Moneda de la E con su código ISO y su nombre: "USD - Dólar Estadounidense". */
  readonly divisa?: string;
  readonly emisor: InvoicePdfIssuer;
  /** Solo en los comprobantes de crédito electrónica (tipos 201 a 213). */
  readonly fce?: InvoicePdfFce;
  /** yyyymmdd. Solo E: forma, fecha de pago e incoterm van juntos en una tabla. */
  readonly fechaPago?: string;
  readonly fechaServicioDesde?: string;
  readonly fechaServicioHasta?: string;
  /** Vencimiento del pago de A, B y C; en la E es `fechaPago`. */
  readonly fechaVtoPago?: string;
  readonly formaPago?: string;
  readonly importeExento?: number;
  /** En la A, el neto gravado; en la B, el subtotal con IVA; en la C, el subtotal. */
  readonly importeNetoGravado: number;
  readonly importeNetoNoGravado?: number;
  readonly importeTotal: number;
  /** Sin esto, la suma de `tributos`. */
  readonly importeTributos?: number;
  readonly incoterms?: string;
  readonly items: readonly InvoicePdfItem[];
  readonly iva?: readonly InvoicePdfIva[];
  /**
   * La leyenda obligatoria junto a la letra, en la cabecera: "PAGO EN CBU INFORMADA" (RG 5762/2025, art. 21) u
   * "OPERACIÓN SUJETA A RETENCIÓN" (art. 10). Solo en la A, y solo si a quien emite le corresponde: el paquete no lo
   * deduce, la dibuja si viene.
   */
  readonly leyendaLetra?: string;
  /** Debajo del CAE, una por renglón y tal cual vienen: las leyendas que exige la normativa, como la de la Ley 27.618. */
  readonly leyendas?: readonly string[];
  /** Código de moneda de ARCA (`PES`, `DOL`, `060`); sin esto, pesos. */
  readonly moneda?: string;
  /**
   * El código ISO de `moneda` ("CHF"), que es el que se imprime: el de ARCA suele ser un número que nadie reconoce. El
   * paquete solo conoce las más usadas (ver `format.ts`); de otra sin esto sale el código de ARCA.
   */
  readonly monedaIso?: string;
  /** El nombre de `moneda` en plural ("Francos suizos"), para el importe en letras y "Moneda:". */
  readonly monedaNombre?: string;
  /** Debajo del CAE y de las `leyendas`, con "Observaciones:" adelante. */
  readonly observaciones?: string;
  readonly periodoAsociado?: InvoicePdfPeriod;
  readonly puntoVenta: number;
  readonly receptor: InvoicePdfReceiver;
  /** Sale en un recuadro debajo de los totales. El paquete no deduce si corresponde: lo dibuja si viene. */
  readonly transparenciaFiscal?: InvoicePdfFiscalTransparency;
  /** En la A, la B y la C; la E no lleva. */
  readonly tributos?: readonly InvoicePdfTax[];
}

/** Un texto de los datos con caracteres que las fuentes del tema no tienen. */
export interface InvoicePdfMissingCharacters {
  readonly characters: readonly string[];
  /** El camino en `InvoicePdfData`: `receptor.razonSocial`, `items.0.descripcion`. */
  readonly field: string;
}

export interface InvoicePdfOptions {
  /** Una tanda de páginas por copia ("ORIGINAL", "DUPLICADO"); sin esto, una sola con `theme.texts.copy`. */
  readonly copies?: readonly string[];
  /** Texto a la izquierda del pie de cada página. */
  readonly footerText?: string;
  /** Data URL de una imagen PNG o JPEG. */
  readonly logo?: string;
  /** Cambios al tema por defecto: fuentes, colores, medidas y textos. Lo obligatorio de ARCA no cambia. */
  readonly theme?: PdfThemeOverrides;
}
