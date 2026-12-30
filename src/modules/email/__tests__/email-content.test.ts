import { describe, expect, it } from 'vitest';

import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import type { InvoicePdfData } from '../../pdf/pdf.types';
import { parseVoucherTextTemplate } from '../../voucher-text/voucher-text-template';
import { buildEmailContent } from '../email-content';

const DATA: InvoicePdfData = {
  cae: '76123456789012',
  caeFechaVencimiento: '20261013',
  cbteDesde: 125,
  cbteFecha: '20261003',
  cbteLetra: 'C',
  cbteTipo: 11,
  concepto: 1,
  emisor: {
    condicionIva: 'Responsable Monotributo',
    cuit: '20123456786',
    domicilioComercial: 'Calle 123, CABA',
    fechaInicioActividades: '20200301',
    iibb: '-',
    razonSocial: 'Ana Gomez',
  },
  importeNetoGravado: 12345.5,
  importeTotal: 12345.5,
  items: [],
  moneda: 'PES',
  puntoVenta: 3,
  receptor: { condicionIva: 'IVA', documentoNro: '30712345671', documentoTipo: 'CUIT', razonSocial: 'Acme SA' },
};

const withReceiver = (receptor: Partial<InvoicePdfData['receptor']>): InvoicePdfData => ({
  ...DATA,
  receptor: { ...DATA.receptor, ...receptor },
});

describe('asunto y cuerpo por defecto', () => {
  const kinds = [
    ...Object.values(VOUCHER_KIND_MAP),
    EXPORT_VOUCHER_KIND,
    EXPORT_CREDIT_NOTE_KIND,
    EXPORT_DEBIT_NOTE_KIND,
  ].map(({ arcaType, displayName }) => [displayName, arcaType] as const);

  it.each(kinds)('%s', (name, cbteTipo) => {
    const { html, subject, text } = buildEmailContent({ ...DATA, cbteTipo }, 'produccion');
    const article = name.startsWith('Recibo') ? 'el' : 'la';

    expect(subject).toBe(`${name} 00003-00000125 de Ana Gomez por $ 12.345,50`);
    expect(text).toContain(`Ana Gomez emitió ${article} ${name.charAt(0).toLowerCase()}${name.slice(1)} con`);
    expect(html).toContain('CAE: 76123456789012');
  });

  it('el cuerpo en texto y en HTML tiene los datos y el CAE', () => {
    const { html, text } = buildEmailContent({ ...DATA, fechaVtoPago: '20261103' }, 'produccion');
    const rows = [
      'Número: 00003-00000125',
      'Fecha: 03/10/2026',
      'CUIT del emisor: 20-12345678-6',
      'Receptor: Acme SA',
      'Total: $ 12.345,50',
      'Vencimiento del pago: 03/11/2026',
      'CAE: 76123456789012',
      'Vencimiento del CAE: 13/10/2026',
    ];

    expect(text).toBe(`Ana Gomez emitió la factura C con estos datos:\n\n${rows.join('\n')}`);
    expect(html).toBe(`<p>Ana Gomez emitió la factura C con estos datos:</p>\n<p>${rows.join('<br>')}</p>`);
  });

  it('en otra moneda, el total va con su código ISO', () => {
    const { subject, text } = buildEmailContent({ ...DATA, cbteTipo: 19, moneda: '060' }, 'produccion');

    expect(subject).toBe('Factura de exportación E 00003-00000125 de Ana Gomez por 12.345,50 EUR');
    expect(text).toContain('Total: 12.345,50 EUR');
  });

  it('en la E el vencimiento es la fecha de pago; sin vencimiento, la fila no va', () => {
    expect(buildEmailContent({ ...DATA, cbteTipo: 19, fechaPago: '20261115' }, 'produccion').text).toContain(
      'Vencimiento del pago: 15/11/2026',
    );
    expect(buildEmailContent(DATA, 'produccion').text).not.toContain('Vencimiento del pago');
  });

  it('en testing, el asunto y el cuerpo llevan [PRUEBA], también los propios', () => {
    const own = buildEmailContent(DATA, 'testing', { body: 'Hola', subject: 'Tu {tipo}' });

    expect(buildEmailContent(DATA, 'testing').subject).toMatch(/^\[PRUEBA\] Factura C /);
    expect(own).toEqual({
      html: '<p>[PRUEBA] Comprobante de testing, sin validez fiscal.</p>\n<p>Hola</p>',
      subject: '[PRUEBA] Tu Factura C',
      text: '[PRUEBA] Comprobante de testing, sin validez fiscal.\n\nHola',
    });
    expect(JSON.stringify(buildEmailContent(DATA, 'produccion'))).not.toContain('PRUEBA');
  });
});

describe('asunto y cuerpo propios', () => {
  const ALL = '{tipo}|{numero}|{emisor}|{cuit}|{receptor}|{total}|{fecha}|{vencimiento}';

  it('cambia todas las variables, en el asunto y en el cuerpo', () => {
    const expected = 'Factura C|00003-00000125|Ana Gomez|20-12345678-6|Acme SA|$ 12.345,50|03/10/2026|03/11/2026';
    const content = buildEmailContent({ ...DATA, fechaVtoPago: '20261103' }, 'produccion', { body: ALL, subject: ALL });

    expect(content).toEqual({ html: `<p>${expected}</p>`, subject: expected, text: expected });
  });

  it('un dato que falta dice qué pasa', () => {
    const subject = '{emisor} a {receptor}, {vencimiento}';
    const data = withReceiver({ razonSocial: '-' });
    const unnamed = { ...data, emisor: { ...data.emisor, razonSocial: '' } };

    expect(buildEmailContent(unnamed, 'produccion', { subject }).subject).toBe(
      '20-12345678-6 a CUIT 30-71234567-1, sin vencimiento',
    );
  });

  it('una variable desconocida es error de entrada y dice cuáles hay', () => {
    const error = expect.objectContaining({
      code: 'INPUT_VALIDATION_ERROR',
      message:
        'La variable "{importe}" no existe. Usá una de estas: {tipo}, {numero}, {emisor}, {cuit}, {receptor}, {total}, {fecha}, {vencimiento}.',
    });

    expect(() => parseVoucherTextTemplate('{total} {importe}', 'El texto')).toThrow(error);
    expect(() => buildEmailContent(DATA, 'produccion', { subject: '{importe}' })).toThrow(error);
    expect(() => buildEmailContent(DATA, 'produccion', { body: '{importe}' })).toThrow(error);
    expect(() => parseVoucherTextTemplate('Tu {tipo} por {total}', 'El texto')).not.toThrow();
  });

  it('los saltos de línea del cuerpo propio quedan, los del asunto no', () => {
    const own = 'Hola:\r\n\r\nTu {tipo}\r\nGracias';
    const { html, subject, text } = buildEmailContent(DATA, 'produccion', { body: own, subject: own });

    expect(text).toBe('Hola:\n\nTu Factura C\nGracias');
    expect(html).toBe('<p>Hola:</p>\n<p>Tu Factura C<br>Gracias</p>');
    expect(subject).toBe('Hola: Tu Factura C Gracias');
  });
});

describe('datos con texto peligroso', () => {
  it('un salto de línea no agrega encabezados al asunto ni filas al cuerpo', () => {
    const data = withReceiver({ razonSocial: 'Acme\r\nBcc: otro@example.com\nCAE: 1' });
    const { subject, text } = buildEmailContent(data, 'produccion', { subject: 'Para {receptor}' });

    expect(subject).toBe('Para Acme Bcc: otro@example.com CAE: 1');
    expect(text).toContain('\nReceptor: Acme Bcc: otro@example.com CAE: 1\n');
  });

  it('el HTML de un dato o del cuerpo propio va escapado', () => {
    const data = withReceiver({ razonSocial: '<img src=x> & Cía' });

    expect(buildEmailContent(data, 'produccion').html).toContain('Receptor: &lt;img src=x&gt; &amp; Cía<br>');
    expect(buildEmailContent(data, 'produccion', { body: '<b>{receptor}</b>' }).html).toBe(
      '<p>&lt;b&gt;&lt;img src=x&gt; &amp; Cía&lt;/b&gt;</p>',
    );
  });

  it('un valor con {total} o $& queda como está', () => {
    const data = withReceiver({ razonSocial: 'Bar {total} $& {importe}' });

    expect(buildEmailContent(data, 'produccion', { subject: '{receptor}' }).subject).toBe('Bar {total} $& {importe}');
    expect(buildEmailContent(data, 'produccion').text).toContain('Receptor: Bar {total} $& {importe}\n');
  });
});
