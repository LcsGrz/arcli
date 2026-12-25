export type { ArcaErrorCode, ArcaFault } from './transport/errors.js';
export { ArcaError } from './transport/errors.js';
export type { SoapEndpoint, SoapQuery, SoapRequest, SoapWrite } from './transport/soap.js';
export { callSoap } from './transport/soap.js';
export type { XmlElement } from './transport/xml-reader.js';
export { parseXml } from './transport/xml-reader.js';
export type { XmlNode } from './transport/xml-writer.js';
