// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface ConstanciaArrayType {
  readonly constancia: readonly ConstanciaType[];
}

export interface ConstanciaType {
  readonly fechaConsulta: string;
  readonly idContribuyente: number;
  readonly descripcionContribuyente?: string;
  readonly vigencia?: string;
  readonly codigoLeyenda?: number;
  readonly descripcionLeyenda?: string;
  readonly codigoSeguridad?: string;
  readonly codigoError?: number;
  readonly descripcionError?: string;
}

export interface ConsultarConstanciaPorLoteRequestType_v2 {
  readonly authRequest: AuthRequestType;
  readonly datosTransaccionArray: DatosTransaccionArrayType;
}

export interface ConsultarConstanciaPorLoteResponseType {
  readonly return: ConstanciaArrayType;
}

export interface DatosTransaccionArrayType {
  readonly datosTransaccion: readonly DatosTransaccionType[];
}

export interface DatosTransaccionType {
  readonly cuitContribuyente: number;
  readonly tipoBienesInvolucrados: number;
}

export interface DummyResponse {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface DummyResponseType {
  readonly return: DummyResponse;
}

/** Percepción de IVA en plataformas digitales. */
export interface Service_wsrgiva {
  /** Operación "dummy" definida para el monitoreo del correcto funcionamiento del web service */
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  /** Operación "consultarConstanciaPorLote". Devuelve la constancia de la situación fiscal de los contribuyentes consultados (cuitContribuyente) para el lote enviado. El tamaño máximo del lote es de 100 contribuyentes por consult Según el manual, ARCA le informa la alícuota a cada CUIT consultado con una comunicación digital. No aclara si sale una por consulta, así que cuenta como escritura. */
  readonly consultarConstanciaPorLote_v2: Write<
    Omit<ConsultarConstanciaPorLoteRequestType_v2, 'authRequest'>,
    ConsultarConstanciaPorLoteResponseType
  >;
}
