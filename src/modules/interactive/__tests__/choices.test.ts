import { describe, expect, it } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../billing/voucher-kind-map';
import {
  associableNoteChoices,
  availableChoice,
  choiceName,
  conceptChoices,
  currencyChoices,
  exportCurrencyChoices,
  exportCurrencyName,
  exportInvoiceChoice,
  exportNoteChoices,
  fileVoucherKindGroups,
  initialVoucherKind,
  invoiceKindChoices,
  ivaConditionChoices,
  noteKindChoices,
  receiverChoices,
  reciboChoices,
} from '../choices';

describe('exportCurrencyChoices (ARQ-22)', () => {
  const values = (...codes: string[]) => exportCurrencyChoices(codes.map((code) => ({ code }))).map((c) => c.value);

  it('los dólares primero, pesos siempre, y el resto en el orden de A, B y C si está en la tabla', () => {
    expect(values('012', '060', 'PES', 'DOL')).toEqual(['DOL', 'PES', '060', '012']);
    expect(values('DOL')).toEqual(['DOL', 'PES']);
  });

  it('sin tabla, dólares y pesos', () => {
    expect(values()).toEqual(['DOL', 'PES']);
  });

  it('una tabla sin DOL no ofrece dólares', () => {
    expect(values('060')).toEqual(['PES', '060']);
  });

  it('la tabla se compara sin mayúsculas ni espacios', () => {
    expect(values(' dol ', 'nzd')).toEqual(['DOL', 'PES', 'NZD']);
  });

  it('las que A, B y C no ofrecen (numéricas o desconocidas) no están', () => {
    expect(values('DOL', '002', '049', 'ZZZ')).toEqual(['DOL', 'PES']);
  });
});

describe('availableChoice', () => {
  const choices = ivaConditionChoices('a');

  it('devuelve la primera candidata que esta entre las opciones', () => {
    expect(availableChoice(choices, 'responsable-monotributo', 'responsable-inscripto')).toBe(
      'responsable-monotributo',
    );
  });

  it('una respuesta recordada que ya no esta cae en la siguiente, por ejemplo la de la config', () => {
    expect(availableChoice(choices, 'consumidor-final', undefined, 'responsable-inscripto')).toBe(
      'responsable-inscripto',
    );
  });

  it('sin ninguna que este, undefined: la lista arranca en la primera opcion', () => {
    expect(availableChoice(choices, 'consumidor-final', undefined)).toBeUndefined();
  });
});

describe('exportCurrencyName (TUI-29 PR 3)', () => {
  it('la moneda como la nombra su lista, con el código de ARCA o el ISO', () => {
    expect(exportCurrencyName('DOL')).toBe('Dólares estadounidenses (USD)');
    expect(exportCurrencyName('usd')).toBe('Dólares estadounidenses (USD)');
    expect(exportCurrencyName('PES')).toBe('Pesos');
  });

  it('una que la lista no ofrece (sin ISO, como el oro), con su código', () => {
    expect(exportCurrencyName('002')).toBe('002');
  });
});

describe('choiceName', () => {
  it('el nombre de la opcion con ese valor', () => {
    expect(choiceName(conceptChoices(), 'servicios')).toBe('Servicios');
  });

  it('sin valor o con uno que no esta entre las opciones, undefined', () => {
    expect(choiceName(conceptChoices(), undefined)).toBeUndefined();
    expect(choiceName(ivaConditionChoices('a'), 'consumidor-final')).toBeUndefined();
  });
});

describe('interactive choices', () => {
  it('ofrece facturas comunes y FCE', () => {
    expect(invoiceKindChoices().map((choice) => choice.value.shortcut)).toEqual([
      'fa',
      'fb',
      'fc',
      'fcea',
      'fceb',
      'fcec',
    ]);
  });

  it('ofrece los recibos aparte, de A a C, para que las notas no los listen como factura', () => {
    expect(reciboChoices().map((choice) => choice.value.shortcut)).toEqual(['ra', 'rb', 'rc']);
    expect(invoiceKindChoices().map((choice) => choice.value.shortcut)).not.toContain('rc');
    expect(invoiceKindChoices().map((choice) => choice.value.shortcut)).not.toContain('ra');
  });

  // Prueba manual de la 2.7: la lista va de A a C, pero sigue arrancando en la C, como cuando iba primera.
  // Revisión de #375: todas las listas de tipos se encuentran por el atajo y el código de ARCA.
  it('cada tipo de comprobante tiene su atajo y su código de ARCA como palabras clave', () => {
    expect(invoiceKindChoices().find((choice) => choice.value.shortcut === 'fceb')?.keywords).toBe('fceb 206');
    expect(reciboChoices()[2]?.keywords).toBe('rc 15');
    expect(exportInvoiceChoice().keywords).toBe('fe 19');
    expect(exportNoteChoices().map((choice) => choice.keywords)).toEqual(['nce 21', 'nde 20']);
    expect(associableNoteChoices('credito', VOUCHER_KIND_MAP.fa).map((choice) => choice.keywords)).toEqual([
      'nca 3',
      'nda 2',
    ]);
  });

  it('arranca marcada la C común, no la primera de la lista ni la FCE C', () => {
    expect(initialVoucherKind(invoiceKindChoices())).toBe(VOUCHER_KIND_MAP.fc);
    expect(initialVoucherKind(reciboChoices())).toBe(VOUCHER_KIND_MAP.rc);
    expect(initialVoucherKind([{ value: VOUCHER_KIND_MAP.nca }, { value: VOUCHER_KIND_MAP.ncc }])).toBe(
      VOUCHER_KIND_MAP.ncc,
    );
    expect(initialVoucherKind([{ value: VOUCHER_KIND_MAP.fa }, { value: VOUCHER_KIND_MAP.fcec }])).toBeUndefined();
  });

  it('en la A solo permite identificar por CUIT', () => {
    expect(receiverChoices('a').map((choice) => choice.value)).toEqual(['cuit']);
    expect(receiverChoices('b').map((choice) => choice.value)).toEqual(['consumidor-final', 'cuit', 'dni', 'cuil']);
    // La FCE va solo a un CUIT en cualquier letra (10015).
    expect(receiverChoices('b', true).map((choice) => choice.value)).toEqual(['cuit']);
    expect(receiverChoices('c', true).map((choice) => choice.value)).toEqual(['cuit']);
  });

  it('ofrece pesos y las monedas de ARCA con codigo ISO, sin las que solo tienen codigo numerico', () => {
    const values = currencyChoices().map((choice) => choice.value);

    expect(values.slice(0, 3)).toEqual(['PES', 'USD', 'EUR']);
    expect(values).toContain('NZD');
    expect(values).not.toContain('ARS');
    expect(values).not.toContain('002');
    expect(currencyChoices()[2]?.name).toBe('Euros (EUR)');
    // El codigo de ARCA y el ISO tambien la encuentran al escribir en la lista (TUI-17).
    expect(currencyChoices()[1]?.keywords).toBe('DOL USD');
    expect(currencyChoices()[2]?.keywords).toBe('060 EUR');
    expect(currencyChoices()[0]?.keywords).toBe('PES ARS');
  });

  it('filtra el IVA receptor segun la letra', () => {
    expect(ivaConditionChoices('a').map((choice) => choice.value)).not.toContain('consumidor-final');
    expect(ivaConditionChoices('b').map((choice) => choice.value)).not.toContain('responsable-inscripto');
    expect(ivaConditionChoices('c')).toHaveLength(11);
    expect(ivaConditionChoices('a')[0]?.name).toBe('Responsable inscripto');
  });

  it('elige la nota que corresponde a la factura', () => {
    expect(noteKindChoices('credito', VOUCHER_KIND_MAP.fb).shortcut).toBe('ncb');
    expect(noteKindChoices('debito', VOUCHER_KIND_MAP.fcea).shortcut).toBe('ndea');
  });
});

describe('fileVoucherKindGroups: el menú de "Cargar un archivo" en dos pasos', () => {
  it('agrupa por familia, ninguna lista pasa de 7 y cada comprobante está una sola vez', () => {
    const groups = fileVoucherKindGroups();

    expect(groups.map((group) => group.family)).toEqual(['factura', 'recibo', 'nota-credito', 'nota-debito']);
    expect(groups.every((group) => group.options.length > 0 && group.options.length <= 7)).toBe(true);
    expect(groups.map((group) => group.options.map((option) => option.value.shortcut))).toEqual([
      ['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec'],
      ['ra', 'rb', 'rc'],
      ['nca', 'ncb', 'ncc', 'ncea', 'nceb', 'ncec'],
      ['nda', 'ndb', 'ndc', 'ndea', 'ndeb', 'ndec'],
    ]);
  });
});
