import { basename, extname, isAbsolute } from 'node:path';
import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { setAtPath } from '../../lib/json/object-path';
import { defined } from '../../lib/objects/defined';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { billingIvaConditionSchema } from '../../modules/catalog/voucher-values';
import {
  clientChangeTexts,
  clientDataFromSerialized,
  type SerializedClient,
} from '../../modules/clients/client-changes.presenter';
import { clientAlreadyExistsError } from '../../modules/clients/client-errors';
import {
  assertClientCanBeSaved,
  CLEARABLE_CLIENT_FIELDS,
  type ClientInput,
  parseClientEditInput,
  parseClientInput,
} from '../../modules/clients/client-input';
import { clientDisplayName, formatClientDocument } from '../../modules/clients/client-rules';
import type { ClientData } from '../../modules/clients/client-store';
import type { serializeClientList } from '../../modules/clients/clients.presenter';
import { formatSerializedConfigValue, type PublicConfigSnapshot } from '../../modules/config/config.presenter';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { CONFIG_LABELS } from '../../modules/config/config.sections';
import { type ConfigPublicKey, STORED_SCOPES, storedKeyOf } from '../../modules/config/config-key-table';
import { parseConfigValue } from '../../modules/config/config-value-parser';
import { joinParts } from '../../modules/pending/pendings.presenter';
import type { serializeImport } from '../../modules/vouchers/voucher-import.report';
import { nodeLocalFiles } from '../../services/files/local-files';
import { readInputBytes } from '../../services/files/read-input-bytes';
import { clearFlagWord } from '../commands/clients.command.options';
import { formatImportDays, importProblemText, limitedImportItems } from '../import-vouchers-output';

import { addedSummary, changeSummary, identityText, noticesText } from './mcp-summary';
import {
  type ConfirmedTool,
  defineConfirmedTool,
  editedRows,
  environment,
  lineText,
  ownJson,
  type ReadArcli,
  row,
  WHO_CONFIRMS,
} from './mcp-tool';
import { fields, listOf, text, texts, withoutPrivateData } from './shown-fields';

/*
 * Las herramientas que guardan algo. Ninguna guarda sin que la persona vea qué cambia y lo confirme
 * (mcp-confirmation.ts); acá solo se dice qué se muestra y qué comando se corre.
 */

// --- Importar ---------------------------------------------------------------------------------------------------------

type ImportJson = ReturnType<typeof serializeImport>;

const importResult = fields('archivo', 'completados', 'iguales', 'importado', 'nuevos')
  .extend({
    avisos: texts,
    noImportados: listOf(fields('comando', 'comprobante', 'linea', 'motivo')),
    periodo: fields('desde', 'hasta').nullable().optional(),
  })
  // En los recibidos, los avisos nombran a quien hizo el comprobante.
  .transform(({ avisos, ...result }) => ({
    ...result,
    ...(result.archivo === 'recibidos' ? { avisosSinMostrar: avisos?.length ?? 0 } : { avisos }),
  }));

/** Lo mismo que la vista previa del comando en la terminal. */
function importRows(name: string, { archivo, completados, iguales, noImportados, nuevos, periodo }: ImportJson) {
  return [
    { ahora: name, dato: 'Archivo' },
    { ahora: `${archivo}, de producción`, dato: 'Comprobantes' },
    ...(periodo ? [{ ahora: formatImportDays(periodo), dato: 'Período' }] : []),
    { ahora: String(nuevos), dato: 'Nuevos' },
    { ahora: String(completados), dato: 'Se completan' },
    { ahora: String(iguales), dato: 'Ya estaban' },
    { ahora: String(noImportados.length), dato: 'No se importan' },
  ];
}

/** Cuántos y de cuándo; y lo que queda afuera. */
const importSummary = (
  name: string,
  { archivo, avisos, completados, noImportados, nuevos, periodo }: ImportJson,
): string[] => [
  joinParts([
    `Nuevos: ${nuevos}`,
    completados > 0 ? `Se completan: ${completados}` : undefined,
    periodo ? `Período: ${formatImportDays(periodo)}` : undefined,
  ]),
  joinParts([
    `Comprobantes ${archivo}, de producción`,
    noImportados.length > 0 ? `No se importan: ${noImportados.length}` : undefined,
    noticesText(avisos.length),
    name,
  ]),
];

/** Cuántos quedan afuera por cada motivo, y los avisos de la vista previa. */
function importNotes({ archivo, avisos, noImportados }: ImportJson): string[] {
  const reasons = [...new Set(noImportados.map(({ motivo }) => motivo))];

  return [
    ...reasons.map((reason) => {
      const count = noImportados.filter(({ motivo }) => motivo === reason).length;

      return `No se importan ${count}: ${importProblemText(reason, archivo)}`;
    }),
    // El resto se ve con el comando, como dice el asistente.
    ...limitedImportItems(avisos, true),
  ];
}

const importVouchers = defineConfirmedTool({
  description: `Guarda en esta computadora los comprobantes del CSV de emitidos o de recibidos de "Mis Comprobantes" de ARCA, siempre en producción. ${WHO_CONFIRMS}No duplica los que ya están. Que esté todo importado lo afirma la persona, no vos.`,
  input: {
    archivo: lineText(1000).describe(
      'La ruta completa del CSV en esta computadora, como la dio la persona. Si ARCA le dio un ZIP, tiene que descomprimirlo.',
    ),
  },
  name: 'importar_comprobantes',
  review: async ({ archivo }, read) => {
    const path = normalizeDroppedPath(archivo, process.platform);

    // Con otra extensión no se abre: la IA no puede usar esto para mirar cualquier archivo.
    if (!isAbsolute(path) || extname(path).toLowerCase() !== '.csv') {
      throw new InputValidationError(
        'El archivo tiene que ser el CSV de Mis Comprobantes, con su ruta completa.',
        undefined,
        'Si es el ZIP que baja ARCA, hay que descomprimirlo e importar el CSV que trae adentro.',
      );
    }

    // Lo que se muestra y lo que se guarda salen de estos bytes, no de volver a abrir el archivo.
    const attachment = readInputBytes(path);
    const command = ['comprobantes', 'importar'];
    const call = { attachment, environment: 'produccion' } as const;
    const preview = await read({
      ...call,
      args: [...command, '--produccion', '--json'],
      shown: ownJson<ImportJson>(),
    });

    if (preview.nuevos + preview.completados === 0) {
      return { nothing: { entorno: call.environment, ...importResult.parse(preview) } };
    }

    return {
      command: [...command, archivo, '--produccion'],
      notes: importNotes(preview),
      question: '¿Importamos estos comprobantes?',
      rows: importRows(basename(path), preview),
      save: { ...call, args: [...command, '--confirmar', '--produccion', '--json'], shown: importResult },
      seeAll: 'comando',
      summary: importSummary(basename(path), preview),
    };
  },
  title: 'Importar comprobantes de ARCA',
});

// --- Clientes ---------------------------------------------------------------------------------------------------------

/** El flag de cada dato. Sin los valores habituales: uno es la cuenta bancaria. */
const CLIENT_FLAGS = {
  alias: '--alias',
  condicionIva: '--iva-receptor',
  contacto: '--contacto',
  cuil: '--cuil',
  cuit: '--cuit',
  cuitPais: '--cuit-pais',
  dni: '--dni',
  domicilio: '--domicilio',
  emails: '--email',
  idImpositivo: '--id-impositivo',
  nombre: '--nombre',
  nombreFantasia: '--nombre-fantasia',
  notas: '--notas',
  paisDestino: '--pais-destino',
  telefono: '--telefono',
} as const satisfies Partial<Record<keyof ClientInput, string>>;

type ClientFlagField = keyof typeof CLIENT_FLAGS;

const clientFlags = (input: Pick<ClientInput, ClientFlagField>): string[] =>
  (Object.keys(CLIENT_FLAGS) as ClientFlagField[]).flatMap((field) =>
    [input[field] ?? []].flat().flatMap((value) => [CLIENT_FLAGS[field], value]),
  );

const clientText = lineText(200).optional();

const clientInput = {
  alias: clientText.describe('Un nombre corto para encontrarlo, como `acme`. No es el alias del CBU.'),
  condicionIva: billingIvaConditionSchema.optional(),
  contacto: clientText.describe('La persona de contacto.'),
  cuil: clientText,
  cuit: clientText,
  dni: clientText,
  domicilio: clientText,
  emails: z.array(lineText(200)).min(1).max(10).optional(),
  nombre: clientText.describe('La razón social, o nombre y apellido.'),
  nombreFantasia: clientText,
  notas: lineText(500).optional(),
  telefono: clientText,
};

const clientResult = fields(
  ...(['alias', 'condicionIva', 'contacto', 'domicilio', 'nombre', 'nombreFantasia', 'telefono'] as const),
)
  .extend({
    avisos: texts,
    documento: fields('numero', 'tipo').nullable().optional(),
    emails: listOf(z.string()),
    exterior: fields('cuitPais', 'idImpositivo', 'pais', 'paisNombre').nullable().optional(),
    // Es donde alguien puede haber anotado un CBU.
    notas: text,
  })
  .transform((client) => ({ guardado: true, ...client }));

const clientCall = (command: readonly string[], entorno: ArcliEnvironment) => {
  const args = [...command, `--${entorno}`];

  return { command: args, save: { args: [...args, '--json'], environment: entorno, shown: clientResult } };
};

/** Quién es, para no confundirlo con otro del mismo nombre: con su documento o, si no tiene, su alias. */
function clientIdentity(client: ClientData): string {
  const name = clientDisplayName(client);
  const detail = formatClientDocument(client) ?? client.alias;

  return detail === undefined || detail === name ? name : identityText(name, detail);
}

/** Uno que ya está se avisa antes de preguntar, con el error de `clientes agregar`. */
async function rejectSavedClient({ alias, numeroDocumento }: ClientData, read: ReadArcli): Promise<void> {
  const search = async (searched: string | undefined, matches: (client: SerializedClient) => boolean) =>
    searched !== undefined &&
    (
      await read({ args: ['clientes', searched, '--json'], shown: ownJson<ReturnType<typeof serializeClientList>>() })
    ).clientes.some(matches);

  if (await search(numeroDocumento, ({ documento }) => documento?.numero === numeroDocumento)) {
    throw clientAlreadyExistsError('documento');
  }

  if (await search(alias, (client) => client.alias === alias)) {
    throw clientAlreadyExistsError('alias');
  }
}

const addClient = defineConfirmedTool({
  description: `Agrega un cliente a la agenda de esta computadora. ${WHO_CONFIRMS}Hace falta el nombre o el documento (uno solo: cuit, cuil o dni). No completa nada desde ARCA: si falta un dato, buscalo antes con \`consultar_cuit\`.`,
  input: {
    entorno: environment,
    ...clientInput,
    cuitPais: clientText.describe('Cliente del exterior: el CUIT del país.'),
    idImpositivo: clientText.describe('Cliente del exterior: su ID impositivo.'),
    paisDestino: clientText.describe('Cliente del exterior: el nombre del país. Lo busca en la tabla de ARCA.'),
  },
  name: 'agregar_cliente',
  review: async ({ entorno, ...input }, read) => {
    const { countryName, data } = parseClientInput(input);

    assertClientCanBeSaved(data);
    await rejectSavedClient(data, read);

    const rows = [
      ...clientChangeTexts({}, data).flatMap(({ ahora, dato }) => row(dato, ahora)),
      ...row('País', countryName),
    ];

    return {
      // Sin el padrón, que sumaría datos que el cuadro no mostró.
      ...clientCall(['clientes', 'agregar', ...clientFlags(input), '--sin-padron'], entorno),
      question: '¿Agregamos este cliente?',
      rows,
      summary: addedSummary(
        `${(data.nombre ?? data.nombreFantasia) ? 'Nombre: ' : data.alias ? 'Alias: ' : ''}${clientIdentity(data)}`,
        rows,
      ),
    };
  },
  title: 'Agregar un cliente',
});

const editClient = defineConfirmedTool({
  description: `Cambia o vacía datos de un cliente de la agenda; lo que no se pasa queda como está. ${WHO_CONFIRMS}No cambia el país de uno del exterior ni los valores habituales: eso, en ARCLI.`,
  input: {
    cliente: lineText(100).describe('Cuál: su alias en ARCLI, o su CUIT, CUIL o DNI.'),
    entorno: environment,
    ...clientInput,
    emails: clientInput.emails.describe('Reemplaza la lista entera.'),
    vaciar: z.array(z.enum(CLEARABLE_CLIENT_FIELDS)).min(1).optional().describe('Los datos que quedan vacíos.'),
  },
  name: 'editar_cliente',
  review: async ({ cliente, entorno, vaciar: clear, ...input }, read) => {
    const { data } = parseClientEditInput(defined({ ...input, clear }));
    const saved = await read({
      args: ['clientes', 'ver', cliente, `--${entorno}`, '--json'],
      environment: entorno,
      shown: ownJson<SerializedClient>(),
    });
    const before = clientDataFromSerialized(saved);
    const changes = clientChangeTexts(before, data);

    if (changes.length === 0) {
      return { nothing: { entorno, guardado: false, mensaje: 'No cambia nada: esos datos ya están así.' } };
    }

    const rows = editedRows(changes);
    const clearFlags = (clear ?? []).map((field) => `--sin-${clearFlagWord(field)}`);

    return {
      // Por su id: es el mismo aunque cambie el alias.
      ...clientCall(['clientes', 'editar', saved.id, ...clientFlags(input), ...clearFlags], entorno),
      question: `¿Cambiamos estos datos de ${clientIdentity(before)}?`,
      rows,
      summary: changeSummary(rows),
      version: saved.actualizadoEl,
    };
  },
  title: 'Editar un cliente',
});

// --- Configuración ----------------------------------------------------------------------------------------------------

/**
 * Lo único que se puede cambiar. Una clave nueva no entra hasta que alguien la suma. Afuera a propósito: certificados,
 * claves, tickets y todo lo que es una ruta; las cuentas bancarias y `pdfCuenta`, a dónde se cobra; `emitir`, `entorno` y `cuit`, que deciden qué se emite
 * de verdad y a nombre de quién; `verificarFce`, `consultarPadron` y `copias`, que son controles; `json` y `bruto`, que
 * cambian lo que contesta cada comando, y las deprecadas.
 *
 * @internal Exportado para los tests.
 */
export const EDITABLE_CONFIG_KEYS = [
  'alicuota',
  'asistente.comandoEquivalente',
  'asistente.ofrecerGuardarCliente',
  'concepto',
  'condicionVenta',
  'emisor.condicionIva',
  'emisor.domicilio',
  'emisor.facturaA',
  'emisor.iibb',
  'emisor.inicioActividades',
  'emisor.razonSocial',
  'exportacion.actividad',
  'filasPorLista',
  'ivaReceptor',
  'moneda',
  'monotributo.tope',
  'pdf',
  'puntoVenta',
] as const satisfies readonly ConfigPublicKey[];

const changeConfig = defineConfirmedTool({
  description: `Cambia un dato de la configuración de ARCLI, que vale para los dos entornos. ${WHO_CONFIRMS}Los certificados, las claves, el CUIT, las cuentas bancarias, el entorno y emitir sin preguntar no se cambian desde acá: los cambia la persona en ARCLI.`,
  input: {
    clave: z
      .enum(EDITABLE_CONFIG_KEYS, { error: `tiene que ser una de estas: ${EDITABLE_CONFIG_KEYS.join(', ')}` })
      .describe(EDITABLE_CONFIG_KEYS.map((key) => `${key}: ${CONFIG_LABELS[key]}`).join('; ')),
    valor: lineText(200).describe(
      'Siempre como texto: "3", "10,5", "servicios", "DD/MM/AAAA" en una fecha, "true" o "false".',
    ),
  },
  name: 'cambiar_configuracion',
  review: async ({ clave, valor }, read) => {
    const value = parseConfigValue(storedKeyOf(clave), valor, nodeLocalFiles, clave);
    const saved = await read({ args: ['config', '--json'], shown: ownJson<PublicConfigSnapshot>() });
    const next = structuredClone(saved);

    setAtPath(next as unknown as Record<string, unknown>, clave, value);

    const antes = formatSerializedConfigValue(clave, saved);
    const ahora = formatSerializedConfigValue(clave, next);

    if (antes === ahora) {
      return {
        nothing: { clave, guardado: false, mensaje: 'No cambia nada: ya vale eso.', valor: withoutPrivateData(ahora) },
      };
    }

    const command = ['config', 'establecer', clave, valor];
    const rows = [{ ahora, antes, dato: CONFIG_LABELS[clave] }];

    return {
      command,
      everyIssuer: STORED_SCOPES.get(storedKeyOf(clave)) === 'user',
      question: '¿Cambiamos este dato de la configuración?',
      rows,
      save: {
        args: [...command, '--json'],
        shown: ownJson<PublicConfigSnapshot>().transform((config) => ({
          // En un texto libre puede haber un CBU: la persona lo vio en el cuadro.
          antes: withoutPrivateData(antes),
          clave,
          guardado: true,
          valor: withoutPrivateData(formatSerializedConfigValue(clave, config)),
        })),
      },
      summary: changeSummary(rows),
    };
  },
  title: 'Cambiar la configuración',
});

export const WRITE_TOOLS: readonly ConfirmedTool[] = [importVouchers, addClient, editClient, changeConfig];
