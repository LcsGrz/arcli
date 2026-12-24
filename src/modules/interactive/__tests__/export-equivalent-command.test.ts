import { describe, expect, it } from 'vitest';

import { EXPORT_CREDIT_NOTE_KIND } from '../../catalog/export-kinds';
import { buildExportEquivalentCommand } from '../export-equivalent-command';

describe('buildExportEquivalentCommand', () => {
  it('incluye los opcionales de la factura E con los flags del CLI', () => {
    const command = buildExportEquivalentCommand(
      {
        amount: 1500,
        clientAddress: '123 Main St',
        clientCountryCuit: 55000002126,
        clientName: 'ACME LLC',
        commercialObservations: 'Pago a 30 días',
        currencyCode: 'DOL',
        destinationCountry: 'ESTADOS UNIDOS',
        emit: false,
        exchangeRate: 1174.605,
        exportType: 1,
        incoterm: 'FOB',
        incotermDescription: 'Free on board',
        items: [
          { description: 'Bienes varios', quantity: 2, unit: 1, unitPrice: 500 },
          { code: 'A1', description: 'Flete', quantity: 1, unit: 7, unitPrice: 500 },
        ],
        language: 2,
        observations: 'Pedido 42',
      },
      { activity: 620100, environment: 'testing', platform: 'linux' },
    );

    expect(command).toBe(
      "arcli fe --receptor-nombre 'ACME LLC' --receptor-domicilio '123 Main St' --pais-destino 'ESTADOS UNIDOS' --cuit-pais 55000002126 --tipo-expo 1 --actividad 620100 --item 'Bienes varios|2|500|1' --item 'A1|Flete|1|500|7' --moneda DOL --cm 1174,605 --incoterm FOB --incoterms-desc 'Free on board' --idioma 2 --observaciones 'Pedido 42' --obs-comerciales 'Pago a 30 días' --testing --emitir",
    );
  });

  it('en una nota sobre otra nota E agrega --ac y omite la unidad por defecto del ítem', () => {
    const command = buildExportEquivalentCommand(
      {
        amount: 100,
        associatedVoucher: { number: 3, pointOfSale: 4, shortcut: 'nde' },
        emit: false,
        items: [{ description: 'Ajuste', quantity: 1, unitPrice: 100 }],
        voucherKind: EXPORT_CREDIT_NOTE_KIND,
      },
      { environment: 'produccion', platform: 'linux' },
    );

    expect(command).toBe("arcli nce --ar 3 --apv 4 --ac nde --item 'Ajuste|1|100' --produccion --emitir");
  });

  it('lleva los destinatarios y el asunto del email', () => {
    const command = buildExportEquivalentCommand(
      { amount: 100, email: ['a@ficticia.test', 'b@ficticia.test'], emailSubject: 'Invoice 12', emit: true, pdf: true },
      { environment: 'testing', platform: 'linux' },
    );

    expect(command).toContain("--email 'a@ficticia.test,b@ficticia.test'");
    expect(command).toContain("--asunto 'Invoice 12'");
  });

  it('lleva --pv solo si el punto de venta se eligió en el asistente', () => {
    const base = { amount: 100, emit: false } as const;

    expect(
      buildExportEquivalentCommand({ ...base, pointOfSale: 7 }, { environment: 'testing', platform: 'linux' }),
    ).toBe("arcli fe --pv 7 --item 'Según detalle|1|100' --testing --emitir");
    expect(buildExportEquivalentCommand(base, { environment: 'testing', platform: 'linux' })).not.toContain('--pv');
  });

  it('nombre y domicilio con --receptor-nombre y --receptor-domicilio, no con los flags deprecados', () => {
    const command = buildExportEquivalentCommand(
      { amount: 100, clientAddress: '123 Main St', clientName: 'ACME LLC', emit: false },
      { environment: 'testing', platform: 'linux' },
    );

    // `--cliente` con un nombre está deprecado y, si coincide con un alias, factura a ese cliente guardado.
    expect(command).toBe(
      "arcli fe --receptor-nombre 'ACME LLC' --receptor-domicilio '123 Main St' --item 'Según detalle|1|100' --testing --emitir",
    );
  });

  it('no sugiere --monto, deprecado en la E: la forma rápida va como un --item con su descripción', () => {
    const command = buildExportEquivalentCommand(
      { amount: 1500.5, description: 'Consultoría', emit: false },
      { environment: 'testing', platform: 'linux' },
    );

    expect(command).toBe("arcli fe --item 'Consultoría|1|1500,50' --testing --emitir");
    expect(command).not.toMatch(/ -m |--monto|--descripcion/);
  });

  it('con ítems tampoco lleva --monto ni --descripcion: el total es su suma', () => {
    const command = buildExportEquivalentCommand(
      {
        amount: 300,
        description: 'No se usa',
        emit: false,
        items: [
          { description: 'Uno', quantity: 1, unitPrice: 100 },
          { description: 'Dos', quantity: 2, unitPrice: 100 },
        ],
      },
      { environment: 'testing', platform: 'linux' },
    );

    expect(command).toBe("arcli fe --item 'Uno|1|100' --item 'Dos|2|100' --testing --emitir");
  });
});
