import { issuerLabel, shownIssuer } from '../../lib/identity/run-issuer';
import { noticePanel, testingBanner } from '../../ui/components';

/** Con qué CUIT se factura, en una línea; con uno solo, nada. */
export function issuerBanner(): string[] {
  const issuer = shownIssuer();

  return issuer ? [noticePanel(`Facturás con ${issuerLabel(issuer)}.`, 'info')] : [];
}

/**
 * Lo que va una vez arriba de un comprobante o de un lote: el aviso de testing y con qué CUIT se factura. Con la vista
 * previa ya mostrada (`testing: false`) no se repite el de testing; el CUIT sí, para que se vea junto al resultado.
 */
export const emissionBanner = (
  environment: 'produccion' | 'testing' | undefined,
  { testing = true }: { readonly testing?: boolean } = {},
): string[] => [...(testing && environment === 'testing' ? [testingBanner()] : []), ...issuerBanner()];
