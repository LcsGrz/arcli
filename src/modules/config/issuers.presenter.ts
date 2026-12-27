import { formatCuit } from '../../lib/identity/format-cuit';
import { issuerLabel } from '../../lib/identity/run-issuer';
import { tildePath } from '../../lib/paths/mask-path';
import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import { joinWithAnd } from '../../lib/text/join-with-and';
import {
  attentionNoticesPanel,
  attentionPanel,
  formatTableRows,
  listingPanel,
  noticePanel,
  sheetPanel,
  tipPanel,
} from '../../ui/components';
import { markRow, panelContentWidth, renderKeyValueSections, uiSymbol } from '../../ui/primitives';

import { type ArcliConfig, type ArcliEnvironment, formatEnvironmentLabel } from './config.schemas';
import type { ChangedAlias } from './issuer-alias';
import type { IssuerSavedData, MissingSetting } from './issuer-summary';
import type { Issuer } from './issuers';
import type { LeftFile } from './remove-issuer';

/** Un CUIT configurado, para la lista. */
export interface ListedIssuer extends Issuer {
  readonly inUse: boolean;
  readonly name?: string;
}

/** Con cuál trabaja esta terminal, si `ARCLI_EMISOR` no es el que está en uso. */
export const terminalIssuerNotice = (value: string): string =>
  `En esta terminal la variable \`ARCLI_EMISOR\` elige "${value}": los comandos van con ese, no con el que está en uso. Para que no elija, borrala.`;

interface IssuerJson {
  readonly alias: string | null;
  readonly cuit: string;
  readonly enUso: boolean;
  readonly razonSocial: string | null;
}

interface NoticesJson {
  readonly avisos?: readonly string[];
}

interface IssuersJson extends NoticesJson {
  readonly conDatosGuardados: readonly string[];
  readonly emisores: readonly IssuerJson[];
}

interface IssuerDetailJson extends IssuerJson {
  readonly datos: IssuerSavedData;
  readonly entorno: ArcliEnvironment;
  readonly faltaCargar: readonly MissingSetting[];
  readonly puntoVenta: number | null;
}

interface AddedIssuerJson extends IssuerDetailJson {
  readonly copia?: {
    readonly clientes: number;
    /** De esos, los que tenían una cuenta bancaria habitual, que no se copia. */
    readonly clientesSinCuenta: number;
    readonly de: string;
    readonly items: number;
    readonly resultado: CopiedClients['result']['kind'];
  };
  readonly datosRecuperados: boolean;
}

interface RemovedIssuerJson extends NoticesJson, Pick<IssuerJson, 'alias' | 'cuit'> {
  readonly datos: 'conservados' | 'eliminados';
  readonly eliminado: IssuerSavedData | null;
  readonly quedan: readonly LeftFile[];
}

const serializeIssuer = ({ alias, cuit, inUse, name }: ListedIssuer): IssuerJson => ({
  alias: alias ?? null,
  cuit,
  enUso: inUse,
  razonSocial: name ?? null,
});

const withNotices = (notices: readonly string[]): NoticesJson => (notices.length > 0 ? { avisos: notices } : {});
const noticesPanels = (notices: readonly string[]) =>
  notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : [];

export function serializeIssuers(
  issuers: readonly ListedIssuer[],
  kept: readonly string[],
  notices: readonly string[],
): IssuersJson {
  return { conDatosGuardados: kept, emisores: issuers.map(serializeIssuer), ...withNotices(notices) };
}

export function formatIssuersAsText(
  issuers: readonly ListedIssuer[],
  kept: readonly string[],
  notices: readonly string[],
): string {
  if (issuers.length === 0) {
    return noticePanel(
      'Todavía no hay ningún CUIT configurado. Cargá el tuyo con `arcli config establecer cuit <CUIT>`.',
      'muted',
    );
  }

  const width = panelContentWidth('wide');
  const { header, rows } = formatTableRows(
    ['', 'CUIT', 'Alias', 'Razón social'],
    issuers.map(({ alias = '', cuit, inUse, name = '' }) => [
      inUse ? uiSymbol('pointer') : '',
      formatCuit(cuit),
      alias,
      name,
    ]),
    { shrink: 3, width },
  );
  const several = issuers.length > 1;

  return [
    listingPanel(
      'Tus CUIT',
      [header, ...rows.map((row, index) => (issuers[index]?.inUse ? markRow(row, width) : row))],
      {
        legend: [
          `${uiSymbol('pointer')} el que está en uso: con el que facturás si no elegís otro.`,
          several
            ? 'Para cambiarlo: `arcli emisores usar <alias|CUIT>`. Para un solo comando: `--emisor <alias|CUIT>`.'
            : 'Para sumar otro: `arcli emisores agregar <CUIT>`.',
          ...(kept.length > 0
            ? [
                `Ya no están configurados, pero sus datos siguen guardados: ${kept.map(formatCuit).join(', ')}. Agregalos para recuperarlos.`,
              ]
            : []),
        ],
      },
    ),
    ...noticesPanels(notices),
  ].join('\n\n');
}

/** Un CUIT con lo que tiene cargado y guardado. */
export interface IssuerDetail {
  readonly config: ArcliConfig;
  readonly data: IssuerSavedData;
  readonly issuer: ListedIssuer;
  readonly missing: readonly MissingSetting[];
}

const MISSING_TEXTS: Readonly<Record<MissingSetting['dato'], string>> = {
  certificado: 'El certificado de producción, para conectarse con ARCA',
  'datos-del-pdf': 'Los datos que van en el PDF (razón social, domicilio e inicio de actividades)',
  entorno: 'Pasar a producción cuando tengas el certificado: en testing nada es de verdad',
  'punto-de-venta': 'El punto de venta',
};

const amount = (value: number | null) => (value === null ? 'No se pudo leer' : value === 0 ? undefined : String(value));

/** Lo guardado en esta computadora; lo que está en cero no va. */
const savedDataRows = (data: IssuerSavedData): Array<readonly [string, string | undefined]> => [
  ['Comprobantes', amount(data.comprobantes.produccion)],
  ['Comprobantes de testing', amount(data.comprobantes.testing)],
  ['Recibidos', amount(data.recibidos.produccion)],
  ['Recibidos de testing', amount(data.recibidos.testing)],
  ['Pendientes', amount(data.pendientes.produccion)],
  ['Pendientes de testing', amount(data.pendientes.testing)],
  ['Programados', amount(data.programadas.produccion)],
  ['Programados de testing', amount(data.programadas.testing)],
  ['Clientes', amount(data.clientes)],
  ['Ítems', amount(data.items)],
  ['Certificados', amount(data.certificados)],
  ['Claves privadas', amount(data.claves)],
];

function issuerSheet({ config, data, issuer }: IssuerDetail, saved: boolean): string {
  return sheetPanel(
    // Sin la razón social: va en su renglón.
    issuerLabel({ alias: issuer.alias, cuit: issuer.cuit }),
    renderKeyValueSections(
      [
        [
          ['En uso', issuer.inUse ? 'Sí' : 'No'],
          ['Razón social', issuer.name],
          ['Entorno', formatEnvironmentLabel(config.entornoPorDefecto)],
          ['Punto de venta', config.puntoVentaPorDefecto],
        ],
        { rows: savedDataRows(data), title: 'Guardado en esta computadora' },
      ],
      { preset: 'standard' },
    ),
    saved ? { footer: 'GUARDADO', footerTone: 'success' } : undefined,
  );
}

const missingPanels = (missing: readonly MissingSetting[]) =>
  missing.length > 0
    ? [
        tipPanel(
          'Falta para facturar',
          missing.map(({ comando, dato }) => `${uiSymbol('bullet')} ${MISSING_TEXTS[dato]}: \`${comando}\``),
        ),
      ]
    : [];

export const formatIssuerAsText = (detail: IssuerDetail): string =>
  [issuerSheet(detail, false), ...missingPanels(detail.missing)].join('\n\n');

export function serializeIssuerDetail({ config, data, issuer, missing }: IssuerDetail): IssuerDetailJson {
  return {
    ...serializeIssuer(issuer),
    datos: data,
    entorno: config.entornoPorDefecto,
    faltaCargar: missing,
    puntoVenta: config.puntoVentaPorDefecto ?? null,
  };
}

const RECOVERED =
  'Ese CUIT ya había estado en esta computadora: volvieron su configuración y todo lo que tenía guardado.';

/** Lo que pasó con `--copiar-de`. */
export interface CopiedClients {
  readonly from: Issuer;
  readonly result:
    | {
        readonly clients: number;
        readonly items: number;
        readonly kind: 'copiado';
        readonly withoutAccount: number;
      }
    | { readonly kind: 'sin-datos' | 'ya-tiene' };
}

/** Esa cuenta es de la config del otro CUIT. */
const withoutAccountNotice = (count: number, cuit: string): string[] =>
  count === 0
    ? []
    : [
        `${count} ${count === 1 ? 'cliente quedó sin su cuenta bancaria habitual' : 'clientes quedaron sin su cuenta bancaria habitual'}: es una cuenta del otro CUIT. Cuando cargues las de este, elegila con \`${withIssuerFlag('arcli clientes editar <cliente> --cuenta <nombre>', cuit)}\`.`,
      ];

const countOf = (count: number, one: string, many: string) =>
  count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];

function copiedPanels({ from, result }: CopiedClients, cuit: string): string[] {
  if (result.kind === 'copiado') {
    const what = joinWithAnd([
      ...countOf(result.clients, 'cliente', 'clientes'),
      ...countOf(result.items, 'ítem', 'ítems'),
    ]);

    return [
      noticePanel(`Copiamos ${what} de ${issuerLabel(from)}. Desde ahora, cada CUIT cambia los suyos.`, 'success'),
      ...noticesPanels(withoutAccountNotice(result.withoutAccount, cuit)),
    ];
  }

  return noticesPanels([
    result.kind === 'sin-datos'
      ? `${issuerLabel(from)} no tiene clientes ni ítems guardados: no había nada para copiar.`
      : `No se copió nada de ${issuerLabel(from)}: este CUIT ya tenía clientes o ítems guardados, y quedaron como estaban.`,
  ]);
}

export function formatAddedIssuerAsText(
  detail: IssuerDetail,
  inUse: Issuer,
  recovered: boolean,
  copied?: CopiedClients,
): string {
  const { alias, cuit } = detail.issuer;

  return [
    issuerSheet(detail, true),
    ...(recovered ? [noticePanel(RECOVERED, 'success')] : []),
    ...(copied ? copiedPanels(copied, cuit) : []),
    ...missingPanels(detail.missing),
    noticePanel(
      `Seguís facturando con ${issuerLabel(inUse)}. Para pasar a este: \`arcli emisores usar ${alias ?? cuit}\`.`,
      'info',
    ),
  ].join('\n\n');
}

export const serializeAddedIssuer = (
  detail: IssuerDetail,
  recovered: boolean,
  copied?: CopiedClients,
): AddedIssuerJson => ({
  ...serializeIssuerDetail(detail),
  // Solo con `--copiar-de`.
  ...(copied && {
    copia: {
      clientes: copied.result.kind === 'copiado' ? copied.result.clients : 0,
      clientesSinCuenta: copied.result.kind === 'copiado' ? copied.result.withoutAccount : 0,
      de: copied.from.cuit,
      items: copied.result.kind === 'copiado' ? copied.result.items : 0,
      resultado: copied.result.kind,
    },
  }),
  datosRecuperados: recovered,
});

/** Un comando o una variable con el alias viejo deja de andar o, si se le pone a otro CUIT, pasa a usar ese. */
const oldAliasNotice = (previous: string): string =>
  `Si usabas "${previous}" en \`--emisor\` o en \`ARCLI_EMISOR\`, cambialo: ya no es el alias de este CUIT.`;

const aliasNotices = ({ previous }: ChangedAlias) => (previous === undefined ? [] : [oldAliasNotice(previous)]);

export function formatIssuerAliasAsText(changed: ChangedAlias): string {
  const { alias, cuit } = changed.issuer;
  const text =
    alias !== undefined
      ? `El alias de ${formatCuit(cuit)} es "${alias}".`
      : changed.previous === undefined
        ? `${formatCuit(cuit)} no tiene alias.`
        : `${formatCuit(cuit)} ya no tiene alias.`;

  return [noticePanel(text, 'success'), ...noticesPanels(aliasNotices(changed))].join('\n\n');
}

export const serializeIssuerAlias = (
  changed: ChangedAlias,
  inUse: string,
): NoticesJson & Omit<IssuerJson, 'razonSocial'> => ({
  alias: changed.issuer.alias ?? null,
  cuit: changed.issuer.cuit,
  enUso: changed.issuer.cuit === inUse,
  ...withNotices(aliasNotices(changed)),
});

export const formatUsedIssuerAsText = (issuer: Issuer, changed: boolean, notices: readonly string[]): string =>
  [
    changed
      ? [
          noticePanel(`Ahora facturás con ${issuerLabel(issuer)}.`, 'success'),
          noticePanel(
            'Lo que ya estaba abierto (el asistente o un programa de IA) sigue con el anterior: cerralo y volvé a abrirlo.',
            'info',
          ),
        ].join('\n\n')
      : noticePanel(`${issuerLabel(issuer)} ya es el que está en uso.`, 'muted'),
    ...noticesPanels(notices),
  ].join('\n\n');

export const serializeUsedIssuer = (
  { alias, cuit }: Issuer,
  notices: readonly string[],
): NoticesJson & Omit<IssuerJson, 'razonSocial'> => ({
  alias: alias ?? null,
  cuit,
  enUso: true,
  ...withNotices(notices),
});

/** Antes de borrar todo: qué se pierde, y qué no se toca. */
export function formatIssuerRemovalAsText(issuer: Issuer, data: IssuerSavedData, left: readonly LeftFile[]): string {
  const rows = savedDataRows(data).flatMap(([label, value]) =>
    value === undefined ? [] : [`${uiSymbol('bullet')} ${label}: ${value.toLowerCase()}`],
  );

  return attentionPanel(`Eliminar ${formatCuit(issuer.cuit)} con sus datos`, [
    'Se borran para siempre de esta computadora, con sus copias:',
    '',
    `${uiSymbol('bullet')} La configuración de ese CUIT`,
    ...rows,
    '',
    'Lo que emitiste sigue en ARCA. Los PDF que guardaste no se tocan.',
    ...(data.claves > 0 ? ['Sin la clave privada, el certificado no sirve más: hay que sacar otro en ARCA.'] : []),
    ...(left.length > 0 ? ['', ...leftTexts(left)] : []),
  ]);
}

const LEFT_TEXTS: Readonly<Record<LeftFile['motivo'], string>> = {
  'copia-de-la-config': 'No se borra la copia de tu configuración de cuando tenías un solo CUIT',
  enlace: 'No se borran los enlaces a otra carpeta ni lo que hay ahí',
  'fuera-de-arcli': 'No se borran los certificados, claves y contraseñas que están fuera de la carpeta de ARCLI',
  'lo-usa-otro-cuit': 'No se borra lo que también usa otro de tus CUIT',
  'no-reconocido': 'No se borra lo que ARCLI no reconoce como suyo',
};

/** Un renglón por motivo, con sus rutas. */
function leftTexts(left: readonly LeftFile[]): string[] {
  return [...new Set(left.map(({ motivo }) => motivo))].flatMap((reason) => [
    `${LEFT_TEXTS[reason]}:`,
    ...left.filter(({ motivo }) => motivo === reason).map(({ ruta }) => `${uiSymbol('bullet')} ${tildePath(ruta)}`),
  ]);
}

export interface RemovedIssuer {
  /** Sin `data`, se conservaron. */
  readonly data?: IssuerSavedData;
  readonly issuer: Issuer;
  readonly left: readonly LeftFile[];
  readonly notices: readonly string[];
}

/** Con los datos conservados, los comprobantes pendientes quedan sin que nadie los mire. */
export function keptPendingsNotice(cuit: string, { produccion, testing }: IssuerSavedData['pendientes']): string[] {
  const environments = [
    ...(produccion ? [{ count: produccion, name: 'producción' }] : []),
    ...(testing ? [{ count: testing, name: 'testing' }] : []),
  ];
  const [first] = environments;

  if (!first) {
    return [];
  }

  const isOne = environments.length === 1 && first.count === 1;
  const counts = environments.map(({ count, name }, index) =>
    index === 0
      ? `${count} ${count === 1 ? 'comprobante pendiente' : 'comprobantes pendientes'} en ${name}`
      : `${count} en ${name}`,
  );

  return [
    `Ese CUIT tiene ${joinWithAnd(counts)}. ${isOne ? 'Puede estar emitido o no, y ARCLI ya no te lo va a recordar' : 'Pueden estar emitidos o no, y ARCLI ya no te los va a recordar'}. Para ${isOne ? 'resolverlo' : 'resolverlos'}, volvé a agregarlo con \`arcli emisores agregar ${cuit}\`.`,
  ];
}

/** Los programados de un CUIT que se saca: sin él configurado, `arcli programadas correr` no los emite. `repeating`: los de todos los meses. */
export function keptScheduledNotice(cuit: string, count: number, repeating: number): string[] {
  return count === 0
    ? []
    : [
        `Ese CUIT tiene ${
          count === 1
            ? `un comprobante programado${repeating > 0 ? ' que se repite todos los meses' : ''}, que no va`
            : `${count} comprobantes programados${repeating > 0 ? ` (${repeating} de todos los meses)` : ''}, que no van`
        } a salir. Para que ${count === 1 ? 'salga' : 'salgan'}, volvé a agregarlo con \`arcli emisores agregar ${cuit}\`.`,
      ];
}

export function formatRemovedIssuerAsText({ data, issuer, left, notices }: RemovedIssuer): string {
  if (!data) {
    return [
      noticePanel(
        `${issuerLabel(issuer)} ya no está configurado. Sus datos siguen guardados: vuelven con \`arcli emisores agregar ${issuer.cuit}\`.`,
        'success',
      ),
      ...noticesPanels(notices),
    ].join('\n\n');
  }

  return [
    noticePanel(`Se eliminó ${issuerLabel(issuer)} con sus datos.`, 'success'),
    ...(left.length > 0 ? [attentionPanel('Lo que quedó', leftTexts(left))] : []),
  ].join('\n\n');
}

export const serializeRemovedIssuer = ({ data, issuer, left, notices }: RemovedIssuer): RemovedIssuerJson => ({
  alias: issuer.alias ?? null,
  cuit: issuer.cuit,
  datos: data ? 'eliminados' : 'conservados',
  eliminado: data ?? null,
  quedan: left,
  ...withNotices(notices),
});
