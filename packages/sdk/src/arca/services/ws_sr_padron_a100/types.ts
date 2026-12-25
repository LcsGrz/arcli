// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly return?: dummyReturn;
}

export interface dummyReturn {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface getParameterCollectionByName {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly collectionName: string;
}

export interface getParameterCollectionByNameResponse {
  readonly parameterCollectionReturn?: parameterCollectionReturn;
}

export interface metadata {
  readonly fechaHora?: string;
  readonly servidor?: string;
}

export interface parameter {
  readonly attributeList?: readonly parameterAttribute[];
  readonly description?: string;
  readonly id?: string;
}

export interface parameterAttribute {
  readonly name?: string;
  readonly value?: string;
}

export interface parameterCollection {
  readonly name?: string;
  readonly parameterList?: readonly parameter[];
}

export interface parameterCollectionReturn {
  readonly metadata?: metadata;
  readonly parameterCollection?: parameterCollection;
}

/** Tablas del padrón. */
export interface Service_ws_sr_padron_a100 {
  readonly dummy: Query<dummy, dummyResponse>;
  readonly getParameterCollectionByName: Query<
    Omit<getParameterCollectionByName, 'cuitRepresentada' | 'sign' | 'token'>,
    getParameterCollectionByNameResponse
  >;
}
