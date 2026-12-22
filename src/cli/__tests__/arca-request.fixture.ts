import { CLIENT_CUIT } from './clock.fixture';

/**
 * Un comando de cada comprobante que se emite: los de la solicitud congelada (arca-request.characterization.test.ts) y los de
 * lo recuperado de la cola (pending-recovery.parity.test.ts). Datos ficticios.
 */

const CBU = '0110599520000012345678';
const CUIT = ['--cuit', String(CLIENT_CUIT)];
const RI = [...CUIT, '--ir-ri'];
const PERIOD = ['--sd', '01/10/2026', '--sh', '31/10/2026', '--vto', '20/11/2026'];
const FCE = ['-m', '5000000', '--cs', ...RI, '--cbu', CBU];
const over = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '12'];
const MONTH = ['--periodo-desde', '01/10/2026', '--periodo-hasta', '31/10/2026'];
export const CLIENT = ['--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212'];
export const FE = ['fe', ...CLIENT, '-m', '1500', '--item', '001|Servicios|1|1500|unidad'];
/** Precio 0 (1800), bonificación (99) y anticipo (97): la 97 y la 99 van con cantidad y precio en 0 (1775, 1810). */
export const SPECIAL_ITEMS = [
  ...['--item', 'Producto|1|1530|unidad', '--item', 'Muestra sin cargo|2|0'],
  ...['--item', 'Descuento|1|-10|bonificación', '--item', 'Anticipo|1|-20|97'],
];
const PERMITS = ['--permiso-existente', '--permiso', '26001EC01000123A', '--permiso', '26001EC01000124B'];

const FOR_RI = { DocNro: CLIENT_CUIT, DocTipo: 80, ImpTotal: 5_000_000 };

/** Nombre, argumentos y, en una nota, lo que ARCA tiene del comprobante asociado. */
export const ARCA_REQUEST_CASES: ReadonlyArray<readonly [string, readonly string[], Record<string, unknown>?]> = [
  ['fa', ['fa', '-m', '12100', '--cs', ...RI]],
  [
    'fa-alicuotas',
    [
      ...['fa', '--cp', ...RI, '--alicuota', '21:12100', '--alicuota', '10.5:11050', '--alicuota', '0:500'],
      ...['--exento', '300', '--nogravado', '200,55'],
    ],
  ],
  ['fb-consumidor-final', ['fb', '-m', '12100', '--cs', '--cfinal']],
  ['fb-dni-alicuota', ['fb', '-m', '1105', '--cp', '--dni', '20123456', '--ir-cf', '--alicuota', '10.5']],
  ['fc', ['fc', '-m', '1000', '--cs', '--cfinal']],
  ['fc-productos', ['fc', '-m', '1000,5', '--cp', '--cfinal', '-f', '08/11/2026']],
  ['fc-productos-y-servicios', ['fc', '-m', '1000', '--csp', ...RI, ...PERIOD]],
  ['fc-dolares', ['fc', '-m', '100', '--cs', '--cfinal', '--mda', 'USD']],
  ['fc-dolares-cotizacion', ['fc', '-m', '100', '--cs', '--cfinal', '--mda', 'USD', '--cm', '1500,25']],
  ['fc-misma-moneda', ['fc', '-m', '100', '--cs', '--cfinal', '--mda', 'USD', '--misma-moneda']],
  ['fcea', ['fcea', ...FCE]],
  [
    'fceb-alias-adc',
    [
      ...['fceb', '-m', '5000000', '--cp', ...CUIT, '--ir-se', '--cbu', CBU, '--alias', 'mi.alias'],
      ...['--transferencia', 'adc', '--vto', '30/11/2026'],
    ],
  ],
  ['fcec', ['fcec', ...FCE]],
  ['ra', ['ra', '-m', '12100', '--cs', ...RI]],
  ['rb', ['rb', '-m', '12100', '--cs', '--cfinal']],
  ['rc', ['rc', '-m', '1000', '--cs', '--cfinal']],
  ['nca-asociado', ['nca', '-m', '1210', '--cs', ...RI, ...over('fa')], FOR_RI],
  ['ndb-periodo', ['ndb', '-m', '1210', '--cs', '--cfinal', ...MONTH]],
  ['ncc-asociado-con-fecha', ['ncc', '-m', '100', '--cs', '--cfinal', ...over('fc'), '--afecha', '01/11/2026']],
  ['ncc-periodo', ['ncc', '-m', '100', '--cs', '--cfinal', ...MONTH]],
  ['ncea', ['ncea', '-m', '1000000', '--cs', ...RI, ...over('fcea')], FOR_RI],
  ['ndea-anulacion', ['ndea', '-m', '1000000', '--cs', ...RI, ...over('ncea'), '--anulacion'], FOR_RI],
  ['fe', FE],
  ['fe-pesos', [...FE, '--moneda', 'PES']],
  ['fe-misma-moneda', [...FE, '--misma-moneda', '--fecha-pago', '30/11/2026']],
  ['fe-bienes-permisos', [...FE, '--tipo-expo', '1', '--incoterm', 'FOB', ...PERMITS]],
  ['fe-bienes-sin-permisos', [...FE, '--tipo-expo', '1', '--incoterm', 'FOB', '--incoterms-desc', 'Puerto']],
  [
    'fe-otros-completa',
    [
      ...['fe', ...CLIENT, '-m', '1500', '--tipo-expo', '4', '--id-impositivo', 'TAX-1', '--cuit-pais', '55000002126'],
      ...['--item', '001|Licencia & soporte|2|500|unidad', '--item', '002|Capacitación|1|500|unidad'],
      ...['--forma-pago', 'Cheque', '--observaciones', 'Obs <1>', '--obs-comerciales', 'Obs 2', '--numero', '9'],
      ...['--id-solicitud', '77', '--idioma', '1', '--cotizacion-moneda', '1450,25'],
    ],
  ],
  ['fe-items-especiales', ['fe', ...CLIENT, ...SPECIAL_ITEMS]],
  ['nce', ['nce', '-m', '500', '--ar', '1', '--apv', '3']],
  ['nde', ['nde', '-m', '500', '--ar', '1', '--apv', '3']],
  [
    'nce-bienes-sin-asociado',
    ['nce', ...CLIENT, '-m', '500', '--tipo-expo', '1', '--incoterm', 'FOB', '--moneda', 'PES'],
  ],
];
