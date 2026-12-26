import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { readBillingSpreadsheet, spreadsheetTemplate } from '../billing.spreadsheet';

/** La planilla de `--cargar`: cada fila como un comprobante del JSON, o su error con la columna. Datos inventados. */

const NOW = new Date('2026-11-18T15:00:00.000Z');
const HEADER = 'Cliente;Monto;Ítem;Cantidad;Descripción;Concepto;Fecha;Servicio desde;Servicio hasta;Vencimiento;Email';

const bytes = (text: string) => new TextEncoder().encode(text);
const read = (...lines: readonly string[]) => readBillingSpreadsheet(bytes(lines.join('\r\n')), NOW);
/** Cada fila con su comprobante o con el texto de su error. */
const rowsOf = (...lines: readonly string[]) => {
  const { rows, source } = read(...lines);

  return source.map((voucher, index) => [rows[index], voucher instanceof AppError ? voucher.message : voucher]);
};
/** El error de una fila que tiene solo esas celdas. */
const problemOf = (cells: Readonly<Record<string, string>>) =>
  rowsOf(Object.keys(cells).join(';'), Object.values(cells).join(';'))[0]?.[1];
/** Un texto con la codificación de Excel en Windows: las letras de estos tests valen lo mismo que en Unicode. */
const windows1252 = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

describe('una fila como un comprobante del JSON', () => {
  it('con todas las columnas, en el JSON de siempre', () => {
    expect(
      rowsOf(
        HEADER,
        '20-12345678-6;"$ 1.500,50";;;Diseño;Productos y servicios;18/11/2026;01/10/2026;31/10/2026;+10;"ana@ejemplo.com, leo@ejemplo.com"',
        '12.345.678;1500;;;;;;;;;',
        'Consumidor Final;1;;;;;;;;;',
        'acme;;remera;1,5;;;;;;;',
      ),
    ).toEqual([
      [
        2,
        {
          concepto: 'productos-servicios',
          descripcion: 'Diseño',
          email: 'ana@ejemplo.com, leo@ejemplo.com',
          fechaComprobante: '18/11/2026',
          montoTotal: 1500.5,
          numeroDocumento: 20123456786,
          servicioDesde: '01/10/2026',
          servicioHasta: '31/10/2026',
          tipoDocumento: 'cuit',
          vencimientoPago: '+10',
        },
      ],
      [3, { montoTotal: 1500, numeroDocumento: 12345678, tipoDocumento: 'dni' }],
      [4, { montoTotal: 1, tipoDocumento: 'consumidor-final' }],
      [5, { cliente: 'acme', items: [{ cantidad: 1.5, item: 'remera' }] }],
    ]);
  });

  it('separada por coma, con las columnas en otro orden, sin tildes ni mayúsculas, y con una de más', () => {
    const { ignoredColumns, source } = read(
      'monto,Notas,DESCRIPCION, cliente ,Interno',
      '"1.500,50",paga en mano,"Taza, plato",acme,',
    );

    expect(source).toEqual([{ cliente: 'acme', descripcion: 'Taza, plato', montoTotal: 1500.5 }]);
    // La vacía no se avisa: no hay nada que se pierda.
    expect(ignoredColumns).toEqual(['"Notas"']);
  });

  it.each([
    ['UTF-8 con BOM', bytes('\uFEFFCliente;Monto;Descripción\r\nacme;10;Diseño')],
    ['la de Excel en Windows', windows1252('Cliente;Monto;Descripción\r\nacme;10;Diseño')],
  ])('con la codificación %s', (_name, content) => {
    expect(readBillingSpreadsheet(content, NOW).source).toEqual([
      { cliente: 'acme', descripcion: 'Diseño', montoTotal: 10 },
    ]);
  });

  it('las filas vacías no cuentan y las demás llevan el número que se ve en la planilla', () => {
    expect(rowsOf('Cliente;Monto', 'acme;1', ';', '', 'acme;2', ';', ';', '')).toEqual([
      [2, { cliente: 'acme', montoTotal: 1 }],
      [5, { cliente: 'acme', montoTotal: 2 }],
    ]);
  });
});

describe('los errores de una fila', () => {
  it('salen todos juntos, cada uno con su columna y en el orden de la planilla', () => {
    expect(problemOf({ Cliente: '', Fecha: '31/02/2026', Monto: '1500.50' })).toMatch(
      /^columna "Cliente": está vacía.*columna "Monto": "1500\.50" no es válido: usá coma para los decimales\. columna "Fecha": La fecha "31\/02\/2026" no es válida/,
    );
  });

  it.each([
    ['2,03334E+10', 'columna "Cliente": Excel cambió el número a "2,03334E+10" y se perdieron dígitos'],
    ['2.03334E+10', 'Escribilo con guiones (20-12345678-6): así Excel no lo cambia.'],
    ['2012345678', 'columna "Cliente": el CUIT "2012345678" no es válido: debe tener 11 dígitos'],
    ['2012345678', 'Si Excel le sacó dígitos, completalo.'],
    ['20-12345678-9', 'el dígito verificador no coincide'],
    ['1234', 'el DNI "1234" no es válido'],
  ])('el cliente %s', (client, expected) => {
    expect(problemOf({ Cliente: client, Monto: '10' })).toContain(expected);
  });

  it.each([
    [{ Monto: 'mil' }, 'columna "Monto": "mil" no es válido'],
    [{ Monto: '' }, 'columna "Monto": está vacía'],
    [{ Cantidad: '1', Monto: '10', Ítem: 'remera' }, 'columna "Monto": no va junto con "Ítem"'],
    [{ Cantidad: '', Ítem: 'remera' }, 'columna "Cantidad": está vacía'],
    [{ Cantidad: '2', Monto: '10' }, 'columna "Cantidad": va con un ítem guardado'],
    [{ Monto: '10', Vencimiento: '10-ene' }, 'La fecha "10-ene" no es válida: escribila con el año, como 15/12/2026.'],
    [{ Monto: '10', Vencimiento: '+1000' }, 'La fecha "+1000" está demasiado lejos: `+N` y `-N` van hasta 999 días.'],
    // Lo que deja Excel de un `+10`.
    [{ Monto: '10', Vencimiento: '10' }, 'La fecha "10" no es válida: escribila con el año, como 15/12/2026.'],
    [{ Monto: '10', 'Servicio desde': '2026-11-01' }, 'columna "Servicio desde": La fecha "2026-11-01" no es válida'],
    [{ Concepto: 'asesoría', Monto: '10' }, 'columna "Concepto": "asesoría" no es un concepto'],
    [{ Email: 'ana', Monto: '10' }, 'columna "Email": "ana" no es un email válido'],
  ])('%j', (cells, expected) => {
    expect(problemOf({ Cliente: 'acme', ...cells })).toContain(expected);
  });

  it('un monto con coma sin comillas, en una separada por coma', () => {
    expect(rowsOf('Cliente,Monto,Descripción', 'acme,1500,50,Diseño')).toEqual([
      [2, expect.stringContaining('tiene 4 celdas y la planilla, 3 columnas')],
    ]);
  });

  it('una celda de dos renglones: las filas de abajo ya no son las que se ven, y no se leen', () => {
    expect(rowsOf('Cliente;Monto;Descripción', 'acme;1;"El ""Sol"""', 'acme;1;"Diseño', 'y web"', 'acme;x;')).toEqual([
      [2, { cliente: 'acme', descripcion: 'El "Sol"', montoTotal: 1 }],
      [3, 'columna "Descripción": tiene un salto de línea. Escribilo en un solo renglón.'],
    ]);
  });
});

describe('una planilla que no se puede usar', () => {
  it.each([
    ['vacía', '', 'La planilla está vacía.'],
    ['con los títulos solos', HEADER, 'La planilla no tiene ninguna factura'],
    ['sin Cliente', 'Monto\r\n10', 'le falta la columna "Cliente"'],
    ['sin Monto ni Ítem', 'Cliente\r\nacme', 'le falta la columna "Monto"'],
    ['con un título mal escrito', 'Cliente;Monto;Vencimento\r\nacme;1;2', '"Vencimento": ¿es "Vencimiento"?'],
    ['con una columna repetida', 'Cliente;Monto;monto\r\nacme;1;2', 'dos columnas "Monto"'],
    ['que es un Excel', 'PK\u0003\u0004...', 'Es un Excel'],
  ])('%s', (_name, content, expected) => {
    expect(() => read(content)).toThrow(expected);
  });
});

describe('una columna que la planilla no maneja', () => {
  it.each([
    ['Moneda', '--moneda'],
    ['COTIZACIÓN', '--cotizacion-moneda'],
    ['Alícuota IVA', '--alicuota'],
    ['Importe exento', '--exento'],
    ['No gravado', '--nogravado'],
    ['Pto. Vta.', '--punto-venta'],
    ['Condición frente al IVA', '--iva-receptor'],
    ['Condición de venta', '--condicion-venta'],
    ['Tipo', 'arcli fa'],
    ['Comprobante asociado', 'JSON'],
  ])('"%s", con algo escrito, es error y dice cómo hacerlo', (title, howTo) => {
    const load = (cell: string) => () => read(`Cliente;Monto;${title}`, `acme;1;${cell}`);

    expect(load('x')).toThrow(`La planilla no lleva una columna "${title}".`);
    expect(load('x')).toThrow(howTo);
    expect(load('')).not.toThrow();
  });

  it('una sin nada que ver no frena, y sin título se nombra por su número', () => {
    expect(read('Cliente;Monto;Tipo de trabajo;', 'acme;1;web;x').ignoredColumns).toEqual([
      '"Tipo de trabajo"',
      '4, sin título,',
    ]);
  });
});

describe('la planilla modelo', () => {
  it('trae las columnas y una fila de ejemplo, que sin tocar es un error y no una factura', () => {
    const template = spreadsheetTemplate(NOW);

    expect(template).toBe(
      `\uFEFF${HEADER}\r\nEJEMPLO: 20-12345678-6;15000,50;;;Diseño de logo;Servicios;18/11/2026;01/10/2026;31/10/2026;28/11/2026;ana@ejemplo.com\r\n`,
    );
    expect(rowsOf(template)).toEqual([[2, 'es la fila de ejemplo. Borrala, o completala con tus datos.']]);
  });

  it('con el cliente de verdad en lugar del de ejemplo, se lee entera', () => {
    expect(rowsOf(spreadsheetTemplate(NOW).replace('EJEMPLO: ', ''))[0]?.[1]).toMatchObject({
      montoTotal: 15000.5,
      numeroDocumento: 20123456786,
    });
  });
});
