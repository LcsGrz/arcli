import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { renderExamples } from '../examples';

describe('examples', () => {
  it('includes minima and full examples in long and short forms', () => {
    const output = stripAnsi(renderExamples());

    expect(output).toContain('[MÍNIMA LARGA]');
    expect(output).toContain('[MÍNIMA CORTA]');
    expect(output).toContain('[COMPLETA LARGA]');
    expect(output).toContain('[COMPLETA CORTA]');
    expect(output).toContain('arcli factura c --monto 300000');
    expect(output).toContain('arcli fc -m 300000 --cs --cfinal --ir-cf --previsualizar');
  });

  it('uses dates relative to today and includes the FCE data', () => {
    const output = stripAnsi(renderExamples(new Date('2026-03-18T15:00:00Z')));

    expect(output).toContain('-f 18-03-2026 --mda PES --cm 1 --sd 01-03-2026 --sh 18-03-2026 --vto 28-03-2026');
    expect(output).toContain(
      'arcli fcea -m 1 --cs --cuit 20168598204 --ir-ri --cbu 0110599520000012345678 --previsualizar',
    );
    expect(output).toContain(
      'arcli ncea -m 1 --cs --cuit 20168598204 --ir-ri --ac fcea --apv 3 --ar 120 --afecha 01-03-2026',
    );
    expect(output).toContain('arcli ncb -m 15000 --cs --cfinal --ir-cf --ac fb --apv 3 --ar 120 --acuit 20333333334');
  });

  it.each([
    ['a fin de mes', '2026-04-30T15:00:00Z', ['30-04-2026', '01-04-2026', '10-05-2026']],
    ['a fin de febrero bisiesto', '2028-02-29T15:00:00Z', ['29-02-2028', '01-02-2028', '10-03-2028']],
    ['a fin de año', '2026-12-31T15:00:00Z', ['31-12-2026', '01-12-2026', '10-01-2027']],
    ['un minuto antes de medianoche en Argentina', '2027-01-01T02:59:00Z', ['31-12-2026', '01-12-2026', '10-01-2027']],
    ['a medianoche en Argentina', '2027-01-01T03:00:00Z', ['01-01-2027', '01-01-2027', '11-01-2027']],
  ])('uses the Argentine dates: %s', (_case, now, [today, monthStart, paymentDue]) => {
    const output = stripAnsi(renderExamples(new Date(now)));

    expect(output).toContain(`-f ${today} --mda PES --cm 1 --sd ${monthStart} --sh ${today} --vto ${paymentDue}`);
    expect(output).toContain(`--afecha ${monthStart}`);
    expect(output).toContain(`--fecha-pago ${paymentDue}`);
  });

  it('keeps the logo aligned and shows the version', () => {
    const lines = stripAnsi(renderExamples(new Date('2026-03-18T15:00:00Z'), '9.9.9')).split('\n');

    expect((lines[0] ?? '').indexOf('d8888') - (lines[1] ?? '').indexOf('d88888')).toBe(1);
    expect(lines.slice(0, 12).join('\n')).toContain('v9.9.9');
  });
});
