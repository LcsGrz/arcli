/** "Sacar el IVA": separa el IVA de un total o se lo suma a un neto, con los mismos centavos que ARCLI. */
import { AMOUNT_HINT, formatCents, parseCents } from './amount';
import type { ToolResult } from './result';

/** Las alícuotas de ARCA, en milésimos. */
export const IVA_RATES = { '0': 0n, '2.5': 25n, '5': 50n, '10.5': 105n, '21': 210n, '27': 270n } as const;
export type IvaRate = keyof typeof IVA_RATES;
export type IvaDirection = 'agregar' | 'sacar';

/** Mitad para arriba, como ARCLI. */
const divide = (value: bigint, by: bigint): bigint => (value * 2n + by) / (by * 2n);

export function splitIva(cents: number, rate: IvaRate, direction: IvaDirection) {
  const amount = BigInt(cents);
  const perMille = IVA_RATES[rate];
  const net = direction === 'sacar' ? divide(amount * 1000n, 1000n + perMille) : amount;
  const iva = direction === 'sacar' ? amount - net : divide(amount * perMille, 1000n);

  return { iva: Number(iva), net: Number(net), total: Number(net + iva) };
}

export function ivaResult(raw: string, rate: IvaRate, direction: IvaDirection): ToolResult {
  const cents = parseCents(raw);
  if (cents === undefined) return { text: AMOUNT_HINT, title: 'Revisá el importe', tone: 'aviso' };

  const { iva, net, total } = splitIva(cents, rate, direction);

  return {
    rows: [
      ['Neto', formatCents(net)],
      [`IVA ${rate.replace('.', ',')}%`, formatCents(iva)],
      ['Total', formatCents(total)],
    ],
    text: 'En ARCLI escribís el total y el IVA se separa solo.',
    title: direction === 'sacar' ? `Sin IVA son ${formatCents(net)}` : `Con IVA son ${formatCents(total)}`,
    tone: 'bien',
  };
}
