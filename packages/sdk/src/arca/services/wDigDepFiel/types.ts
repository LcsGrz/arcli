// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfFamilia {
  readonly Familia?: readonly Familia[];
}

export interface Autenticacion {
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
  readonly Token: string | null;
  readonly Sign: string | null;
}

export interface AvisoDigit {
  readonly autentica?: Autenticacion;
  readonly nroLegajo?: string;
  readonly cuitDeclarante?: string;
  readonly cuitPSAD?: string;
  readonly cuitIE?: string;
  readonly cuitATA?: string;
  readonly codigo?: string;
  readonly url?: string;
  readonly familias?: ArrayOfFamilia;
  readonly ticket?: string;
  readonly hashing?: string;
  readonly cantidadTotal: number;
  readonly sigea?: string;
  readonly nroReferencia?: string;
}

export interface AvisoDigitResponse {
  readonly AvisoDigitResult: Recibo;
}

export interface AvisoRecepAcept {
  readonly autentica?: Autenticacion;
  readonly nroLegajo?: string;
  readonly cuitDeclarante?: string;
  readonly cuitPSAD?: string;
  readonly cuitIE?: string;
  readonly codigo?: string;
  readonly fechaHoraAcept: string;
  readonly ticket?: string;
  readonly sigea?: string;
  readonly nroGuia?: string;
  readonly fechaGeneracion: string;
  readonly indLugarFisico?: string;
  readonly idEnvio?: string;
  readonly fechaDespacho: string;
  readonly cantFojas: number;
  readonly nroReferencia?: string;
  /** Solo en testing. */
  readonly hashing?: string;
}

export interface AvisoRecepAceptResponse {
  readonly AvisoRecepAceptResult: Recibo;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface Familia {
  readonly codigo?: string;
  readonly cantidad: number;
}

export interface Recibo {
  readonly codError: number;
  readonly descError?: string;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: avisos de digitalización del depositario fiel. */
export interface Service_wDigDepFiel {
  /** Aviso de recepcion y aceptacion. */
  readonly AvisoRecepAcept: Write<
    Omit<AvisoRecepAcept, 'autentica'> & { readonly autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    AvisoRecepAceptResponse
  >;
  /** Aviso de digitalizacion. */
  readonly AvisoDigit: Write<
    Omit<AvisoDigit, 'autentica'> & { readonly autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    AvisoDigitResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
