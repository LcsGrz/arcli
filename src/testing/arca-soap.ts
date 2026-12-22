/** El XML de WSFE y WSFEX que lee y escribe el ARCA falso (arca-server.ts, arca-ledger.ts). */

export const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Un valor como XML: una lista repite su elemento y lo que no esta no va. */
function toXml(tag: string, value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }

  if (Array.isArray(value)) {
    return value.map((item) => toXml(tag, item)).join('');
  }

  return `<${tag}>${typeof value === 'object' ? fieldsToXml(value) : escapeXml(String(value as number | string))}</${tag}>`;
}

export const fieldsToXml = (fields: object): string =>
  Object.entries(fields)
    .map(([tag, value]) => toXml(tag, value))
    .join('');

export const FEX_OK = '<FEXErr><ErrCode>0</ErrCode><ErrMsg>OK</ErrMsg></FEXErr>';

export const readTag = (xml: string, tag: string): string =>
  new RegExp(`<(?:\\w+:)?${tag}>([^<]*)<`).exec(xml)?.[1] ?? '';

/** El contenido de un elemento, sin prefijos ni atributos. */
const readInner = (xml: string, tag: string): string =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml.replace(/<(\/?)(?:\w+:)?(\w+)[^>]*>/g, '<$1$2>'))?.[1] ?? '';

/** Lo que se mando a emitir, como lo devuelve la consulta de su numero. */
export const SENT_VOUCHERS: ReadonlyMap<string, (xml: string) => string> = new Map([
  [
    'FECAESolicitar',
    (xml) =>
      `${readInner(xml, 'FECAEDetRequest')}<Resultado>A</Resultado><CodAutorizacion>75123456789012</CodAutorizacion><EmisionTipo>CAE</EmisionTipo><FchVto>20991231</FchVto><PtoVta>${readTag(xml, 'PtoVta')}</PtoVta><CbteTipo>${readTag(xml, 'CbteTipo')}</CbteTipo>`,
  ],
  [
    'FEXAuthorize',
    (xml) =>
      `${readInner(xml, 'Cmp').replace(/(<\/?)Cbte_Tipo>/g, '$1Cbte_tipo>')}<Resultado>A</Resultado><Cae>75123456789012</Cae><Fch_venc_Cae>20991231</Fch_venc_Cae>`,
  ],
]);

/** Las consultas de un numero: la operacion que lo emite, donde va el numero y como se contesta. */
export const VOUCHER_QUERIES = new Map(
  Object.entries({
    FECompConsultar: {
      answer: (voucher: string) => `<FECompConsultarResult><ResultGet>${voucher}</ResultGet></FECompConsultarResult>`,
      emission: 'FECAESolicitar',
      number: 'CbteNro',
    },
    FEXGetCMP: {
      answer: (voucher: string) =>
        `<FEXGetCMPResult><FEXResultGet>${voucher}</FEXResultGet>${FEX_OK}</FEXGetCMPResult>`,
      emission: 'FEXAuthorize',
      number: 'Cbte_nro',
    },
  }),
);
