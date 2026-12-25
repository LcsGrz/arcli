// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Adjuntos {
  readonly adjunto?: readonly adjunto[];
}

export interface AuthRequest {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface Comunicacion {
  readonly idComunicacion: number;
  readonly cuitDestinatario: number;
  readonly fechaPublicacion: string;
  readonly fechaVencimiento?: string;
  readonly sistemaPublicador: number;
  readonly sistemaPublicadorDesc: string;
  readonly estado: number;
  readonly estadoDesc: string;
  readonly asunto: string;
  readonly prioridad: number;
  readonly tieneAdjunto: boolean;
  readonly referencia1?: string;
  readonly referencia2?: string;
  readonly mensaje: string;
  readonly tiempoDeVida: number;
  readonly adjuntos: Adjuntos;
}

export interface ComunicacionSimplificada {
  readonly idComunicacion: number;
  readonly cuitDestinatario: number;
  readonly fechaPublicacion: string;
  readonly fechaVencimiento?: string;
  readonly sistemaPublicador: number;
  readonly sistemaPublicadorDesc: string;
  readonly estado: number;
  readonly estadoDesc: string;
  readonly asunto: string;
  readonly prioridad: number;
  readonly tieneAdjunto: boolean;
  readonly referencia1?: string;
  readonly referencia2?: string;
}

export interface DummyResult {
  readonly dbserver: string;
  readonly appserver: string;
  readonly authserver: string;
}

export interface Estado {
  readonly id: number;
  readonly descripcion: string;
}

export interface Estados {
  readonly Estado?: readonly Estado[];
}

export interface Filter {
  readonly estado?: number;
  readonly fechaDesde: string | null;
  readonly fechaHasta?: string;
  readonly comunicacionIdDesde?: number;
  readonly comunicacionIdHasta?: number;
  readonly tieneAdjunto?: boolean;
  readonly sistemaPublicadorId?: number;
  readonly pagina?: number;
  readonly resultadosPorPagina?: number;
  readonly referencia1?: string;
  readonly referencia2?: string;
}

export interface Items {
  readonly ComunicacionSimplificada?: readonly ComunicacionSimplificada[];
}

export interface RequestConsultarComunicaciones {
  readonly authRequest: AuthRequest;
  readonly filter: Filter;
}

export interface RequestConsultarEstados {
  readonly authRequest: AuthRequest;
}

export interface RequestConsultarSistemasPublicadores {
  readonly authRequest: AuthRequest;
  readonly idSistemaPublicador?: number;
}

export interface RequestConsumirComunicacion {
  readonly authRequest: AuthRequest;
  readonly idComunicacion: number;
  readonly incluirAdjuntos?: boolean;
}

export interface RespuestaPaginada {
  readonly pagina: number;
  readonly totalPaginas: number;
  readonly itemsPorPagina: number;
  readonly totalItems: number;
  readonly items: Items;
}

export interface Sistema {
  readonly id: number;
  readonly descripcion: string;
  readonly certCNs?: string;
  readonly subservicios?: Subservicios;
}

export interface SistemasPublicadores {
  readonly Sistema?: readonly Sistema[];
}

export interface Subservicio {
  readonly nombre: string;
  readonly descripcion: string;
}

export interface Subservicios {
  readonly Subservicio?: readonly Subservicio[];
}

export interface adjunto {
  readonly filename: string;
  readonly content?: string;
  readonly compressed?: boolean;
  readonly signed?: boolean;
  readonly encrypted?: boolean;
  readonly processed?: boolean;
  readonly public?: boolean;
  readonly md5?: string;
  readonly contentSize: number;
}

export interface consultarComunicacionesResponse {
  readonly RespuestaPaginada?: RespuestaPaginada;
}

export interface consultarEstadosResponse {
  readonly Estados?: Estados;
}

export interface consultarSistemasPublicadoresResponse {
  readonly Sistemas?: SistemasPublicadores;
}

export interface consumirComunicacionResponse {
  readonly Comunicacion?: Comunicacion;
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly DummyResult?: DummyResult;
}

/** Comunicaciones del Domicilio Fiscal Electrónico. */
export interface Service_veconsumerws {
  readonly consultarComunicaciones: Query<
    Omit<RequestConsultarComunicaciones, 'authRequest'>,
    consultarComunicacionesResponse
  >;
  readonly consultarSistemasPublicadores: Query<
    Omit<RequestConsultarSistemasPublicadores, 'authRequest'>,
    consultarSistemasPublicadoresResponse
  >;
  readonly dummy: Query<dummy, dummyResponse>;
  /** Leer una comunicación equivale a notificarse: ARCA la da por leída y la notificación queda perfeccionada ese día, o el hábil siguiente (RG 4280, art. 7). Puede hacer correr plazos legales. `consultarComunicaciones` las lista sin abrirlas; sin abrir, quedan notificadas el lunes siguiente a la publicación. */
  readonly consumirComunicacion: Write<Omit<RequestConsumirComunicacion, 'authRequest'>, consumirComunicacionResponse>;
  readonly consultarEstados: Query<Readonly<Record<string, never>>, consultarEstadosResponse>;
}
