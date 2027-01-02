/** "Qué factura te toca": con la misma tabla que usa ARCLI para controlar la letra antes de emitir. */
import { listAllowedIvaConditions } from '../../../../../src/modules/catalog/iva-conditions';
import type { BillingIvaCondition } from '../../../../../src/modules/catalog/voucher-values';

import type { ToolResult } from './result';

export type Seller = 'exento' | 'monotributo' | 'responsable-inscripto';
/** Las condiciones de ARCLI, y quien compra desde afuera para usarlo afuera. */
export type Buyer = 'exportacion' | BillingIvaCondition;
export type InvoiceLetter = 'A' | 'B' | 'C' | 'E';

export function invoiceLetter(seller: Seller, buyer: Buyer): InvoiceLetter {
  if (buyer === 'exportacion') return 'E';
  if (seller !== 'responsable-inscripto') return 'C';

  return listAllowedIvaConditions('a').includes(buyer) ? 'A' : 'B';
}

const COMMANDS: Record<Exclude<InvoiceLetter, 'E'>, string> = {
  A: 'arcli fa -m 121000 --cs --cuit 20168598204',
  B: 'arcli fb -m 12100 --cs',
  C: 'arcli fc -m 15000 --cs',
};

const EXPORT_COMMAND =
  'arcli fe --item "Servicios de consultoría|1|1500" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212';

function why(seller: Seller, letter: InvoiceLetter): string {
  if (letter === 'E')
    return 'Lo que se usa afuera del país es una exportación y va sin IVA, sea cual sea tu condición.';
  if (letter === 'A')
    return 'Es la que va a otro responsable inscripto o a un monotributista, con el IVA aparte del precio.';
  if (letter === 'B') return 'El IVA ya va adentro del precio, porque tu cliente no lo descuenta.';

  return seller === 'monotributo'
    ? 'Un monotributista factura siempre con C, sea quien sea el cliente: no cobra IVA aparte.'
    : 'Quien está exento de IVA factura siempre con C, sea quien sea el cliente.';
}

export function letterResult(seller: Seller, buyer: Buyer): ToolResult {
  const letter = invoiceLetter(seller, buyer);
  const receiver = buyer === 'consumidor-final' ? '--cfinal' : '--cuit 20168598204';

  return {
    command: letter === 'E' ? EXPORT_COMMAND : letter === 'A' ? COMMANDS.A : `${COMMANDS[letter]} ${receiver}`,
    link: {
      href: `comprobantes/factura-${letter.toLowerCase()}/`,
      text: `Cómo hacer una Factura ${letter} con ARCLI`,
    },
    text: why(seller, letter),
    title: `Te toca la Factura ${letter}`,
    tone: 'bien',
  };
}
