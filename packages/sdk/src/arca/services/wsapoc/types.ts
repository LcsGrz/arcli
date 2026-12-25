// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfPublicacionAPOC {
  readonly PublicacionAPOC?: readonly PublicacionAPOC[];
}

export interface Credencial {
  readonly Token?: string;
  readonly Sign?: string;
  readonly CUITDelegado?: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: DummyResponseType;
}

export interface DummyResponseType {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

export interface GetAll {
  readonly Credencial?: Credencial;
}

export interface GetAllByPublicacion {
  readonly Credencial?: Credencial;
  readonly desde?: string;
  readonly hasta?: string;
}

export interface GetAllByPublicacionResponse {
  readonly GetAllByPublicacionResult?: MessageResponse;
}

export interface GetAllResponse {
  readonly GetAllResult?: MessageResponse;
}

export interface GetPublicacionAPOC {
  readonly Credencial?: Credencial;
  readonly cuit: number;
}

export interface GetPublicacionAPOCResponse {
  readonly GetPublicacionAPOCResult?: MessageResponse;
}

export interface MessageResponse {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly resultados?: ArrayOfPublicacionAPOC;
}

export interface PublicacionAPOC {
  readonly Cuit: number;
  readonly Descripcion?: string;
  readonly FechaCondicion?: string;
  readonly FechaPublicacion?: string;
}

/** Contribuyentes apócrifos. */
export interface Service_wsapoc {
  readonly Dummy: Query<Dummy, DummyResponse>;
  readonly GetAll: Query<Readonly<Record<string, never>>, GetAllResponse>;
  readonly GetPublicacionAPOC: Query<Omit<GetPublicacionAPOC, 'Credencial'>, GetPublicacionAPOCResponse>;
  readonly GetAllByPublicacion: Query<Omit<GetAllByPublicacion, 'Credencial'>, GetAllByPublicacionResponse>;
}
