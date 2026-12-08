import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { first } from '../../../testing/indices';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';

import {
  NOVEMBER_RECORDS,
  storedExportRecord,
  storedRecord,
  storedRecordWithoutName,
} from './fixtures/vat-book-records';
import { loadVatBookRecords, type VatBookLines } from './vat-book.pending';

/*
 * El formato del Libro IVA Digital de ventas (LIBRO_IVA_DIGITAL_VENTAS_CBTE de 266 y _ALICUOTAS de 62), contra los
 * archivos esperados escritos a mano desde el diseño de registro de ARCA (fixtures/LIBRO_IVA_DIGITAL_VENTAS.md).
 */

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));

const EXPECTED_CBTE = fixture('LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt');
const EXPECTED_ALICUOTAS = fixture('LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt');

/** Las líneas de un archivo, sin el CRLF. */
const lines = (file: Buffer) => file.toString('latin1').split('\r\n').slice(0, -1);

/** Un campo de la línea de comprobante, por sus posiciones del diseño (desde 1, inclusive). */
const field = (line: string, from: number, to: number) => line.slice(from - 1, to);

async function linesOf(record: StoredVoucherRecord): Promise<VatBookLines> {
  const { vatBookRecord } = await loadVatBookRecords();
  const result = vatBookRecord(record);

  if (result.kind !== 'lines') {
    throw new Error(`No entró en el libro: ${result.motivo}.`);
  }

  return result;
}

async function reasonFor(record: StoredVoucherRecord): Promise<string> {
  const { vatBookRecord } = await loadVatBookRecords();
  const result = vatBookRecord(record);

  return result.kind === 'unrepresentable' ? result.motivo : 'entró en el libro';
}

describe('los archivos esperados', () => {
  it('están en Latin-1 con CRLF, también al final, y git no los convirtió', () => {
    for (const file of [EXPECTED_CBTE, EXPECTED_ALICUOTAS]) {
      expect(file.subarray(-2).toString('latin1')).toBe('\r\n');
      expect(file.toString('latin1').replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    }

    // "Peña Martínez, José": la ñ es un solo byte (0xF1), no los dos de UTF-8.
    expect(EXPECTED_CBTE.includes(Buffer.from([0x50, 0x65, 0xf1, 0x61]))).toBe(true);
    expect(lines(EXPECTED_CBTE).map((line) => line.length)).toEqual(Array.from({ length: 11 }, () => 266));
    expect(lines(EXPECTED_ALICUOTAS).map((line) => line.length)).toEqual(Array.from({ length: 12 }, () => 62));
  });
});

describe('vatBookFiles: los dos archivos, byte a byte', () => {
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('los comprobantes de noviembre dan exactamente los archivos escritos a mano', async () => {
    const { vatBookFiles } = await loadVatBookRecords();
    const result = vatBookFiles(NOVEMBER_RECORDS);

    if (result.kind !== 'files') {
      throw new Error(`No generó los archivos: ${JSON.stringify(result.noRepresentables)}.`);
    }

    // Línea por línea primero, para que el fallo diga cuál; después byte a byte, con el CRLF y la codificación.
    expect(lines(result.cbte)).toEqual(lines(EXPECTED_CBTE));
    expect(lines(result.alicuotas)).toEqual(lines(EXPECTED_ALICUOTAS));
    expect(result.cbte.equals(EXPECTED_CBTE)).toBe(true);
    expect(result.alicuotas.equals(EXPECTED_ALICUOTAS)).toBe(true);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('avisa los nombres que no se escribieron como están guardados (el € y el cortado)', async () => {
    const { vatBookFiles } = await loadVatBookRecords();
    const result = vatBookFiles(NOVEMBER_RECORDS);

    if (result.kind !== 'files') {
      throw new Error('No generó los archivos.');
    }

    expect(result.avisos).toEqual([
      {
        campo: 'nombre',
        escrito: 'Compañía Industrial y Comercia',
        numero: 104,
        original: 'Compañía Industrial y Comercial del Litoral Sociedad Anónima',
        puntoVenta: 3,
        tipo: 1,
      },
      { campo: 'nombre', escrito: 'Café EUR Norte', numero: 203, original: 'Café € Norte', puntoVenta: 3, tipo: 6 },
    ]);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('con uno que no entra no genera nada y lista todos los que no entran, no solo el primero', async () => {
    const { vatBookFiles } = await loadVatBookRecords();
    const withProblems = [
      ...NOVEMBER_RECORDS,
      storedRecord({ cae: '86000000000012', fecha: '2026-11-29', moneda: 'RUB', numero: 105, tipo: 1 }),
      storedRecordWithoutName({ cae: '86000000000013', fecha: '2026-11-30', numero: 106, tipo: 1 }),
    ];

    expect(vatBookFiles(withProblems)).toEqual({
      kind: 'unrepresentable',
      noRepresentables: [
        { motivo: 'moneda-fuera-de-tabla', numero: 105, puntoVenta: 3, tipo: 1 },
        { motivo: 'sin-nombre', numero: 106, puntoVenta: 3, tipo: 1 },
      ],
    });
  });
});

describe('vatBookRecord: cada campo, en los bordes que los archivos esperados no cubren', () => {
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('usa el IVA guardado, sin recalcularlo (el que autorizó ARCA, con su redondeo)', async () => {
    const result = await linesOf(
      storedRecord({
        alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000, importeCentavos: 211 }],
        ivaCentavos: 211,
        netoCentavos: 1_000,
        numero: 1,
        tipo: 1,
        totalCentavos: 1_211,
      }),
    );

    expect(field(first(result.alicuotas), 48, 62)).toBe('000000000000211');
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('una A con exento y gravado: el exento en el campo 12, solo la alícuota gravada y sin código', async () => {
    const result = await linesOf(
      storedRecord({
        alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
        exentoCentavos: 50_000,
        ivaCentavos: 21_000,
        netoCentavos: 100_000,
        numero: 1,
        tipo: 1,
        totalCentavos: 171_000,
      }),
    );

    expect(field(result.cbte, 154, 168)).toBe('000000000050000');
    expect(field(result.cbte, 242, 243)).toBe('1 ');
    expect(result.alicuotas).toHaveLength(1);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('una A solo con no gravado lleva el código N y una alícuota 0003 en cero', async () => {
    const result = await linesOf(
      storedRecord({
        alicuotasIva: [],
        ivaCentavos: 0,
        netoCentavos: 0,
        noGravadoCentavos: 80_000,
        numero: 1,
        tipo: 1,
        totalCentavos: 80_000,
      }),
    );
    const zero = '000000000000000';

    expect(field(result.cbte, 124, 138)).toBe('000000000080000');
    expect(field(result.cbte, 242, 243)).toBe('1N');
    // Tipo, punto de venta, número, neto, alícuota 0 % e impuesto.
    expect(result.alicuotas).toEqual([['001', '00003', '00000000000000000001', zero, '0003', zero].join('')]);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('con documento 99 escribe CONSUMIDOR FINAL aunque haya un nombre guardado', async () => {
    const result = await linesOf(
      storedRecord({
        numero: 1,
        receptorNombre: 'Juan',
        receptorNumeroDocumento: '0',
        receptorTipoDocumento: 99,
        tipo: 6,
      }),
    );

    expect(field(result.cbte, 79, 108)).toBe('CONSUMIDOR FINAL              ');
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('en pesos sin cotización guardada, el tipo de cambio es 0001000000', async () => {
    const withoutRate = { ...storedRecord({ numero: 1, tipo: 1 }) };
    delete withoutRate.cotizacion;
    const result = await linesOf(withoutRate);

    expect(field(result.cbte, 229, 241)).toBe('PES0001000000');
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('una moneda numérica de WSFE va con sus tres dígitos (060, euros)', async () => {
    // [S] del diseño: la tabla del Libro dice 60; se supone la misma tabla con ceros a la izquierda.
    const result = await linesOf(storedRecord({ cotizacion: '1650.250000', moneda: '060', numero: 1, tipo: 1 }));

    expect(field(result.cbte, 229, 241)).toBe('0601650250000');
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('la nota de crédito E va con su tipo 021, el código X y en positivo', async () => {
    const result = await linesOf(storedExportRecord({ numero: 3, tipo: 21, totalCentavos: 50_000 }));

    expect(field(result.cbte, 9, 11)).toBe('021');
    expect(field(result.cbte, 109, 123)).toBe('000000000050000');
    expect(field(result.cbte, 243, 243)).toBe('X');
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('el número de comprobante usa los 20 dígitos, también el más alto de ARCA', async () => {
    const result = await linesOf(storedRecord({ numero: 99_999_999, puntoVenta: 9997, tipo: 1 }));

    // Punto de venta, número y número hasta.
    expect(field(result.cbte, 12, 56)).toBe(['09997', '00000000000099999999', '00000000000099999999'].join(''));
  });
});

describe('vatBookRecord: lo que no entra se dice, no se corrige', () => {
  const cases: readonly [string, StoredVoucherRecord, string][] = [
    ['sin el detalle completo', storedRecord({ detalleCompleto: false }), 'sin-detalle'],
    ['sin nombre y con CUIT', storedRecordWithoutName({}), 'sin-nombre'],
    ['una E sin CUIT del país', storedExportRecord({ receptorCuitPais: undefined }), 'sin-cuit-pais'],
    ['en rublos, que no están en la tabla del Libro', storedRecord({ moneda: 'RUB' }), 'moneda-fuera-de-tabla'],
    [
      'con tributos',
      storedRecord({
        totalCentavos: 1_245_000,
        tributos: [{ importeCentavos: 35_000, tributoId: 2 }],
        tributosCentavos: 35_000,
      }),
      'con-tributos',
    ],
    ['con un total que no es la suma de sus partes', storedRecord({ totalCentavos: 1_210_001 }), 'total-no-cuadra'],
    ['en el punto de venta 9998', storedRecord({ puntoVenta: 9998 }), 'punto-de-venta-fuera-de-rango'],
    [
      'con una cotización de 10000',
      storedRecord({ cotizacion: '10000.000000', moneda: 'DOL' }),
      'cotizacion-fuera-de-rango',
    ],
    [
      'con un importe de 14 enteros',
      storedRecord({
        alicuotasIva: [{ alicuotaId: 3, baseCentavos: 0, importeCentavos: 0 }],
        exentoCentavos: 1_000_000_000_000_000,
        ivaCentavos: 0,
        netoCentavos: 0,
        totalCentavos: 1_000_000_000_000_000,
      }),
      'importe-fuera-de-rango',
    ],
    [
      'una Factura C',
      storedRecord({ alicuotasIva: [], ivaCentavos: 0, netoCentavos: 1_210_000, tipo: 11 }),
      'tipo-no-incluido',
    ],
    [
      'una FCE C',
      storedRecord({ alicuotasIva: [], ivaCentavos: 0, netoCentavos: 1_210_000, tipo: 211 }),
      'tipo-no-incluido',
    ],
  ];

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails.each(cases)('%s', async (_name, record, reason) => {
    expect(await reasonFor(record)).toBe(reason);
  });
});
