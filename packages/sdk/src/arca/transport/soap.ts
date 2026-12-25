import type { Agent } from 'node:https';

import { ArcaError, type ArcaFault, isNotAuthorizedCuit } from './errors.js';
import { type HttpAnswer, postXml } from './http.js';
import { inlineAttachments } from './multipart.js';
import { parseXml, type XmlElement } from './xml-reader.js';
import { writeXml, type XmlNode } from './xml-writer.js';

export interface SoapEndpoint {
  /** `1.1` es la de los servicios en Java, como el padrón; los .NET aceptan las dos. */
  readonly soapVersion: '1.1' | '1.2';
  readonly url: string;
  /** Solo para `servicios1.afip.gov.ar`, donde viven los servicios de facturación en producción. */
  readonly withoutDhe?: boolean;
}

interface SoapCall {
  /** El `soapAction` del WSDL. */
  readonly action: string;
  readonly agent?: Agent;
  /** El elemento del pedido, con su `xmlns`. Falta si el WSDL no declara ninguno, como el `dummy` de wsfecred. */
  readonly body?: XmlNode;
  readonly endpoint: SoapEndpoint;
  /** La hora de ARCA, también si contestó con un error. */
  readonly onServerDate?: (date: Date) => void;
  readonly timeoutMs?: number;
}

/** Solo lee: se puede cancelar. */
export interface SoapQuery extends SoapCall {
  readonly kind: 'query';
  readonly signal?: AbortSignal;
}

/**
 * Emite, informa o acepta algo en ARCA. No admite `signal`: cortarla no la deshace, y deja sin saber si ARCA la tomó.
 * Al vencer el plazo se deja de esperar, y el error lo dice en `enviado`.
 */
export interface SoapWrite extends SoapCall {
  readonly kind: 'write';
  readonly signal?: never;
}

export type SoapRequest = SoapQuery | SoapWrite;

const TIMEOUT_MS = { query: 30_000, write: 120_000 } as const;
/** `setTimeout` toma como 1 ms lo que pasa de esto. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const ENVELOPE = {
  '1.1': 'http://schemas.xmlsoap.org/soap/envelope/',
  '1.2': 'http://www.w3.org/2003/05/soap-envelope',
} as const;

function headersOf({ action, endpoint }: SoapRequest): Record<string, string> {
  return endpoint.soapVersion === '1.1'
    ? { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${action}"` }
    : { 'Content-Type': `application/soap+xml; charset=utf-8; action="${action}"` };
}

function child(element: XmlElement | undefined, ...path: readonly string[]): XmlElement | undefined {
  return path.reduce<XmlElement | undefined>(
    (current, name) => current?.children.find((candidate) => candidate.name === name),
    element,
  );
}

/** SOAP 1.1 dice `faultcode` y `faultstring`; 1.2, `Code/Value` y `Reason/Text`. */
function readFault(fault: XmlElement): ArcaFault {
  const code = child(fault, 'faultcode') ?? child(fault, 'Code', 'Subcode', 'Value') ?? child(fault, 'Code', 'Value');
  const message = child(fault, 'faultstring') ?? child(fault, 'Reason', 'Text');

  return { codigo: code?.text.trim() ?? '', mensaje: message?.text.trim() ?? '' };
}

function readAnswer({ attachments, body, status }: HttpAnswer): XmlElement {
  const unreadable = (mensaje: string, causa?: unknown): ArcaError =>
    new ArcaError('RESPUESTA_ILEGIBLE', `${mensaje} (HTTP ${status}).`, { causa, enviado: true, estadoHttp: status });
  let envelope: XmlElement;

  try {
    envelope = inlineAttachments(parseXml(body), attachments);
  } catch (error) {
    throw unreadable('ARCA contestó algo que no se puede leer', error);
  }

  const content = envelope.name === 'Envelope' ? child(envelope, 'Body')?.children[0] : undefined;

  if (content?.name === 'Fault') {
    const falla = readFault(content);

    throw new ArcaError(
      isNotAuthorizedCuit(falla.mensaje) ? 'CUIT_NO_AUTORIZADO' : 'ERROR_SOAP',
      `ARCA contestó con un error: ${falla.mensaje || falla.codigo || 'sin detalle'}`,
      { enviado: true, estadoHttp: status, falla },
    );
  }

  if (!content || status < 200 || status > 299) {
    throw unreadable('ARCA contestó algo que no es la respuesta de un servicio');
  }

  return content;
}

/** Manda un pedido y devuelve el elemento de la respuesta. Lo que salga mal es un `ArcaError`. Nunca reintenta. */
export async function callSoap(request: SoapRequest): Promise<XmlElement> {
  const { action, agent, body, endpoint, kind, signal, timeoutMs = TIMEOUT_MS[kind] } = request;
  const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });

  // Los tipos ya lo impiden; esto es para quien llama desde JavaScript.
  if (kind === 'write' && signal !== undefined) {
    throw invalid('Este pedido no se puede cancelar: ARCA podría procesarlo igual.');
  }

  if (!(timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS)) {
    throw invalid('El plazo tiene que ser un número de milisegundos mayor que cero.');
  }

  if (/["\r\n]/.test(action)) {
    throw invalid('La acción del pedido tiene un carácter que no se puede mandar.');
  }

  const envelope = writeXml({
    attributes: { 'xmlns:soap': ENVELOPE[endpoint.soapVersion] },
    children: [{ children: body ? [body] : [], name: 'soap:Body' }],
    name: 'soap:Envelope',
  });

  const answer = await postXml({
    agent,
    body: `<?xml version="1.0" encoding="utf-8"?>${envelope}`,
    headers: headersOf(request),
    signal,
    timeoutMs,
    url: endpoint.url,
    withoutDhe: endpoint.withoutDhe ?? false,
  });
  const serverDate = new Date(answer.date ?? Number.NaN);

  if (!Number.isNaN(serverDate.getTime())) {
    request.onServerDate?.(serverDate);
  }

  return readAnswer(answer);
}
