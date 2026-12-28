import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import forge from 'node-forge';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDesktopShortcut } from '../../modules/desktop-shortcut/installer';
import { pdfRendererVersion } from '../../services/pdf/pdf-renderer';
import { at } from '../../testing/indices';
import { mockPdfRender } from '../../testing/pdf-renderer';
import { type OutputFailures, outputState } from '../closed-output';
import { resetEmittedInThisRun } from '../emitted-vouchers';
import { reportCliError, reportOutputFailure, shouldPrintErrorAsJson } from '../error-output';
import { createProgram } from '../program';

/**
 * Salida dorada del `--json` (REV-47): para cada caso, el comando entero como lo corre `index.ts` (commander, config
 * real en una carpeta temporal y el error impreso por `reportCliError`), con el SDK de ARCA falso. Cada caso se
 * compara byte a byte con su archivo en `__golden__/`: exit code, stdout y stderr.
 *
 * Un cambio en esos archivos es un cambio de contrato (ver "Contrato público" en AGENTS.md). Para regenerarlos a
 * propósito: `bun run test src/cli/__tests__/json-golden.test.ts -u`, y revisar el diff.
 *
 * Lo no determinista sale de aca: el reloj fijo (`NOW`), el CAE y los numeros del SDK falso y la carpeta de config,
 * que en los archivos se ve como `<config>`, y el CSR, como `<csr>`.
 */

// Las fechas (de hoy, de vencimiento) se calculan en hora local: se fija la de Argentina para que el archivo dorado
// sea el mismo en cualquier equipo o CI.
const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

afterAll(() => {
  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

/** 17/11/2026 al mediodia de Buenos Aires: la misma fecha en cualquier huso de CI. */
const NOW = new Date('2026-11-17T15:00:00Z');
const CUIT = 20111111112;
const CLIENT_CUIT = 30709965812;

/** El SDK falso: cada test cambia lo que devuelve con `mockResolvedValue` o `mockRejectedValue`. */
const sdk = vi.hoisted(() => ({
  generic: { call: vi.fn() },
  padron: { getTaxpayerDetails: vi.fn() },
  wsaa: { login: vi.fn() },
  wsfe: {
    createVoucher: vi.fn(),
    getCurrencyTypes: vi.fn(),
    getLastVoucher: vi.fn(),
    getQuotation: vi.fn(),
    getSalesPoints: vi.fn(),
    getServerStatus: vi.fn(),
    getVoucherTypes: vi.fn(),
  },
  wsfecred: { consultarMontoObligadoRecepcion: vi.fn() },
  /** `ComprobanteConstatar`: el resultado tal como lo devuelve node-soap, sin la tupla. */
  wscdc: { constatar: vi.fn() },
  wsfexStatus: { fetch: vi.fn() },
  wsfex: {
    authorize: vi.fn(),
    checkPermiso: vi.fn(),
    getCmp: vi.fn(),
    getLastCmp: vi.fn(),
    getLastId: vi.fn(),
    getParamActividades: vi.fn(),
    getParamDstCuit: vi.fn(),
    getParamDstPais: vi.fn(),
    getParamIdiomas: vi.fn(),
    getParamIncoterms: vi.fn(),
    getParamMon: vi.fn(),
    getParamMonConCotizacion: vi.fn(),
    getParamTipoExpo: vi.fn(),
    getParamUMed: vi.fn(),
  },
}));

/** Las emisiones que hubo antes del comando en curso. */
const run = vi.hoisted(() => ({ sentBefore: 0 }));
const sentCount = vi.hoisted(
  () => () => sdk.wsfe.createVoucher.mock.calls.length + sdk.wsfex.authorize.mock.calls.length,
);

/**
 * Después de mandar un comprobante, ARCA no contesta las consultas: una emisión sin respuesta clara queda sin confirmar, y
 * los archivos dorados fijan ese error. Lo que pasa si contesta, en pending-emission.command.test.ts.
 */
const lookup = vi.hoisted(
  () =>
    <Args extends readonly unknown[]>(query: (...args: Args) => unknown) =>
    async (...args: Args): Promise<unknown> => {
      if (sentCount() > run.sentBefore) {
        throw new Error('connect ECONNREFUSED');
      }

      return query(...args);
    },
);

/** El ticket de WSAA, con valores que no se confunden con un texto de la salida. */
const WSAA = vi.hoisted(() => ({ sign: 'FIRMA-DE-WSAA', token: 'TOKEN-DE-WSAA' }));

vi.mock('../../services/arca/wsfex-status', () => ({ fetchWsfexServerStatus: sdk.wsfexStatus.fetch }));

vi.mock('@arcasdk/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@arcasdk/core')>();

  return {
    ...original,
    Arca: class {
      public readonly electronicBillingService = sdk.wsfe;
      public readonly genericService = { call: lookup(sdk.generic.call) };
      public readonly registerInscriptionProofService = sdk.padron;
      public readonly wsfecredService = sdk.wsfecred;
      public readonly wsfexService = { ...sdk.wsfex, getCmp: lookup(sdk.wsfex.getCmp) };
    },
    AuthRepository: class {
      public getAuthParams() {
        return { Auth: { Cuit: 20111111112, Sign: WSAA.sign, Token: WSAA.token } };
      }

      public async login() {
        return sdk.wsaa.login();
      }
    },
    // `arcli constatar` arma su cliente con `SoapClient` y el WSDL de WSCDC del SDK.
    SoapClient: class extends original.SoapClient {
      public override createClient<T>(...args: Parameters<InstanceType<typeof original.SoapClient>['createClient']>) {
        const [wsdl] = args;

        return (
          wsdl.startsWith('wscdc')
            ? Promise.resolve({
                ComprobanteConstatarAsync: async (params: unknown) => [
                  { ComprobanteConstatarResult: await sdk.wscdc.constatar(params) },
                ],
              })
            : super.createClient(...args)
        ) as Promise<T>;
      }
    },
  };
});

// El acceso directo cambia según el sistema (en Windows llama a PowerShell).
vi.mock('../../modules/desktop-shortcut/installer', () => ({
  createDesktopShortcut: vi.fn(),
  currentDesktopShortcutEnvironment: vi.fn(),
}));

// ---------------------------------------------------------------------------------------------------------------
// Respuestas del SDK, con la forma que tienen en ARCA.
// ---------------------------------------------------------------------------------------------------------------

interface WsfeRequest {
  readonly CbteDesde: number;
  readonly CbteFch: string;
  readonly CbteHasta: number;
  readonly CbteTipo: number;
  readonly Concepto: number;
  readonly DocNro: number;
  readonly DocTipo: number;
  readonly PtoVta: number;
}

type Obs = ReadonlyArray<{ readonly Code: number; readonly Msg: string }>;

/** `FECAESolicitar` con el numero y la fecha de la solicitud; sin CAE si se rechaza. */
function wsfeAnswer(
  result: 'A' | 'R',
  extra: { readonly errors?: Obs; readonly events?: Obs; readonly observations?: Obs } = {},
) {
  return async (request: WsfeRequest) => ({
    cae: result === 'A' ? '76463926585341' : '',
    caeFchVto: result === 'A' ? '20261127' : '',
    response: {
      ...(extra.errors ? { Errors: { Err: extra.errors } } : {}),
      ...(extra.events ? { Events: { Evt: extra.events } } : {}),
      FeCabResp: {
        CantReg: 1,
        CbteTipo: request.CbteTipo,
        Cuit: CUIT,
        FchProceso: '20261117120000',
        PtoVta: request.PtoVta,
        Reproceso: 'N',
        Resultado: result,
      },
      FeDetResp: {
        FECAEDetResponse: [
          {
            CAE: result === 'A' ? '76463926585341' : '',
            CAEFchVto: result === 'A' ? '20261127' : '',
            CbteDesde: request.CbteDesde,
            CbteFch: request.CbteFch,
            CbteHasta: request.CbteHasta,
            Concepto: request.Concepto,
            DocNro: request.DocNro,
            DocTipo: request.DocTipo,
            ...(extra.observations ? { Observaciones: { Obs: extra.observations } } : {}),
            Resultado: result,
          },
        ],
      },
    },
  });
}

/** `FECompConsultar` de la factura que ajusta una nota: la 3-12, del 10/11, aprobada. */
function issuedVoucher(overrides: Record<string, unknown> = {}) {
  return {
    CbteFch: '20261110',
    CodAutorizacion: '76000000000012',
    Concepto: 2,
    DocNro: 0,
    DocTipo: 99,
    FchVto: '20261120',
    ImpIVA: 0,
    ImpNeto: 5000,
    ImpOpEx: 0,
    ImpTotConc: 0,
    ImpTotal: 5000,
    ImpTrib: 0,
    MonCotiz: 1,
    MonId: 'PES',
    Resultado: 'A',
    ...overrides,
  };
}

/** `FECompConsultar` con un error que no es el 602 (ERR-1), para los numeros pedidos o para todos. */
function failingQuery(numbers?: readonly number[]) {
  return async (service: string, method: string, params: { FeCompConsReq: { CbteNro: number } }) =>
    !numbers || numbers.includes(params.FeCompConsReq.CbteNro)
      ? { FECompConsultarResult: { Errors: { Err: [{ Code: 600, Msg: 'ValidacionDeToken: No aparecio CUIT.' }] } } }
      : consulting(issuedVoucher())(service, method);
}

/** `FECompConsultar` por `genericService` (SDK-13): devuelve `resultGet`, o el 602 si es `null`. */
function consulting(resultGet: Record<string, unknown> | null) {
  return async (_service: string, method: string) => {
    if (method !== 'FECompConsultar') {
      throw new Error(`genericService.call(${method}) sin respuesta falsa`);
    }

    return {
      FECompConsultarResult: resultGet
        ? { ResultGet: resultGet }
        : {
            Errors: {
              Err: [{ Code: 602, Msg: 'No existen datos en nuestros registros para los parametros ingresados.' }],
            },
          },
    };
  };
}

const NO_FEX_ERROR = { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXEvents: { EventCode: 0, EventMsg: 'OK' } };

/** `FEXAuthorize`: la E 4-8 con su CAE, o rechazada con el motivo. */
function wsfexAnswer(result: 'A' | 'R') {
  return async (input: {
    Cmp: { Cbte_nro: number; Cbte_Tipo: number; Fecha_cbte: string; Id: number; Punto_vta: number };
  }) => ({
    FEXAuthorizeResult: {
      ...NO_FEX_ERROR,
      FEXResultAuth: {
        Cae: result === 'A' ? '76463926585399' : '',
        Cbte_nro: input.Cmp.Cbte_nro,
        Cbte_tipo: input.Cmp.Cbte_Tipo,
        Cuit: CUIT,
        Fch_cbte: input.Cmp.Fecha_cbte,
        Fch_venc_Cae: result === 'A' ? '20261127' : '',
        Id: input.Cmp.Id,
        Motivos_Obs: result === 'R' ? '1560: El campo Dst_cmp no es valido.' : '',
        Punto_vta: input.Cmp.Punto_vta,
        Reproceso: 'N',
        Resultado: result,
      },
    },
  });
}

/** `FEXGetCMP` de la E 4-1 que ajustan las notas: servicios a Estados Unidos, USD 1.500. */
const EXPORT_INVOICE = {
  FEXGetCMPResult: {
    ...NO_FEX_ERROR,
    FEXResultGet: {
      Actividades: { Actividad: { Id: 620100 } },
      Cae: '76463926585300',
      CanMisMonExt: 'N',
      Cbte_nro: 1,
      Cbte_tipo: 19,
      Cliente: 'ACME LLC',
      Cuit_pais_cliente: 55000002126,
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fch_venc_Cae: '20261110',
      Fecha_cbte: '20261030',
      Forma_pago: 'Transferencia Internacional',
      Idioma_cbte: 1,
      Imp_total: 1500,
      Items: {
        Item: {
          Pro_ds: 'Servicios de consultoría',
          Pro_precio_uni: 1500,
          Pro_qty: 1,
          Pro_total_item: 1500,
          Pro_umed: 7,
        },
      },
      Moneda_Id: 'DOL',
      Moneda_ctz: 1000,
      Punto_vta: 4,
      Resultado: 'A',
      Tipo_expo: 2,
    },
  },
};

/**
 * `ComprobanteConstatar`: el eco de lo pedido y el resultado, como lo lee node-soap. Con el evento 0 sin texto que ARCA
 * manda siempre (homologación, 27/11/2026), que no tiene que salir en `eventos`.
 */
function constatarAnswer(result: 'A' | 'R', observations: Obs = []) {
  return async ({ CmpReq }: { readonly CmpReq: Record<string, unknown> }) => ({
    CmpResp: CmpReq,
    Events: { Evt: [{ Code: 0, Msg: '' }] },
    FchProceso: '20261117120000',
    ...(observations.length > 0 ? { Observaciones: { Obs: observations } } : {}),
    Resultado: result,
  });
}

function resetSdk(): void {
  for (const service of Object.values(sdk)) {
    for (const mock of Object.values(service)) {
      mock.mockReset();
    }
  }

  sdk.wsaa.login.mockResolvedValue({});
  sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: 41 });
  sdk.wsfe.createVoucher.mockImplementation(wsfeAnswer('A'));
  sdk.wsfe.getQuotation.mockResolvedValue({ resultGet: { fchCotiz: '20261116', monCotiz: 1452.5, monId: 'DOL' } });
  sdk.generic.call.mockImplementation(consulting(issuedVoucher()));
  sdk.wsfe.getServerStatus.mockResolvedValue({ appServer: 'OK', authServer: 'OK', dbServer: 'OK' });
  sdk.wsfexStatus.fetch.mockResolvedValue({ app: 'OK', auth: 'OK', db: 'OK' });
  sdk.padron.getTaxpayerDetails.mockResolvedValue({
    datosGenerales: {
      domicilioFiscal: {
        codPostal: '1425',
        descripcionProvincia: 'CIUDAD AUTONOMA BUENOS AIRES',
        direccion: 'AV SIEMPRE VIVA 742',
      },
      estadoClave: 'ACTIVO',
      razonSocial: 'CLIENTE DE PRUEBA SA',
      tipoPersona: 'JURIDICA',
    },
    datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
  });
  sdk.wsfecred.consultarMontoObligadoRecepcion.mockResolvedValue({
    consultarMontoObligadoRecepcionReturn: { montoDesde: 3958316, obligado: 'S' },
  });
  sdk.wscdc.constatar.mockImplementation(constatarAnswer('A'));

  sdk.wsfex.authorize.mockImplementation(wsfexAnswer('A'));
  sdk.wsfex.getCmp.mockResolvedValue(EXPORT_INVOICE);
  sdk.wsfex.checkPermiso.mockResolvedValue({
    FEXCheck_PermisoResult: { ...NO_FEX_ERROR, FEXResultGet: { Status: 'OK' } },
  });
  sdk.wsfex.getLastCmp.mockResolvedValue({
    FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: { Cbte_nro: 7 } },
  });
  sdk.wsfex.getLastId.mockResolvedValue({ FEXGetLast_IDResult: { ...NO_FEX_ERROR, FEXResultGet: { Id: 41 } } });
  sdk.wsfex.getParamActividades.mockResolvedValue({
    FEXGetPARAM_ActividadesResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_ActividadTipo: [{ Desc: 'SERVICIOS DE CONSULTORES EN INFORMATICA', Id: 620100 }] },
    },
  });
  sdk.wsfex.getParamMon.mockResolvedValue({
    FEXGetPARAM_MONResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_Mon: [{ Mon_Ds: 'Dolar Estadounidense', Mon_Id: 'DOL' }] },
    },
  });
  sdk.wsfex.getParamDstPais.mockResolvedValue({
    FEXGetPARAM_DST_paisResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_DST_pais: [{ DST_Codigo: 212, DST_Ds: 'ESTADOS UNIDOS' }] },
    },
  });
  sdk.wsfex.getParamDstCuit.mockResolvedValue({
    FEXGetPARAM_DST_CUITResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: {
        ClsFEXResponse_DST_cuit: [{ DST_CUIT: 55000002126, DST_Ds: 'ESTADOS UNIDOS - Persona Jurídica' }],
      },
    },
  });
  sdk.wsfex.getParamIncoterms.mockResolvedValue({
    FEXGetPARAM_IncotermsResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_Inc: [{ Inc_Ds: 'Free on Board', Inc_Id: 'FOB' }] },
    },
  });
  sdk.wsfex.getParamIdiomas.mockResolvedValue({
    FEXGetPARAM_IdiomasResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_Idi: [{ Idi_Ds: 'Español', Idi_Id: 1 }] },
    },
  });
  sdk.wsfex.getParamUMed.mockResolvedValue({
    FEXGetPARAM_UMedResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: { ClsFEXResponse_UMed: [{ Umed_Ds: 'unidades', Umed_Id: 7 }] },
    },
  });
  sdk.wsfex.getParamMonConCotizacion.mockResolvedValue({
    FEXGetPARAM_MON_CON_COTIZACIONResult: {
      ...NO_FEX_ERROR,
      FEXResultGet: {
        ClsFEXResponse_Mon_CON_Cotizacion: [{ Fecha_ctz: '16/11/2026', Mon_Id: 'DOL', Mon_ctz: 1450.25 }],
      },
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Config y certificados en una carpeta temporal.
// ---------------------------------------------------------------------------------------------------------------

const keyPair = generateKeyPairSync('rsa', {
  modulusLength: 1024,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

/** Otra clave, para un certificado que no corresponde a la configurada. */
const otherKeyPair = generateKeyPairSync('rsa', {
  modulusLength: 1024,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

/**
 * Un certificado como los de ARCA testing (emisor "Computadores Test", CUIT en `serialNumber`), con el vencimiento
 * pedido. Vence a las 15 UTC: el mismo dia en Buenos Aires.
 */
function certificate(
  notAfter: string,
  options: { readonly cuit?: number; readonly issuer?: string; readonly otherKey?: boolean } = {},
): string {
  const cert = forge.pki.createCertificate();
  const pair = options.otherKey ? otherKeyPair : keyPair;

  cert.publicKey = forge.pki.publicKeyFromPem(pair.publicKey);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T15:00:00Z');
  cert.validity.notAfter = new Date(`${notAfter}T15:00:00Z`);
  cert.setSubject([
    { name: 'commonName', value: 'arcli' },
    { name: 'serialNumber', value: `CUIT ${options.cuit ?? CUIT}` },
  ]);
  cert.setIssuer([
    { name: 'commonName', value: options.issuer ?? 'Computadores Test' },
    { name: 'organizationName', value: 'AFIP' },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(pair.privateKey) as forge.pki.rsa.PrivateKey, forge.md.sha256.create());

  return forge.pki.certificateToPem(cert);
}

let VALID_CERT = '';

beforeAll(() => {
  VALID_CERT = certificate('2027-11-17');
});

let configDir = '';

interface Setup {
  /** Claves de config.json (la forma guardada, no la publica), sobre las de siempre. */
  readonly config?: Record<string, unknown>;
  /** El certificado de testing; por defecto, uno que vence en un año. */
  readonly cert?: string;
  /** No se pudo escribir stdout (disco lleno), como lo reporta `index.ts`. */
  readonly lostStdout?: boolean;
  /** Sin config.json, o con este texto tal cual. */
  readonly rawConfig?: string;
}

function prepareConfig(setup: Setup): void {
  writeFileSync(join(configDir, 'testing.crt'), setup.cert ?? VALID_CERT);
  // En 0600: legible por otros, `config revisar` suma un aviso que en Windows no sale.
  writeFileSync(join(configDir, 'testing.key'), keyPair.privateKey, { mode: 0o600 });

  if (setup.rawConfig !== undefined) {
    writeFileSync(join(configDir, 'config.json'), setup.rawConfig);

    return;
  }

  writeFileSync(
    join(configDir, 'config.json'),
    JSON.stringify({
      cert: { testing: join(configDir, 'testing.crt') },
      cuit: String(CUIT),
      exportacion: { actividad: 620100 },
      key: { testing: join(configDir, 'testing.key') },
      pdf: 'nunca',
      puntoVentaPorDefecto: 3,
      ...setup.config,
    }),
  );
}

const LIST_KEYS = ['atajo', 'comprobante', 'tipoArca', 'comprobantes', 'entorno', 'puntoVenta'];

/** Un comprobante de `ultimos` que existe y no se pudo leer: solo estas claves. */
const UNREADABLE = (numero: number, cae: string) => ({
  cae,
  error: 'No se pudieron leer los datos que devolvió ARCA.',
  numero,
  origen: 'arca',
});

/**
 * La fila en su lugar, con su CAE (lo único que se sabe de ella); las legibles van sin CAE, que se ve con `consultar`.
 */
function expectUnreadableRow(stdout: string, number: string, cae: string): void {
  const rows = stdout.split('\n').filter((row) => /\d{5}-\d{8} {2}/.test(row));
  const row = rows.find((candidate) => candidate.includes(number)) ?? '';

  expect(row).toMatch(new RegExp(`${number}  No se pudieron leer sus datos \\S ${cae}`));
  expect(rows.filter((candidate) => candidate.includes('CAE '))).toEqual([row]);
}

function writeInput(name: string, content: unknown): string {
  const path = join(configDir, name);

  writeFileSync(path, JSON.stringify(content));

  return path;
}

/** Una carpeta donde va un archivo. */
function makeFolder(): string {
  const path = join(configDir, 'carpeta');

  mkdirSync(path);

  return path;
}

// ---------------------------------------------------------------------------------------------------------------
// El comando entero, como `index.ts`.
// ---------------------------------------------------------------------------------------------------------------

async function runCli(
  args: readonly string[],
  options: { readonly lostStdout?: boolean } = {},
): Promise<{ code: number; stderr: string; stdout: string }> {
  let stdout = '';
  let stderr = '';

  run.sentBefore = sentCount();
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);

    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);

    return true;
  });

  const argv = ['node', 'arcli', ...args];
  // Los paneles de stderr (el aviso del certificado) se ajustan al ancho de la terminal y llevan color si es una:
  // sin terminal, como en CI.
  const columns = [process.stdout.columns, process.stderr.columns] as const;

  process.stdout.columns = 0;
  process.stderr.columns = 0;
  process.env.NO_COLOR = '1';

  const failures: OutputFailures = new Map(
    options.lostStdout ? [['stdout', Object.assign(new Error('write'), { code: 'ENOSPC' })]] : [],
  );

  try {
    await createProgram().parseAsync(argv);
    reportOutputFailure(failures, { commandError: undefined, json: options.lostStdout === true });
  } catch (error) {
    process.exitCode = reportCliError(error, shouldPrintErrorAsJson(argv), failures);
  } finally {
    [process.stdout.columns, process.stderr.columns] = columns;
    delete process.env.NO_COLOR;
    vi.mocked(process.stdout.write).mockRestore();
    vi.mocked(process.stderr.write).mockRestore();
  }

  const code = Number(process.exitCode ?? 0);

  return { code, stderr, stdout };
}

/**
 * La carpeta temporal cambia en cada corrida: en el archivo dorado se ve como `<config>`. En Windows la ruta usa `\`
 * (y `\\` dentro de un JSON): se buscan esas formas y lo que sigue a `<config>` pasa a `/`, asi el archivo es el mismo
 * en todos los sistemas.
 */
function normalize(text: string): string {
  const paths = [...new Set([realpathSync(configDir), realpathSync.native(configDir), configDir])];
  const forms = paths.flatMap((path) => [path.replaceAll('\\', '\\\\'), path]);

  return (
    forms
      .reduce((result, path) => result.split(path).join('<config>'), text)
      // El id de la cola es al azar.
      .replace(/("pendiente": )"[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}"/g, '$1"<id>"')
      // También el del comando, que un panel puede partir en dos renglones: del mismo largo, para no correrlos.
      .replace(/(pendientes[\s│┃]+reintentar[\s│┃]+)[\da-f]{8}\b/g, (_match, command: string) => `${command}1a2b3c4d`)
      .replace(/-----BEGIN CERTIFICATE REQUEST-----.*?-----END CERTIFICATE REQUEST-----/g, '<csr>')
      .replaceAll(`"${pdfRendererVersion()}"`, '"<versión de @arcli/pdf>"')
      .replace(/<config>(?:\\{1,2}[\w.-]+)+/g, (match) => match.replace(/\\{1,2}/g, '/'))
  );
}

/** El id de su fila en la cola: va siempre que se pudo guardar. */
const PENDING_ID: unknown = expect.stringMatching(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);

/** Como seguir con uno que quedo en la cola: su id corto y su entorno. */
const RETRY_COMMAND = /`arcli pendientes reintentar [\da-f]{8} --testing`/;

async function golden(name: string, args: readonly string[], setup: Setup = {}): Promise<void> {
  prepareConfig(setup);

  const result = await runCli(args, setup);
  const text = [
    `$ arcli ${args.map((arg) => normalize(arg)).join(' ')}`,
    `exit: ${result.code}`,
    '--- stdout ---',
    normalize(result.stdout),
    '--- stderr ---',
    normalize(result.stderr),
  ].join('\n');

  await expect(text).toMatchFileSnapshot(`__golden__/${name}.txt`);
}

beforeEach(() => {
  // Con nombre fijo adentro de la temporal: algunos mensajes acortan la ruta a `.../config/archivo`.
  // En la carpeta del usuario (la temporal del setup), como en la realidad: afuera, en Windows, la clave suma un aviso.
  configDir = join(mkdtempSync(join(homedir(), 'arcli-golden-')), 'config');
  mkdirSync(configDir);
  vi.stubEnv('ARCLI_CONFIG_DIR', configDir);
  process.exitCode = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetSdk();
  resetEmittedInThisRun();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Vuelve al ARCLI_CONFIG_DIR temporal del setup, no a la carpeta real.
  vi.unstubAllEnvs();
  process.exitCode = 0;
  rmSync(dirname(configDir), { force: true, recursive: true });
});

// ---------------------------------------------------------------------------------------------------------------
// Casos
// ---------------------------------------------------------------------------------------------------------------

/** Una Factura A recibida de `CLIENT_CUIT`, con el CUIT de la config como receptor. */
const CONSTATAR = [
  'constatar',
  'fa',
  '3-1234',
  '--emisor',
  String(CLIENT_CUIT),
  '-f',
  '10/11/2026',
  '-m',
  '12.100',
  '--cae',
  '76463926585341',
  '--cuit',
  String(CUIT),
];
const FC = ['fc', '-m', '1000', '--cs', '--cfinal'];
const FA = ['fa', '-m', '12100', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const FB = ['fb', '-m', '12100', '--cs', '--cfinal'];
const FCEA = [
  'fcea',
  '-m',
  '5000000',
  '--cs',
  '--cuit',
  String(CLIENT_CUIT),
  '--ir-ri',
  '--cbu',
  '0110599520000012345678',
];
const NCC = [
  'ncc',
  '-m',
  '1000',
  '--cs',
  '--cfinal',
  '--ac',
  'fc',
  '--apv',
  '3',
  '--ar',
  '12',
  '--acuit',
  String(CUIT),
];
const FE = [
  'fe',
  // Con los flags nuevos: `--cliente` con un nombre y `--domicilio-cliente` están deprecados (CLIENTES-1 PR 3).
  ...['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  // Sin `-m`, deprecado en la E: el total es la suma de los ítems.
  ...['--item', '001|Servicios de consultoría|1|1500|unidad'],
];
const FE_GOODS = [
  ...FE,
  '--tipo-expo',
  '1',
  '--incoterm',
  'FOB',
  '--permiso-existente',
  '--permiso',
  '26001EC01000123A',
];
const NCE = ['nce', '--item', 'Según detalle|1|500', '--ar', '1', '--apv', '4', '--pv', '4'];

function batchItem(montoTotal: number, extra: Record<string, unknown> = {}) {
  return {
    concepto: 'servicios',
    ivaReceptor: 'consumidor-final',
    montoTotal,
    tipoDocumento: 'consumidor-final',
    ...extra,
  };
}

describe('A, B y C', () => {
  it('fc vista previa', () => golden('fc-previsualizar', [...FC, '--previsualizar', '--json']));
  it('fc sin flag de emision queda en vista previa', () => golden('fc-sin-flag', [...FC, '--json']));
  it('fc aprobada', () => golden('fc-aprobada', [...FC, '--emitir', '--json']));
  it('fc aprobada con --bruto', () => golden('fc-aprobada-bruto', [...FC, '--emitir', '--json', '--bruto']));
  it('fc vista previa con --bruto', () =>
    golden('fc-previsualizar-bruto', [...FC, '--previsualizar', '--json', '--bruto']));
  it('fa aprobada, con el padron', () => golden('fa-aprobada', [...FA, '--emitir', '--json']));
  it('fb aprobada', () => golden('fb-aprobada', [...FB, '--emitir', '--json']));
  it('rc aprobado', () => golden('rc-aprobado', ['rc', '-m', '1000', '--cs', '--cfinal', '--emitir', '--json']));

  it('fc observada: aprobada con observaciones y eventos', () => {
    sdk.wsfe.createVoucher.mockImplementation(
      wsfeAnswer('A', {
        events: [{ Code: 35, Msg: 'Se actualizaron los parametros de facturacion.' }],
        observations: [{ Code: 10217, Msg: 'El credito fiscal discriminado sera de uso exclusivo del receptor.' }],
      }),
    );

    return golden('fc-observada', [...FC, '--emitir', '--json']);
  });

  it('fc rechazada por ARCA: stdout y exit 2', () => {
    sdk.wsfe.createVoucher.mockImplementation(
      wsfeAnswer('R', {
        errors: [{ Code: 10016, Msg: 'El campo CbteFch no puede ser anterior a la fecha del ultimo comprobante.' }],
        observations: [{ Code: 10243, Msg: 'Condicion IVA receptor no valida.' }],
      }),
    );

    return golden('fc-rechazada', [...FC, '--emitir', '--json']);
  });

  it('fc rechazada con --bruto', () => {
    sdk.wsfe.createVoucher.mockImplementation(
      wsfeAnswer('R', { observations: [{ Code: 10243, Msg: 'Condicion IVA receptor no valida.' }] }),
    );

    return golden('fc-rechazada-bruto', [...FC, '--emitir', '--json', '--bruto']);
  });

  it('fc en dolares con la cotizacion de ARCA', () =>
    golden('fc-dolares', [...FC, '--mda', 'USD', '--previsualizar', '--json']));
  it('ncc vista previa con el asociado', () => golden('ncc-previsualizar', [...NCC, '--previsualizar', '--json']));
  it('ncc con el asociado sin verificar: aviso, no "ARCA no tiene" (ERR-1)', () => {
    sdk.generic.call.mockImplementation(failingQuery());
    sdk.wsfe.getSalesPoints.mockResolvedValue({
      resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', nro: 3 }] },
    });

    return golden('ncc-asociado-sin-verificar', [...NCC, '--previsualizar', '--json']);
  });
  it('ncc sobre un asociado de otro sistema, con un error que no es el 602 (REGLAS-1, ERR-1)', () => {
    sdk.generic.call.mockImplementation(failingQuery());
    sdk.wsfe.getSalesPoints.mockResolvedValue({
      resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', nro: 3 }] },
    });

    return golden('ncc-asociado-otro-sistema', [
      ...NCC.map((arg, index) => (NCC[index - 1] === '--apv' ? '50' : arg)),
      '--previsualizar',
      '--json',
    ]);
  });
  it('ncc por --cargar sobre un asociado de otro sistema, con un error que no es el 602', () => {
    sdk.generic.call.mockImplementation(failingQuery());
    sdk.wsfe.getSalesPoints.mockResolvedValue({
      resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', nro: 3 }] },
    });

    return golden('ncc-cargar-otro-sistema', [
      'ncc',
      '--cargar',
      writeInput('nota.json', {
        comprobanteAsociado: { atajo: 'fc', cuit: String(CUIT), numero: 12, puntoVenta: 50 },
        concepto: 'servicios',
        ivaReceptor: 'consumidor-final',
        montoTotal: 1000,
        tipoDocumento: 'consumidor-final',
      }),
      '--previsualizar',
      '--json',
    ]);
  });
  it('ncc aprobada', () => golden('ncc-aprobada', [...NCC, '--emitir', '--json']));

  it('nda aprobada', () =>
    golden('nda-aprobada', [
      ...['nda', '-m', '1210', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
      ...['--ac', 'fa', '--apv', '3', '--ar', '12', '--acuit', String(CUIT), '--emitir', '--json'],
    ]));

  it('el aviso del certificado por vencer va en avisos y en stderr', () =>
    golden('fc-certificado-por-vencer', [...FC, '--emitir', '--json'], { cert: certificate('2026-11-27') }));

  it('fc con --exportar-pdf sin los datos del emisor: pdf.error, exit 0', () =>
    golden('fc-pdf-sin-emisor', [...FC, '--emitir', '--exportar-pdf', '--json'], { config: { emisor: {} } }));
});

describe('FCE', () => {
  it('fcea vista previa', () => golden('fcea-previsualizar', [...FCEA, '--previsualizar', '--json']));
  it('fcea aprobada', () => golden('fcea-aprobada', [...FCEA, '--emitir', '--json']));

  it('ncea aprobada con el asociado', () => {
    sdk.generic.call.mockImplementation(
      consulting(issuedVoucher({ DocNro: CLIENT_CUIT, DocTipo: 80, ImpTotal: 5000000 })),
    );

    return golden('ncea-aprobada', [
      ...['ncea', '-m', '1000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
      ...['--ac', 'fcea', '--apv', '3', '--ar', '12', '--emitir', '--json'],
    ]);
  });
});

describe('lotes', () => {
  it('lote en vista previa: un array', () =>
    golden('lote-previsualizar', [
      'fc',
      '--cargar',
      writeInput('lote.json', [batchItem(1000), batchItem(2000)]),
      '--json',
    ]));

  it('lote emitido con --bruto', () =>
    golden('lote-aprobado-bruto', [
      ...[
        'fc',
        '--cargar',
        writeInput('lote.json', [batchItem(1000, { emitir: true }), batchItem(2000, { emitir: true })]),
      ],
      ...['--json', '--bruto'],
    ]));

  it('lote cortado: los emitidos en stdout y BATCH_EMISSION_ERROR en stderr', () => {
    sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockRejectedValueOnce(new Error('socket hang up'));

    return golden('lote-cortado', [
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000), batchItem(3000)])],
      ...['--emitir', '--json'],
    ]);
  });

  it('lote cortado antes de emitir (ultimo numero)', () => {
    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockRejectedValueOnce(new Error('ECONNRESET'));

    return golden('lote-cortado-antes-de-emitir', [
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)])],
      ...['--emitir', '--json'],
    ]);
  });

  it('lote con un rechazado: exit 2', () => {
    sdk.wsfe.createVoucher
      .mockImplementationOnce(wsfeAnswer('A'))
      .mockImplementationOnce(
        wsfeAnswer('R', { observations: [{ Code: 10243, Msg: 'Condicion IVA receptor no valida.' }] }),
      );

    return golden('lote-con-rechazado', [
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)])],
      ...['--emitir', '--json'],
    ]);
  });

  it('BATCH_VALIDATION_ERROR', () =>
    golden('error-batch-validation', [
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(-5), { montoTotal: 10 }])],
      '--json',
    ]));
});

describe('códigos en el lote y causa del error (ERR-5 y ERR-6)', () => {
  const ITEM = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1000 };
  const NCEA = [
    ...['ncea', '-m', '1000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
    ...['--ac', 'fcea', '--apv', '3', '--ar', '12', '--previsualizar'],
  ];
  const FA_PADRON = ['fa', '-m', '12100', '--cs', '--cuit', String(CLIENT_CUIT), '--previsualizar'];

  interface JsonError {
    readonly codigo: string;
    readonly detalles: Record<string, unknown> | null;
    readonly error: string;
    readonly sugerencia: string | null;
  }

  async function jsonError(args: readonly string[]): Promise<JsonError> {
    prepareConfig({});

    return JSON.parse((await runCli([...args, '--json'])).stderr) as JsonError;
  }

  async function panel(args: readonly string[]): Promise<string> {
    prepareConfig({});

    return (await runCli(args)).stderr;
  }

  const CASES: ReadonlyArray<{
    readonly arrange?: () => void;
    readonly codigo: string;
    readonly command: string;
    readonly item: Record<string, unknown>;
    readonly name: string;
    readonly sugerencia?: RegExp;
  }> = [
    {
      codigo: 'INPUT_VALIDATION_ERROR',
      command: 'fa',
      item: { ...ITEM, ivaReceptor: 'responsable-inscripto', numeroDocumento: 20123456, tipoDocumento: 'dni' },
      name: 'una regla con sugerencia',
      sugerencia: /emití el comprobante B/,
    },
    {
      codigo: 'INPUT_VALIDATION_ERROR',
      command: 'fc',
      item: { ...ITEM, montoTotal: undefined },
      name: 'el esquema (falta el monto)',
    },
    {
      codigo: 'INPUT_VALIDATION_ERROR',
      command: 'fc',
      item: { ...ITEM, montototal: 1 },
      name: 'el JSON mal escrito',
    },
    {
      arrange: () => sdk.wsfe.getQuotation.mockRejectedValue(new Error('connect ETIMEDOUT')),
      codigo: 'UNEXPECTED_ERROR',
      command: 'fc',
      item: { ...ITEM, codigoMoneda: 'USD' },
      name: 'la red caída al consultar la cotización',
    },
    {
      arrange: () => sdk.wsfe.getQuotation.mockRejectedValue(new Error('ns1:coe.alreadyAuthenticated: ya posee un TA')),
      codigo: 'TRANSIENT_ERROR',
      command: 'fc',
      item: { ...ITEM, codigoMoneda: 'USD' },
      name: 'un error pasajero de ARCA',
      sugerencia: /Esperá un par de minutos/,
    },
    {
      arrange: () => sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT')),
      codigo: 'INPUT_VALIDATION_ERROR',
      command: 'fa',
      item: { concepto: 'servicios', montoTotal: 1000, numeroDocumento: CLIENT_CUIT, tipoDocumento: 'cuit' },
      name: 'el padrón caído sin IVA receptor',
    },
  ];

  it.each(CASES)('$name: lo mismo en el lote que solo', async ({ arrange, codigo, command, item, sugerencia }) => {
    arrange?.();

    const alone = await jsonError([command, '--cargar', writeInput('solo.json', item), '--previsualizar']);
    const batch = await jsonError([command, '--cargar', writeInput('lote.json', [item]), '--previsualizar']);
    const [entry] = (batch.detalles as { comprobantes: JsonError[] }).comprobantes;

    expect(entry).toEqual({
      codigo: alone.codigo,
      codigoCausa: (alone.detalles as { codigoCausa?: string } | null)?.codigoCausa,
      error: expect.any(String),
      indice: 1,
      sugerencia: alone.sugerencia,
    });
    expect(entry?.codigo).toBe(codigo);

    if (sugerencia) {
      expect(entry?.sugerencia).toMatch(sugerencia);
    } else {
      expect(entry?.sugerencia).toBeNull();
    }

    expect(batch).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      error: `1 de 1 comprobante del lote tiene errores. No se emitió ninguno.\n\n#1: ${entry?.error ?? ''}`,
      sugerencia: null,
    });
  });

  it.each([
    ['la red caída', 'connect ETIMEDOUT', 'UNEXPECTED_ERROR'],
    ['un error pasajero', 'ns1:coe.alreadyAuthenticated: ya posee un TA', 'TRANSIENT_ERROR'],
    ['sin autorizar', 'ns1:cms.cert.notAuthorized', 'PADRON_SERVICE_NOT_AUTHORIZED'],
  ])('padrón, sin IVA receptor, con %s: detalles.codigoCausa', async (_case, message, codigoCausa) => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error(message));

    const error = await jsonError(FA_PADRON);

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', sugerencia: null });
    expect(error.error).toMatch(/^Falta IVA receptor\. No se pudo consultar el padrón de ARCA: /);
    expect(error.detalles).toEqual({ codigoCausa });

    const text = await panel(FA_PADRON);

    expect(text).not.toContain('codigoCausa');
    expect(text).not.toContain(codigoCausa);
  });

  it.each([
    ['la red caída', () => sdk.generic.call.mockRejectedValue(new Error('connect ETIMEDOUT')), 'UNEXPECTED_ERROR'],
    [
      'un error pasajero',
      () => sdk.generic.call.mockRejectedValue(new Error('(502) Transacción Activa')),
      'TRANSIENT_ERROR',
    ],
    [
      'sin autorizar',
      () => sdk.generic.call.mockRejectedValue(new Error('ns1:coe.notAuthorized')),
      'WSFE_SERVICE_NOT_AUTHORIZED',
    ],
    [
      'un error de ARCA en un punto de venta de otro sistema',
      () => {
        sdk.generic.call.mockImplementation(failingQuery());
        sdk.wsfe.getSalesPoints.mockResolvedValue({
          resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE - RECE', fchBaja: 'NULL', nro: 9 }] },
        });
      },
      'ARCA_VOUCHER_QUERY_ERROR',
    ],
    [
      'un error de ARCA en un punto de venta que no se puede clasificar',
      () => {
        sdk.generic.call.mockImplementation(failingQuery());
        sdk.wsfe.getSalesPoints.mockRejectedValue(new Error('timeout'));
      },
      'ARCA_VOUCHER_QUERY_ERROR',
    ],
  ])('nota FCE sin --afecha con %s: detalles.codigoCausa', async (_case, arrange, codigoCausa) => {
    arrange();

    const error = await jsonError(NCEA);

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', sugerencia: expect.stringContaining('--afecha') });
    expect(error.error).toMatch(/^No se pudo consultar/);
    expect(error.detalles).toEqual({ codigoCausa });

    const text = await panel(NCEA);

    expect(text).not.toContain('codigoCausa');
    expect(text).not.toContain(codigoCausa);
  });

  it('ARCA no tiene el asociado: no hubo falla, sin causa', async () => {
    sdk.generic.call.mockImplementation(consulting(null));

    await expect(jsonError(NCEA)).resolves.toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: null });
  });
});

describe('ARCA contesta a la emisión algo que no se puede leer (ERR-16)', () => {
  const RC = ['rc', '-m', '1000', '--cs', '--cfinal'];
  const NCEA = [
    ...['ncea', '-m', '1000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
    ...['--ac', 'fcea', '--apv', '3', '--ar', '12'],
  ];
  const FE_APPROVABLE = [...FE, '--cuit-pais', '55000002126', '--pv', '4'];
  const CAE = '76463926585341';
  const CAE_E = '76463926585399';
  const CAUSE = "hubo un error inesperado al emitir (Cannot read properties of undefined (reading 'FeDetResp'))";
  const CAE_CAUSE = 'el CAE de la respuesta no es un texto ni un número';
  const ONE = { Code: 1, Msg: 'x' };
  const HELLO = { codigo: null, mensaje: 'hola' };
  /** Lo que tira el SDK si ARCA contesta vacío (ver `arca-sdk.emission.test.ts`). */
  const SDK_EMPTY = new TypeError("Cannot read properties of undefined (reading 'FeDetResp')");

  type Answer = (request: WsfeRequest) => Promise<unknown>;

  /** La respuesta aprobada, con estas claves en la raiz, en el detalle y en lo que arma el SDK. */
  function approvedWith(
    root: Record<string, unknown>,
    detail: Record<string, unknown> = {},
    sdkResult: Record<string, unknown> = {},
  ): Answer {
    return async (request) => {
      const answer = await wsfeAnswer('A')(request);
      const [first] = answer.response.FeDetResp.FECAEDetResponse;

      return {
        ...answer,
        response: { ...answer.response, ...root, FeDetResp: { FECAEDetResponse: [{ ...first, ...detail }] } },
        ...sdkResult,
      };
    };
  }

  /** Un detalle suelto, sin lista: el SDK lee `[0]` y devuelve el CAE vacío. */
  const singleDetail: Answer = async (request) => {
    const answer = await wsfeAnswer('A')(request);

    return {
      cae: '',
      caeFchVto: '',
      response: { ...answer.response, FeDetResp: { FECAEDetResponse: answer.response.FeDetResp.FECAEDetResponse[0] } },
    };
  };

  const UNREADABLE: ReadonlyArray<readonly [string, Answer, string]> = [
    ['el SDK no la pudo leer', async () => Promise.reject(SDK_EMPTY), CAUSE],
    // Como rechaza node-soap ante HTML o XML cortado: no es un `Error`.
    [
      'XML inválido',
      async () => Promise.reject({ Fault: { faultstring: 'Invalid XML' }, body: 'secreto' }),
      'hubo un error inesperado al emitir (Invalid XML)',
    ],
    ['un rechazo sin motivo', async () => Promise.reject({ Fault: {} }), 'hubo un error inesperado al emitir'],
    ['un rechazo vacío', async () => Promise.reject(undefined), 'hubo un error inesperado al emitir'],
    ['el CAE no es un texto ni un número', approvedWith({}, {}, { cae: { valor: CAE } }), CAE_CAUSE],
  ];

  /** Un dato accesorio con otra forma: el CAE se ve igual. */
  const READABLE: ReadonlyArray<readonly [string, Answer, Record<string, unknown>]> = [
    ['un evento suelto', approvedWith({ Events: { Evt: ONE } }), { eventos: [{ ...ONE, codigo: 1, mensaje: 'x' }] }],
    ['un evento nulo', approvedWith({ Events: { Evt: [null] } }), { eventos: [] }],
    ['un evento de texto', approvedWith({ Events: { Evt: 'hola' } }), { eventos: [HELLO] }],
    [
      'una observación suelta',
      approvedWith({}, { Observaciones: { Obs: ONE } }),
      { estado: 'observado', observaciones: ['x'] },
    ],
    ['una observación nula', approvedWith({}, { Observaciones: { Obs: [null] } }), { observaciones: [] }],
    ['una observación de texto', approvedWith({}, { Observaciones: { Obs: ['x'] } }), { observaciones: [] }],
    [
      'una observación con un mensaje que no es texto',
      approvedWith({}, { Observaciones: { Obs: [{ Code: 1, Msg: {} }] } }),
      { observaciones: [] },
    ],
    ['el vencimiento como número', approvedWith({}, {}, { caeFchVto: 20261127 }), { caeVencimiento: '20261127' }],
    ['un vencimiento que no es una fecha', approvedWith({}, {}, { caeFchVto: 'x' }), { caeVencimiento: null }],
    ['un vencimiento imposible', approvedWith({}, {}, { caeFchVto: '20261399' }), { caeVencimiento: null }],
    ['un vencimiento que es un objeto', approvedWith({}, {}, { caeFchVto: {} }), { caeVencimiento: null }],
    ['el CAE como número', approvedWith({}, {}, { cae: Number(CAE) }), {}],
    ['un resultado que no es texto', approvedWith({}, { Resultado: {} }), { estado: 'observado', resultado: null }],
    ['el detalle suelto, que el SDK pierde', singleDetail, { caeVencimiento: '20261127' }],
  ];

  const READABLE_E: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>]> = [
    ['los motivos en una lista', { Motivos_Obs: ['x', null] }, { estado: 'observado', observaciones: ['x'] }],
    ['los motivos en un objeto', { Motivos_Obs: {} }, { estado: 'aprobado', observaciones: [] }],
    ['el CAE como número', { Cae: Number(CAE_E) }, {}],
    ['el vencimiento como número', { Fch_venc_Cae: 20261127 }, { caeVencimiento: '20261127' }],
    ['un vencimiento que no es una fecha', { Fch_venc_Cae: {} }, { caeVencimiento: null }],
    ['un vencimiento imposible', { Fch_venc_Cae: '20261399' }, { caeVencimiento: null }],
    ['un resultado que no es texto', { Resultado: {} }, { estado: 'observado', resultado: null }],
  ];

  /** `FEXAuthorize` aprobada, con estas claves en `FEXResultAuth` y en la raiz. */
  function approvedExport(authorization: Record<string, unknown>, root: Record<string, unknown> = {}) {
    return async (request: Parameters<ReturnType<typeof wsfexAnswer>>[0]) => {
      const { FEXAuthorizeResult: result } = await wsfexAnswer('A')(request);

      return {
        FEXAuthorizeResult: { ...result, ...root, FEXResultAuth: { ...result.FEXResultAuth, ...authorization } },
      };
    };
  }

  async function uncertain(args: readonly string[]): Promise<Record<string, unknown>> {
    prepareConfig({});

    const result = await runCli([...args, '--emitir', '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  /** Lo emite en JSON y en la terminal: el CAE se ve en los dos. */
  async function showsCae(args: readonly string[], cae: string, code = 0): Promise<Record<string, unknown>> {
    prepareConfig({});

    const text = await runCli([...args, '--emitir']);

    expect(text).toMatchObject({ code, stderr: '' });
    expect(text.stdout).toContain(cae);
    process.exitCode = 0;

    const json = await runCli([...args, '--emitir', '--json']);

    expect(json).toMatchObject({ code, stderr: '' });

    return JSON.parse(json.stdout) as Record<string, unknown>;
  }

  it.each(UNREADABLE)('fc, %s: EMISSION_UNCERTAIN con el comando para resolverlo', async (_name, answer, causa) => {
    sdk.wsfe.createVoucher.mockImplementation(answer);

    expect(await uncertain(FC)).toEqual({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: { causa, entorno: 'testing', numero: 42, pendiente: PENDING_ID, puntoVenta: 3, tipoArca: 11 },
      error: `No se pudo confirmar la emisión: ${causa}`,
      sugerencia: expect.stringMatching(RETRY_COMMAND),
    });
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
  });

  it.each(UNREADABLE)('fc en la terminal, %s: el mismo error', async (_name, answer) => {
    sdk.wsfe.createVoucher.mockImplementation(answer);
    prepareConfig({});

    const result = await runCli([...FC, '--emitir']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('EMISIÓN SIN CONFIRMAR');
    expect(result.stderr.replace(/[│┃\s]+/g, ' ')).toMatch(RETRY_COMMAND);
  });

  it.each(READABLE)('fc, %s: se ve el CAE', async (_name, answer, expected) => {
    sdk.wsfe.createVoucher.mockImplementation(answer);

    expect(await showsCae(FC, CAE)).toMatchObject({ cae: CAE, numero: 42, ...expected });
  });

  // Manda el CAE (ERR-20): está emitido, con el error a la vista.
  it.each<[string, unknown, unknown[]]>([
    ['un error suelto', ONE, [{ ...ONE, codigo: 1, mensaje: 'x' }]],
    ['un error nulo', [null], [{ codigo: null, mensaje: 'ARCA no informó el detalle.' }]],
    ['un error de texto', 'hola', [HELLO]],
  ])('fc, %s junto con un CAE: se ve el CAE', async (_name, Err, errores) => {
    sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Errors: { Err } }));

    expect(await showsCae(FC, CAE)).toMatchObject({ cae: CAE, errores, estado: 'observado', resultado: 'A' });
  });

  it.each<[string, () => void, readonly string[]]>([
    ['fc', () => sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, {}, { caeFchVto: {} })), FC],
    ['fe', () => sdk.wsfex.authorize.mockImplementation(approvedExport({ Fch_venc_Cae: {} })), FE_APPROVABLE],
  ])('%s con --exportar-pdf y sin el vencimiento: el CAE, y por qué no hay PDF', async (_name, answer, args) => {
    const render = vi.fn();

    mockPdfRender(render);
    answer();
    prepareConfig({
      config: {
        emisor: { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Yo' },
        pdfCarpeta: configDir,
      },
    });

    const result = await runCli([...args, '--emitir', '--exportar-pdf', '--json']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({
      cae: expect.stringMatching(/^764639265853/),
      pdf: {
        error: {
          codigo: 'PDF_GENERATION_ERROR',
          mensaje: 'ARCA no informó el vencimiento del CAE: no se puede generar el PDF. El comprobante está emitido.',
        },
      },
    });
    expect(render).not.toHaveBeenCalled();
  });

  it('en un lote, un evento suelto no corta ni pierde ningún CAE', async () => {
    sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Events: { Evt: ONE } }));
    prepareConfig({});

    const result = await runCli([
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), '--emitir', '--json'],
    ]);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject([{ cae: CAE }, { cae: CAE }]);
  });

  it.each<[string, string[]]>([
    ['fa', FA],
    ['fb', FB],
    ['fcea', FCEA],
    ['rc', RC],
    ['ncc', NCC],
    ['ncea', NCEA],
  ])('%s', async (shortcut, args) => {
    sdk.wsfe.createVoucher.mockRejectedValue(SDK_EMPTY);
    sdk.generic.call.mockImplementation(
      consulting(issuedVoucher(shortcut === 'ncea' ? { DocNro: CLIENT_CUIT, DocTipo: 80, ImpTotal: 5000000 } : {})),
    );

    expect(await uncertain(args)).toMatchObject({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: { causa: CAUSE, numero: 42 },
      sugerencia: expect.stringMatching(RETRY_COMMAND),
    });
  });

  it.each<[string, () => Promise<unknown>, string]>([
    [
      'XML inválido',
      async () => Promise.reject({ Fault: { faultstring: 'Invalid XML' } }),
      'hubo un error inesperado al emitir (Invalid XML)',
    ],
    [
      'el CAE no es un texto ni un número',
      async () => ({ FEXAuthorizeResult: { FEXResultAuth: { Cae: {} } } }),
      CAE_CAUSE,
    ],
    ['un error interno adentro de la llamada', async () => Promise.reject(SDK_EMPTY), CAUSE],
  ])('fe, %s: EMISSION_UNCERTAIN con su número y su solicitud', async (_name, answer, causa) => {
    sdk.wsfex.authorize.mockImplementation(answer);

    expect(await uncertain(FE_APPROVABLE)).toEqual({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: {
        causa,
        entorno: 'testing',
        idSolicitud: 42,
        numero: 8,
        pendiente: PENDING_ID,
        puntoVenta: 4,
        tipoArca: 19,
      },
      error: `No se pudo confirmar la emisión: ${causa}`,
      sugerencia: expect.stringMatching(RETRY_COMMAND),
    });
    expect(sdk.wsfex.authorize).toHaveBeenCalledTimes(1);
  });

  it.each(READABLE_E)('fe, %s: se ve el CAE', async (_name, authorization, expected) => {
    sdk.wsfex.authorize.mockImplementation(approvedExport(authorization));

    expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({ cae: CAE_E, ...expected });
  });

  it.each<[string, Record<string, unknown>]>([
    ['un evento sin texto', { FEXEvents: { EventCode: 1, EventMsg: {} } }],
    ['los eventos en una lista', { FEXEvents: [null, { EventCode: 1 }] }],
  ])('fe, %s: se ve el CAE y el evento, sin su detalle', async (_name, root) => {
    sdk.wsfex.authorize.mockImplementation(approvedExport({}, root));

    expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({
      cae: CAE_E,
      estado: 'aprobado',
      eventos: [{ codigo: 1, mensaje: 'ARCA no informó el detalle.' }],
    });
  });

  it('fe, un evento de texto: se ve el CAE y el evento', async () => {
    sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXEvents: 'hola' }));

    const json = await showsCae(FE_APPROVABLE, CAE_E);

    expect(json).toMatchObject({ cae: CAE_E, estado: 'aprobado' });
    expect(json.eventos).toEqual([HELLO]);
  });

  it('fe, un error de texto junto con un CAE: observado, como con código (ERR-20)', async () => {
    sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: 'hola' }));

    const json = await showsCae(FE_APPROVABLE, CAE_E);

    expect(json).toMatchObject({ cae: CAE_E, estado: 'observado' });
    expect(json.sugerencias).toEqual([expect.stringContaining('El comprobante está emitido')]);
    expect(json.errores).toEqual([HELLO]);
  });

  it('fe, un error sin texto junto con un CAE: observado, como con texto, y se ve el CAE (ERR-20)', async () => {
    sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: { ErrCode: 1, ErrMsg: {} } }));

    expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({ cae: CAE_E, estado: 'observado' });
  });

  it('fe, un rechazo con algo ilegible en lugar del CAE sigue siendo un rechazo', async () => {
    sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: {}, Resultado: 'R' }));
    prepareConfig({});

    const result = await runCli([...FE_APPROVABLE, '--emitir', '--json']);

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ cae: null, estado: 'rechazado' });
  });

  it.each(['nce', 'nde'])('%s', async (shortcut) => {
    sdk.wsfex.authorize.mockRejectedValue(SDK_EMPTY);

    expect(await uncertain([shortcut, ...NCE.slice(1)])).toMatchObject({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: { causa: CAUSE, idSolicitud: 42, numero: 8 },
      sugerencia: expect.stringMatching(RETRY_COMMAND),
    });
  });

  it.each<[string, Error]>([
    ['la red', new Error('socket hang up')],
    ['un timeout', new Error('timeout of 30000ms exceeded')],
    ['un SOAP fault', new Error('soap:Server: Error interno')],
    ['fetch', new TypeError('fetch failed', { cause: new Error('ECONNRESET') })],
    ['Node', Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL' })],
  ])('%s conserva su mensaje', async (_name, error) => {
    sdk.wsfe.createVoucher.mockRejectedValue(error);

    expect(await uncertain(FC)).toMatchObject({ codigo: 'EMISSION_UNCERTAIN', detalles: { causa: error.message } });
  });

  it('en un lote: sinConfirmar, corta y no reintenta', async () => {
    sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockRejectedValueOnce(SDK_EMPTY);

    await golden('lote-emision-ilegible', [
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000), batchItem(3000)])],
      ...['--emitir', '--json'],
    ]);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(2);
  });

  it('fc: el error entero', () => {
    sdk.wsfe.createVoucher.mockRejectedValue(SDK_EMPTY);

    return golden('error-emision-ilegible', [...FC, '--emitir', '--json']);
  });

  it('fe: el error entero', () => {
    sdk.wsfex.authorize.mockRejectedValue(SDK_EMPTY);

    return golden('error-fe-emision-ilegible', [...FE_APPROVABLE, '--emitir', '--json']);
  });

  // Antes de la llamada que emite no es incierto: sale su error y, en un lote, sin `sinConfirmar`.
  it.each<[string, () => unknown]>([
    ['el último número', () => sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('LoginFault'))],
    [
      'un error de ARCA por el último número',
      () => sdk.wsfe.getLastVoucher.mockResolvedValue({ errors: { err: [{ code: 600, msg: 'x' }] } }),
    ],
    ['el tope de numeración', () => sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: 99_999_999 })],
    ['un último número que no se puede leer', () => sdk.wsfe.getLastVoucher.mockResolvedValue(undefined)],
  ])('un lote cortado por %s no emitió y no trae sinConfirmar', async (_name, fail) => {
    fail();
    prepareConfig({});

    const result = await runCli([
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), '--emitir', '--json'],
    ]);

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'BATCH_EMISSION_ERROR',
      detalles: { fallo: 1, procesados: 0, sinProcesar: [1, 2], total: 2 },
    });
    expect(result.stderr).not.toContain('sinConfirmar');
    expect(result.stderr).not.toContain('numero');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  describe('se lee pero está incompleta (ERR-20)', () => {
    const INTERNAL = { Code: 501, Msg: 'Error interno de base de datos' };
    const VALIDATION = { Code: 10016, Msg: 'El número no es el próximo a autorizar' };
    const EMPTY_CAUSE = 'ARCA contestó sin CAE, sin resultado y sin errores';
    const INTERNAL_CAUSE = 'ARCA contestó sin CAE, sin resultado y con errores: 501 Error interno de base de datos';
    const result = (Resultado: unknown) => `ARCA contestó sin CAE, con el resultado ${String(Resultado)} y sin errores`;
    const empty = (response: Record<string, unknown>) => ({ cae: '', caeFchVto: '', response });
    const withErrors = (...Err: unknown[]) => empty({ Errors: { Err } });
    const withDetail = (detail: Record<string, unknown>, root: Record<string, unknown> = {}) =>
      empty({ ...root, FeDetResp: { FECAEDetResponse: [detail] } });

    const INCOMPLETE: ReadonlyArray<readonly [string, unknown, string]> = [
      ['vacía', empty({}), EMPTY_CAUSE],
      ['con el detalle vacío', withDetail({}), EMPTY_CAUSE],
      ['aprobada sin CAE', withDetail({ Resultado: 'A' }), result('A')],
      ['observada sin CAE', withDetail({ Resultado: 'O' }), result('O')],
      ['parcial sin CAE', withDetail({ Resultado: 'P' }), result('P')],
      [
        'aprobada sin CAE y con un error',
        withDetail({ Resultado: 'A' }, { Errors: { Err: [VALIDATION] } }),
        'ARCA contestó sin CAE, con el resultado A y con errores: 10016 El número no es el próximo a autorizar',
      ],
      [
        'aprobada sin CAE y con un error nulo',
        withDetail({ Resultado: 'A' }, { Errors: { Err: [null] } }),
        'ARCA contestó sin CAE, con el resultado A y con errores: ARCA no informó el detalle.',
      ],
      [
        'aprobada sin CAE y con la cabecera en R',
        withDetail({ Resultado: 'A' }, { FeCabResp: { Resultado: 'R' } }),
        result('A'),
      ],
      [
        'con un 500 y sin detalle',
        withErrors({ Code: 500, Msg: 'Error interno de aplicación' }),
        'ARCA contestó sin CAE, sin resultado y con errores: 500 Error interno de aplicación',
      ],
      ['con un 501 y sin detalle', withErrors(INTERNAL), INTERNAL_CAUSE],
      [
        'con un 502 (transacción activa)',
        withErrors({ Code: 502, Msg: 'Transacción Activa' }),
        'ARCA contestó sin CAE, sin resultado y con errores: 502 Transacción Activa',
      ],
      ['con un 501 suelto', empty({ Errors: { Err: INTERNAL } }), INTERNAL_CAUSE],
      [
        'con un 500 sin texto y un 501',
        withErrors({ Code: '500' }, INTERNAL),
        'ARCA contestó sin CAE, sin resultado y con errores: 500; 501 Error interno de base de datos',
      ],
    ];

    const ZEROS = ['0', '00000000000000', ' 0 ', 0];
    const NO_DIGITS = ['NULL', 'sin CAE', '-', 'N0'];

    it.each(ZEROS)('un CAE %j es "sin CAE": incierta si está aprobada, rechazada si es R', async (zero) => {
      const reject = async (args: string[]) => {
        prepareConfig({});
        process.exitCode = 0;

        const rejected = await runCli([...args, '--emitir', '--json']);

        expect(rejected.code).toBe(2);
        expect(JSON.parse(rejected.stdout)).toMatchObject({ cae: null, estado: 'rechazado' });
      };

      sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, { CAE: zero }, { cae: zero }));
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: zero }));
      await uncertainCause(FC, result('A'));
      await uncertainCause(FE_APPROVABLE, result('A'), { idSolicitud: 42, numero: 8 });

      sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, { CAE: zero, Resultado: 'R' }, { cae: zero }));
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: zero, Resultado: 'R' }));
      await reject(FC);
      await reject(FE_APPROVABLE);
    });

    it.each(NO_DIGITS)('un CAE %j no se puede leer: incierta, y en un R, sin CAE', async (text) => {
      const causa = 'el CAE de la respuesta no se puede leer';

      sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, { CAE: text }, { cae: text }));
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: text }));
      await uncertainCause(FC, causa);
      await uncertainCause(FE_APPROVABLE, causa, { idSolicitud: 42, numero: 8 });

      sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, { CAE: text, Resultado: 'R' }, { cae: text }));
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: text, Resultado: 'R' }));

      for (const args of [FC, FE_APPROVABLE]) {
        prepareConfig({});
        process.exitCode = 0;

        const rejected = await runCli([...args, '--emitir', '--json']);

        expect(rejected.code).toBe(2);
        expect(JSON.parse(rejected.stdout)).toMatchObject({ cae: null, estado: 'rechazado' });
      }
    });

    it('un R con el vencimiento y un CAE en ceros no muestra el vencimiento', async () => {
      sdk.wsfe.createVoucher.mockResolvedValue(withDetail({ CAE: '0', CAEFchVto: '20261127', Resultado: 'R' }));
      prepareConfig({});

      expect(JSON.parse((await runCli([...FC, '--emitir', '--json'])).stdout)).toMatchObject({
        cae: null,
        caeVencimiento: null,
      });
    });

    it('un CAE en ceros y un error de validación: rechazada', async () => {
      sdk.wsfe.createVoucher.mockImplementation(
        approvedWith({ Errors: { Err: [VALIDATION] } }, { CAE: '0', Resultado: '' }, { cae: '0' }),
      );
      prepareConfig({});

      expect(JSON.parse((await runCli([...FC, '--emitir', '--json'])).stdout)).toMatchObject({
        cae: null,
        estado: 'rechazado',
      });
    });

    const fex = (FEXErr?: unknown, FEXResultAuth?: unknown) => ({ FEXAuthorizeResult: { FEXErr, FEXResultAuth } });

    const INCOMPLETE_E: ReadonlyArray<readonly [string, unknown, string]> = [
      ['vacía', {}, EMPTY_CAUSE],
      ['sin autorización', fex({ ErrCode: 0, ErrMsg: 'OK' }), EMPTY_CAUSE],
      ['aprobada sin CAE', fex(undefined, { Resultado: 'A' }), result('A')],
      ['observada sin CAE', fex(undefined, { Motivos_Obs: 'x', Resultado: 'O' }), result('O')],
      [
        'con un 500',
        fex({ ErrCode: 500, ErrMsg: 'Error interno' }),
        'ARCA contestó sin CAE, sin resultado y con errores: 500 Error interno',
      ],
      ['con un 502', fex({ ErrCode: 502, ErrMsg: 'x' }), 'ARCA contestó sin CAE, sin resultado y con errores: 502 x'],
      [
        'con un 1000',
        fex({ ErrCode: 1000, ErrMsg: 'Error interno' }),
        'ARCA contestó sin CAE, sin resultado y con errores: 1000 Error interno',
      ],
      [
        'con un código ilegible',
        fex({ ErrCode: {}, ErrMsg: 'x' }),
        'ARCA contestó sin CAE, sin resultado y con errores: x',
      ],
      [
        'con un 500 como texto',
        fex({ ErrCode: '500', ErrMsg: 'Error interno' }),
        'ARCA contestó sin CAE, sin resultado y con errores: 500 Error interno',
      ],
      ['con un 501', fex({ ErrCode: 501, ErrMsg: INTERNAL.Msg }, { Cae: '', Resultado: '' }), INTERNAL_CAUSE],
      ['con un error de texto', fex('hola'), 'ARCA contestó sin CAE, sin resultado y con errores: hola'],
    ];

    const ARCA_TYPES: Record<string, number> = {
      fa: 1,
      fb: 6,
      fc: 11,
      ndc: 12,
      ncc: 13,
      rc: 15,
      fe: 19,
      nde: 20,
      nce: 21,
      fcea: 201,
      ncea: 203,
    };

    async function uncertainCause(args: readonly string[], causa: string, extra: Record<string, unknown> = {}) {
      const error = await uncertain(args);

      expect(error).toEqual({
        codigo: 'EMISSION_UNCERTAIN',
        detalles: {
          causa,
          entorno: 'testing',
          numero: 42,
          pendiente: PENDING_ID,
          puntoVenta: 'idSolicitud' in extra ? 4 : 3,
          tipoArca: ARCA_TYPES[args[0]!],
          ...extra,
        },
        error: `No se pudo confirmar la emisión: ${causa}`,
        sugerencia: expect.stringContaining('Puede haberse emitido igual.'),
      });

      return error;
    }

    it.each(INCOMPLETE)('fc, %s: EMISSION_UNCERTAIN', async (_name, answer, causa) => {
      sdk.wsfe.createVoucher.mockResolvedValue(answer);

      const error = await uncertainCause(FC, causa);

      expect(error.sugerencia).toMatch(RETRY_COMMAND);
      expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
    });

    it.each(INCOMPLETE_E)('fe, %s: EMISSION_UNCERTAIN', async (_name, answer, causa) => {
      sdk.wsfex.authorize.mockResolvedValue(answer);

      const error = await uncertainCause(FE_APPROVABLE, causa, { idSolicitud: 42, numero: 8 });

      expect(error.sugerencia).toMatch(RETRY_COMMAND);
      expect(sdk.wsfex.authorize).toHaveBeenCalledTimes(1);
    });

    it.each<[string, string[]]>([
      ['fa', FA],
      ['fb', FB],
      ['fcea', FCEA],
      ['rc', RC],
      ['ncc', NCC],
      ['ndc', ['ndc', ...NCC.slice(1)]],
      ['ncea', NCEA],
    ])('%s', async (shortcut, args) => {
      sdk.generic.call.mockImplementation(
        consulting(issuedVoucher(shortcut === 'ncea' ? { DocNro: CLIENT_CUIT, DocTipo: 80, ImpTotal: 5000000 } : {})),
      );
      sdk.wsfe.createVoucher.mockResolvedValue(withErrors(INTERNAL));

      expect((await uncertainCause(args, INTERNAL_CAUSE)).sugerencia).toMatch(RETRY_COMMAND);
    });

    it.each(['nce', 'nde'])('%s', async (shortcut) => {
      sdk.wsfex.authorize.mockResolvedValue({});

      const error = await uncertainCause([shortcut, ...NCE.slice(1)], EMPTY_CAUSE, { idSolicitud: 42, numero: 8 });

      expect(error.sugerencia).toMatch(RETRY_COMMAND);
    });

    it.each<[string, string[]]>([
      ['fc', FC],
      ['fe', FE_APPROVABLE],
    ])('%s en la terminal: el mismo error y el comando, sin la respuesta cruda', async (_name, args) => {
      sdk.wsfe.createVoucher.mockResolvedValue(empty({ secreto: 'crudo' }));
      sdk.wsfex.authorize.mockResolvedValue({ secreto: 'crudo' });
      prepareConfig({});

      const shown = await runCli([...args, '--emitir', '--bruto']);
      const text = shown.stderr.replace(/[│┃\s]+/g, ' ');

      expect(shown.code).toBe(1);
      expect(text).toContain('EMISIÓN SIN CONFIRMAR');
      expect(text).toContain(EMPTY_CAUSE);
      expect(text).toMatch(RETRY_COMMAND);
      expect(shown.stdout + shown.stderr).not.toContain('crudo');
    });

    it('el motivo va en una línea y se acorta', async () => {
      sdk.wsfe.createVoucher.mockResolvedValue(withErrors({ Code: 501, Msg: `a\n  b${'x'.repeat(400)}` }));

      const { causa } = (await uncertain(FC)).detalles as { causa: string };

      expect(causa).toMatch(/: 501 a bx+$/);
      expect(causa).toHaveLength(200);
    });

    it.each<[string, string[]]>([
      ['fc', FC],
      ['fe', FE_APPROVABLE],
    ])('%s: no se genera el PDF', async (_name, args) => {
      const render = vi.fn();

      mockPdfRender(render);
      sdk.wsfe.createVoucher.mockResolvedValue(empty({}));
      sdk.wsfex.authorize.mockResolvedValue({});

      expect(await uncertain([...args, '--exportar-pdf'])).toMatchObject({ codigo: 'EMISSION_UNCERTAIN' });
      expect(render).not.toHaveBeenCalled();
    });

    it('fc: el error entero', () => {
      sdk.wsfe.createVoucher.mockResolvedValue(withErrors(INTERNAL));

      return golden('error-emision-incompleta', [...FC, '--emitir', '--json']);
    });

    it('fe: el error entero', () => {
      sdk.wsfex.authorize.mockResolvedValue({});

      return golden('error-fe-emision-incompleta', [...FE_APPROVABLE, '--emitir', '--json']);
    });

    it('en un lote: sinConfirmar, corta y no reintenta', async () => {
      sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockResolvedValueOnce(empty({}));

      await golden('lote-emision-incompleta', [
        ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000), batchItem(3000)])],
        ...['--emitir', '--json'],
      ]);
      expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(2);
    });

    // Manda el CAE: emitido, con el error a la vista y sin proponer repetirlo.
    const EMITTED_ERRORS = [
      ['una validación', VALIDATION],
      ['un error interno', INTERNAL],
      ['una transacción activa', { Code: 502, Msg: 'Transacción Activa' }],
      ['uno que pide volver a emitir', { Code: 10038, Msg: 'cotización' }],
    ] as const;
    const EMITTED_HINT =
      'El comprobante está emitido: ARCA dio el CAE, aunque también informó un error. No lo repitas: revisá el error.';

    it.each(EMITTED_ERRORS)('fc con CAE y %s: observado, exit 0', async (_name, error) => {
      sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Errors: { Err: [error] } }));

      const json = await showsCae(FC, CAE);

      expect(json).toMatchObject({ cae: CAE, estado: 'observado', numero: 42, resultado: 'A' });
      expect(json.errores).toEqual([{ ...error, codigo: error.Code, mensaje: error.Msg }]);
      expect(json.sugerencias).toEqual([EMITTED_HINT]);
    });

    it.each(EMITTED_ERRORS)('fe con CAE y %s: observado, exit 0', async (_name, { Code, Msg }) => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: { ErrCode: Code, ErrMsg: Msg } }));

      const json = await showsCae(FE_APPROVABLE, CAE_E);

      expect(json).toMatchObject({ cae: CAE_E, estado: 'observado', resultado: 'A' });
      expect(json.errores).toMatchObject([{ codigo: Code, mensaje: Msg }]);
      expect(json.sugerencias).toEqual([EMITTED_HINT]);
    });

    it('con CAE, un error y una observación: la sugerencia de la observación sigue', async () => {
      const Obs = [{ Code: 10217, Msg: 'x' }];

      sdk.wsfe.createVoucher.mockImplementation(
        approvedWith({ Errors: { Err: [VALIDATION] } }, { Observaciones: { Obs } }),
      );

      expect((await showsCae(FC, CAE)).sugerencias).toEqual([expect.stringContaining('monotributista'), EMITTED_HINT]);
    });

    it('fe con CAE, un error y un motivo: la sugerencia del motivo sigue', async () => {
      // La 15 de `Motivos_Obs` (WSFEX 2.1.8), como la 10236 en A, B y C: no pide corregir nada.
      sdk.wsfex.authorize.mockImplementation(
        approvedExport({ Motivos_Obs: '15' }, { FEXErr: { ErrCode: 1, ErrMsg: 'permiso' } }),
      );

      expect((await showsCae(FE_APPROVABLE, CAE_E)).sugerencias).toEqual([
        expect.stringContaining('categoría de Monotributo'),
        EMITTED_HINT,
      ]);
    });

    it('nce con CAE y la observación 17 (supera al asociado): la explica sin proponer repetirla', async () => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Motivos_Obs: '17' }));

      expect(await showsCae(NCE, CAE_E)).toMatchObject({
        estado: 'observado',
        observaciones: ['17'],
        sugerencias: [expect.stringMatching(/^ARCA avisa que la nota de crédito supera.*No es un rechazo/)],
      });
    });

    it('fe con CAE, un error y un motivo que pide corregir un dato: solo que no la repita', async () => {
      sdk.wsfex.authorize.mockImplementation(
        approvedExport({ Motivos_Obs: 'incoterm' }, { FEXErr: { ErrCode: 1, ErrMsg: 'permiso' } }),
      );

      expect((await showsCae(FE_APPROVABLE, CAE_E)).sugerencias).toEqual([EMITTED_HINT]);
    });

    it.each<[string, () => unknown, string[]]>([
      ['fc', () => sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Errors: { Err: [VALIDATION] } })), FC],
      [
        'fe',
        () => sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: { ErrCode: 1601, ErrMsg: 'x' } })),
        FE_APPROVABLE,
      ],
    ])('%s con CAE y un error: lleva PDF', async (_name, answer, args) => {
      const render = vi.fn(async () => Buffer.from('%PDF-1.4'));

      mockPdfRender(render);
      answer();
      prepareConfig({
        config: {
          emisor: { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Yo' },
          pdfCarpeta: configDir,
        },
      });

      await runCli([...args, '--emitir', '--exportar-pdf', '--json']);

      expect(render).toHaveBeenCalledTimes(1);
    });

    it('en un lote, uno con CAE y un error no corta: exit 0', async () => {
      sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Errors: { Err: [VALIDATION] } }));
      prepareConfig({});

      const batch = await runCli([
        ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), '--emitir', '--json'],
      ]);

      expect(batch).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(batch.stdout)).toMatchObject([
        { cae: CAE, estado: 'observado' },
        { cae: CAE, estado: 'observado' },
      ]);
    });

    it('fc con CAE y un error: el resultado entero', () => {
      sdk.wsfe.createVoucher.mockImplementation(approvedWith({ Errors: { Err: [VALIDATION] } }));

      return golden('fc-cae-con-error', [...FC, '--emitir', '--json']);
    });

    it('fe con CAE y un error: el resultado entero', () => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: { ErrCode: 1601, ErrMsg: 'x' } }));

      return golden('fe-cae-con-error', [...FE_APPROVABLE, '--emitir', '--json']);
    });

    // Lo que no cambia: los rechazos y las aprobaciones de siempre.
    const GENERIC_HINT = 'Revisá observaciones y errores de ARCA antes de volver a emitir.';
    const REJECTED: ReadonlyArray<readonly [string, unknown, Record<string, unknown>]> = [
      ['R sin CAE ni errores', withDetail({ Resultado: 'R' }), { resultado: 'R' }],
      ['R con un error interno', withDetail({ Resultado: 'R' }, { Errors: { Err: [INTERNAL] } }), { resultado: 'R' }],
      ['600, sin detalle', withErrors({ Code: 600, Msg: 'x' }), { resultado: null, sugerencias: [GENERIC_HINT] }],
      ['602, sin detalle', withErrors({ Code: 602, Msg: 'x' }), { resultado: null }],
      ['10016, sin detalle', withErrors(VALIDATION), { resultado: null }],
      ['11002, sin detalle', withErrors({ Code: 11002, Msg: 'x' }), { resultado: null }],
      ['1000, que en wsfe no es interno', withErrors({ Code: 1000, Msg: 'x' }), { resultado: null }],
      ['un 502 y un 10016', withErrors({ Code: 502, Msg: 'x' }, VALIDATION), { resultado: null }],
      ['un 501 y un 10016', withErrors(INTERNAL, VALIDATION), { resultado: null }],
      ['un error sin código y un 10016', withErrors({ Msg: 'x' }, VALIDATION), { resultado: null }],
    ];

    it.each(REJECTED)('sin cambios, fc, %s: rechazado, exit 2', async (_name, answer, expected) => {
      sdk.wsfe.createVoucher.mockResolvedValue(answer);
      prepareConfig({});

      const rejected = await runCli([...FC, '--emitir', '--json']);

      expect(rejected).toMatchObject({ code: 2, stderr: '' });
      expect(JSON.parse(rejected.stdout)).toMatchObject({ cae: null, estado: 'rechazado', ...expected });
    });

    it.each<[string, unknown]>([
      ['R sin CAE', fex(undefined, { Resultado: 'R' })],
      ['R con un error interno', fex({ ErrCode: 500, ErrMsg: 'x' }, { Cae: '', Resultado: 'R' })],
      ['600, sin autorización', fex({ ErrCode: 600, ErrMsg: 'x' })],
      ['un 1000 y un 1601', fex([{ ErrCode: 1000 }, { ErrCode: 1601 }])],
      ['un texto y un 1601', fex(['hola', { ErrCode: 1601 }])],
      ['1601, sin autorización', fex({ ErrCode: 1601, ErrMsg: 'x' })],
      ['un 500 y un 1601', fex([{ ErrCode: 500 }, { ErrCode: 1601 }])],
    ])('sin cambios, fe, %s: rechazado, exit 2', async (_name, answer) => {
      sdk.wsfex.authorize.mockResolvedValue(answer);
      prepareConfig({});

      const rejected = await runCli([...FE_APPROVABLE, '--emitir', '--json']);

      expect(rejected).toMatchObject({ code: 2, stderr: '' });
      expect(JSON.parse(rejected.stdout)).toMatchObject({ cae: null, estado: 'rechazado' });
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['ni errores', {}, [GENERIC_HINT]],
      ['y con un 500', { Errors: { Err: [{ Code: 500, Msg: 'x' }] } }, [GENERIC_HINT]],
      [
        'y con un 501',
        { Errors: { Err: [INTERNAL] } },
        [expect.stringMatching(/error transitorio.*antes de reintentar/) as string],
      ],
    ])('fc, la cabecera en R sin detalle %s: rechazado, como un R del detalle', async (_name, root, sugerencias) => {
      sdk.wsfe.createVoucher.mockResolvedValue(empty({ FeCabResp: { Resultado: 'R' }, ...root }));
      prepareConfig({});

      const rejected = await runCli([...FC, '--emitir', '--json']);

      expect(rejected).toMatchObject({ code: 2, stderr: '' });
      expect(JSON.parse(rejected.stdout)).toMatchObject({
        cae: null,
        estado: 'rechazado',
        resultado: null,
        sugerencias,
      });
    });

    it.each<[string, Answer, Record<string, unknown>]>([
      ['parcial (P)', approvedWith({}, { Resultado: 'P' }), { estado: 'observado', resultado: 'P' }],
      [
        'A con la cabecera en P',
        approvedWith({ FeCabResp: { Resultado: 'P' } }),
        { estado: 'aprobado', resultado: 'A' },
      ],
      [
        'A, con la cabecera en R',
        approvedWith({ FeCabResp: { Resultado: 'R' } }),
        { estado: 'aprobado', resultado: 'A' },
      ],
    ])('sin cambios, fc con CAE y %s', async (_name, answer, expected) => {
      sdk.wsfe.createVoucher.mockImplementation(answer);

      expect(await showsCae(FC, CAE)).toMatchObject({ cae: CAE, errores: [], ...expected });
    });

    // ARCA se contradice: no se sabe si se emitió, y el CAE se nombra.
    const contradiction = (cae: string) => `ARCA contestó rechazado y con el CAE ${cae}`;
    // El SDK solo devuelve el CAE con `A` (`arca-sdk.emission.test.ts`): se lee el del detalle.
    const rejectedWithCae = (root: Record<string, unknown> = {}) =>
      approvedWith(root, { CAE, Resultado: 'R' }, { cae: '', caeFchVto: '' });

    it('R con un CAE legible: EMISSION_UNCERTAIN, y el motivo lo nombra', async () => {
      sdk.wsfe.createVoucher.mockImplementation(rejectedWithCae());
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Resultado: 'R' }));

      await uncertainCause(FC, contradiction(CAE));
      await uncertainCause(FE_APPROVABLE, contradiction(CAE_E), { idSolicitud: 42, numero: 8 });
    });

    it('la cabecera en R, sin resultado en el detalle y con un CAE legible: EMISSION_UNCERTAIN', async () => {
      sdk.wsfe.createVoucher.mockImplementation(
        approvedWith({ FeCabResp: { Resultado: 'R' } }, { Resultado: '' }, { cae: '' }),
      );

      await uncertainCause(FC, contradiction(CAE));
    });

    // Con CAE ninguna sugerencia propone emitir de nuevo, venga de un error o de una observación.
    const EMITTED_OBSERVED_HINT = 'El comprobante está emitido: ARCA dio el CAE. No lo repitas: revisá la observación.';

    it.each<[string, { readonly Code: number; readonly Msg: string }]>([
      ['10038', { Code: 10038, Msg: 'x' }],
      ['10154', { Code: 10154, Msg: 'x' }],
      ['10243', { Code: 10243, Msg: 'x' }],
      ['transacción activa', { Code: 1, Msg: 'Transacción Activa' }],
      ['objeto IVA', { Code: 1, Msg: 'El objeto IVA es obligatorio' }],
      ['padrones', { Code: 1, Msg: 'no se encuentra registrado en los padrones' }],
    ])('fc con CAE y la observación %s: se ve, y no propone repetirlo', async (_name, obs) => {
      sdk.wsfe.createVoucher.mockImplementation(approvedWith({}, { Observaciones: { Obs: [obs] } }));

      expect(await showsCae(FC, CAE)).toMatchObject({
        estado: 'observado',
        observaciones: [obs.Msg],
        sugerencias: [EMITTED_OBSERVED_HINT],
      });

      // Con un error además, una sola sugerencia.
      sdk.wsfe.createVoucher.mockImplementation(
        approvedWith({ Errors: { Err: [VALIDATION] } }, { Observaciones: { Obs: [obs] } }),
      );
      process.exitCode = 0;
      expect((await showsCae(FC, CAE)).sugerencias).toEqual([EMITTED_HINT]);
    });

    // Lo que se sugiere para un rechazo de la E (la moneda, el incoterm) no sale con CAE.
    it.each(['La moneda no es valida', 'El incoterm no es valido'])(
      'fe con CAE y el motivo "%s": se ve, sin la sugerencia de un rechazo',
      async (Motivos_Obs) => {
        sdk.wsfex.authorize.mockImplementation(approvedExport({ Motivos_Obs }));

        expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({
          estado: 'observado',
          observaciones: [Motivos_Obs],
          sugerencias: [EMITTED_OBSERVED_HINT],
        });
      },
    );

    it.each(['La actividad no es valida', 'El numero no es correlativo'])(
      'fe con CAE y el motivo "%s": se ve, y no propone repetirlo',
      async (Motivos_Obs) => {
        sdk.wsfex.authorize.mockImplementation(approvedExport({ Motivos_Obs }));

        expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({
          estado: 'observado',
          observaciones: [Motivos_Obs],
          sugerencias: [EMITTED_OBSERVED_HINT],
        });
      },
    );

    it.each<[string, unknown, Array<{ codigo: number | null; mensaje: string }>]>([
      ['sin código', { ErrMsg: 'x' }, [{ codigo: null, mensaje: 'x' }]],
      ['con el código nulo', { ErrCode: null, ErrMsg: 'x' }, [{ codigo: null, mensaje: 'x' }]],
      ['vacío', {}, [{ codigo: null, mensaje: 'ARCA no informó el detalle.' }]],
      ['con un código que no es un número', { ErrCode: {}, ErrMsg: 'x' }, [{ codigo: null, mensaje: 'x' }]],
    ])('fe, un error %s: se cuenta y se muestra', async (_name, FEXErr, errores) => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr }));
      expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({
        estado: 'observado',
        errores,
        sugerencias: [EMITTED_HINT],
      });

      sdk.wsfex.authorize.mockResolvedValue(fex(FEXErr));
      await uncertainCause(
        FE_APPROVABLE,
        `ARCA contestó sin CAE, sin resultado y con errores: ${errores[0]!.mensaje}`,
        { idSolicitud: 42, numero: 8 },
      );
    });

    it.each([0, '0'])('fe, ErrCode %j sigue siendo "OK"', async (ErrCode) => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({}, { FEXErr: { ErrCode, ErrMsg: 'OK' } }));

      expect(await showsCae(FE_APPROVABLE, CAE_E)).toMatchObject({ errores: [], estado: 'aprobado', sugerencias: [] });
    });

    it('fe sin CAE no muestra el vencimiento', async () => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: '', Resultado: 'R' }));
      prepareConfig({});

      expect(JSON.parse((await runCli([...FE_APPROVABLE, '--emitir', '--json'])).stdout)).toMatchObject({
        cae: null,
        caeVencimiento: null,
        estado: 'rechazado',
      });
    });

    it.each([
      ['con ceros', { Cbte_nro: 0, Cbte_tipo: 0, Punto_vta: 0 }],
      ['con ceros como texto', { Cbte_nro: '0', Cbte_tipo: '0', Punto_vta: '0' }],
      ['vacío', { Cbte_nro: '', Cbte_tipo: '', Punto_vta: '' }],
      ['sin esos datos', { Cbte_nro: undefined, Cbte_tipo: undefined, Punto_vta: undefined }],
      ['con otro número', { Cbte_nro: 72 }],
      ['con otro tipo y punto de venta', { Cbte_tipo: 21, Punto_vta: 9 }],
      ['marcado como repetido', { Reproceso: 'S' }],
    ])('fe rechazada, el comprobante de la respuesta %s: es un rechazo, con exit 2', async (_name, answered) => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Cae: '', Resultado: 'R', ...answered }));
      prepareConfig({});

      const { code, stdout } = await runCli([...FE_APPROVABLE, '--emitir', '--json']);

      expect(code).toBe(2);
      expect(JSON.parse(stdout)).toMatchObject({ cae: null, estado: 'rechazado', numero: 8 });
    });

    it('R con un CAE legible y un error: el motivo trae los dos', async () => {
      sdk.wsfe.createVoucher.mockImplementation(rejectedWithCae({ Errors: { Err: [VALIDATION] } }));
      sdk.wsfex.authorize.mockImplementation(
        approvedExport({ Resultado: 'R' }, { FEXErr: { ErrCode: 1601, ErrMsg: 'x' } }),
      );

      await uncertainCause(FC, `${contradiction(CAE)}, con errores: 10016 El número no es el próximo a autorizar`);
      await uncertainCause(FE_APPROVABLE, `${contradiction(CAE_E)}, con errores: 1601 x`, {
        idSolicitud: 42,
        numero: 8,
      });
    });

    it.each<[string, string[]]>([
      ['nce', NCE],
      ['nde', ['nde', ...NCE.slice(1)]],
    ])('%s, R con un CAE legible: EMISSION_UNCERTAIN', async (_name, args) => {
      sdk.wsfex.authorize.mockImplementation(approvedExport({ Resultado: 'R' }));

      await uncertainCause(args, contradiction(CAE_E), { idSolicitud: 42, numero: 8 });
    });

    it('en un lote, R con un CAE legible corta y va en sinConfirmar', async () => {
      sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockImplementationOnce(rejectedWithCae());
      prepareConfig({});

      const batch = await runCli([
        ...[
          'fc',
          '--cargar',
          writeInput('lote.json', [batchItem(1), batchItem(2), batchItem(3)]),
          '--emitir',
          '--json',
        ],
      ]);

      expect(batch.code).toBe(1);
      expect(JSON.parse(batch.stderr)).toMatchObject({
        codigo: 'BATCH_EMISSION_ERROR',
        detalles: { fallo: 2, numero: 42, procesados: 1, sinConfirmar: 2, sinProcesar: [3] },
        error: expect.stringContaining(contradiction(CAE)),
      });
      expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(2);
    });

    it('la cabecera en R con un CAE ilegible y sin resultado en el detalle: rechazado, sin CAE', async () => {
      sdk.wsfe.createVoucher.mockImplementation(
        approvedWith({ FeCabResp: { Resultado: 'R' } }, { CAE: 'NULL', Resultado: '' }, { cae: '' }),
      );
      prepareConfig({});

      const rejected = await runCli([...FC, '--emitir', '--json']);

      expect(rejected.code).toBe(2);
      expect(JSON.parse(rejected.stdout)).toMatchObject({ cae: null, estado: 'rechazado' });
    });

    it.each<[string, unknown, string]>([
      ['sin código', [{ Msg: 'x' }], 'x'],
      ['con el código nulo', [{ Code: null, Msg: 'x' }], 'x'],
      ['con el código en cero', [{ Code: 0, Msg: 'x' }], 'x'],
      ['con un código que no es un número', [{ Code: 'abc', Msg: 'x' }], 'x'],
      ['nulo', [null], 'ARCA no informó el detalle.'],
      ['vacío', [{}], 'ARCA no informó el detalle.'],
      ['de texto', 'hola', 'hola'],
      ['sin código y un 501', [{ Msg: 'x' }, INTERNAL], 'x; 501 Error interno de base de datos'],
    ])('fc, un error %s, sin CAE ni resultado: EMISSION_UNCERTAIN', async (_name, Err, reasons) => {
      sdk.wsfe.createVoucher.mockResolvedValue(empty({ Errors: { Err } }));

      await uncertainCause(FC, `ARCA contestó sin CAE, sin resultado y con errores: ${reasons}`);
    });
  });
});

describe('el certificado sin autorizar, en las consultas (ERR-7)', () => {
  const NOT_AUTHORIZED = new Error('ns1:coe.notAuthorized: Computador no autorizado a acceder al servicio');

  async function failure(args: readonly string[]): Promise<Record<string, unknown>> {
    prepareConfig({});

    const result = await runCli([...args, '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  it.each(['fe', 'nce', 'nde'])(
    'ultimos %s: WSFEX_SERVICE_NOT_AUTHORIZED, como el resto de wsfex',
    async (shortcut) => {
      sdk.wsaa.login.mockRejectedValue(NOT_AUTHORIZED);

      expect(await failure(['ultimos', shortcut])).toEqual({
        codigo: 'WSFEX_SERVICE_NOT_AUTHORIZED',
        detalles: null,
        error: 'El certificado no está autorizado para el servicio wsfex (factura de exportación).',
        sugerencia: expect.stringContaining('Autorizalo igual que wsfe'),
      });
      expect(sdk.wsfex.getLastCmp).not.toHaveBeenCalled();
    },
  );

  it.each<[string, string[]]>([
    ['puntos-venta', ['parametros', 'puntos-venta']],
    ['comprobantes', ['parametros', 'comprobantes']],
    ['monedas', ['parametros', 'monedas']],
    ['cotizacion', ['parametros', 'cotizacion', 'USD']],
  ])('parametros %s: WSFE_SERVICE_NOT_AUTHORIZED, como fc', async (_name, args) => {
    sdk.wsfe.getSalesPoints.mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getVoucherTypes.mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getCurrencyTypes.mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getQuotation.mockRejectedValue(NOT_AUTHORIZED);

    expect(await failure(args)).toEqual({
      codigo: 'WSFE_SERVICE_NOT_AUTHORIZED',
      detalles: null,
      error: 'El certificado no está autorizado para facturar (servicio wsfe).',
      sugerencia: expect.stringContaining('Autorizalo en ARCA'),
    });
  });

  it.each([
    ['actividades', 'getParamActividades'],
    ['idiomas', 'getParamIdiomas'],
    ['incoterms', 'getParamIncoterms'],
    ['paises', 'getParamDstPais'],
    ['tipos-exportacion', 'getParamTipoExpo'],
    ['unidades', 'getParamUMed'],
  ] as const)('parametros %s: WSFEX_SERVICE_NOT_AUTHORIZED, y las de wsfe siguen andando', async (table, method) => {
    sdk.wsfex[method].mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getVoucherTypes.mockResolvedValue({ resultGet: { cbteTipo: [{ desc: 'Factura A', id: 1 }] } });

    expect(await failure(['parametros', table])).toEqual({
      codigo: 'WSFEX_SERVICE_NOT_AUTHORIZED',
      detalles: null,
      error: 'El certificado no está autorizado para el servicio wsfex (factura de exportación).',
      sugerencia: expect.stringContaining('Autorizalo igual que wsfe'),
    });

    process.exitCode = 0;
    sdk.wsfex[method].mockClear();

    expect(await runCli(['parametros', 'comprobantes', '--json'])).toMatchObject({ code: 0 });
    expect(Object.values(sdk.wsfex).flatMap((call) => call.mock.calls)).toEqual([]);
  });

  it('ultimos fe y parametros: el error entero', async () => {
    sdk.wsaa.login.mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getSalesPoints.mockRejectedValue(NOT_AUTHORIZED);

    await golden('error-ultimos-fe-sin-autorizar', ['ultimos', 'fe', '--json']);
    process.exitCode = 0;
    await golden('error-parametros-sin-autorizar', ['parametros', 'puntos-venta', '--json']);
  });

  // Caracterización: lo que no cambia.
  it.each<[string, Error]>([
    ['sin autorizar', NOT_AUTHORIZED],
    ['la red', new Error('connect ETIMEDOUT')],
  ])('estado sigue en ARCA_UNAVAILABLE: %s', async (_name, error) => {
    sdk.wsfe.getSalesPoints.mockRejectedValue(error);

    expect(await failure(['estado'])).toMatchObject({
      codigo: 'ARCA_UNAVAILABLE',
      detalles: null,
      error: expect.stringMatching(/^ARCA no respondió: /),
      sugerencia: null,
    });
  });

  it('otro error de WSAA o de la red sale como antes', async () => {
    const error = new Error('connect ETIMEDOUT');

    sdk.wsaa.login.mockRejectedValue(error);
    sdk.wsfe.getSalesPoints.mockRejectedValue(error);

    expect(await failure(['ultimos', 'fe'])).toMatchObject({ codigo: 'UNEXPECTED_ERROR', error: error.message });
    expect(await failure(['parametros', 'puntos-venta'])).toMatchObject({
      codigo: 'UNEXPECTED_ERROR',
      error: error.message,
    });
  });

  it('una nota con los puntos de venta sin autorizar clasifica el asociado por el último número, como antes', async () => {
    sdk.generic.call.mockImplementation(consulting(null));
    sdk.wsfe.getSalesPoints.mockRejectedValue(NOT_AUTHORIZED);
    sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: 0 });
    prepareConfig({});

    const result = await runCli([...NCC, '--previsualizar', '--json']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect((JSON.parse(result.stdout) as { avisos: string[] }).avisos.join()).toContain(
      'no se pudo consultar si el punto de venta 3 es de web service',
    );
  });
});

describe('un dato local inválido corta antes de ARCA (ERR-11)', () => {
  const BAD_CUIT = '20168598205';
  const WITHOUT_POINT_OF_SALE: Setup = { config: { puntoVentaPorDefecto: undefined } };
  const MISSING_POINT_OF_SALE = 'Falta el punto de venta.';
  const invalidPointOfSale = 'El punto de venta tiene que ser un número entero positivo.';
  const associated = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '12'];
  const receiver = (cuit = BAD_CUIT) => ['-m', '1000', '--cs', '--cuit', cuit];
  const FE_PREVIEW = [...FE, '--cuit-pais', '55000002126'];

  /** Ninguna llamada al SDK: ni WSAA, ni el padron, ni las tablas. */
  function expectNoArcaCalls(): void {
    for (const [service, methods] of Object.entries(sdk)) {
      for (const [name, method] of Object.entries(methods)) {
        expect(method, `${service}.${name}`).not.toHaveBeenCalled();
      }
    }
  }

  /** La red caida: antes del arreglo, el error era este y no el del dato. */
  function breakNetwork(): void {
    for (const service of Object.values(sdk)) {
      for (const method of Object.values(service)) {
        method.mockRejectedValue(new Error('connect ETIMEDOUT'));
      }
    }
  }

  async function localError(args: readonly string[], setup: Setup = {}): Promise<Record<string, unknown>> {
    breakNetwork();
    prepareConfig(setup);

    const result = await runCli([...args, '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expectNoArcaCalls();

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  it.each<[string, string[]]>([
    ['fa', ['fa', ...receiver()]],
    ['fb', ['fb', ...receiver()]],
    ['fc', ['fc', ...receiver()]],
    ['fcea', ['fcea', ...receiver(), '--cbu', '0110599520000012345678']],
    ['fceb', ['fceb', ...receiver(), '--cbu', '0110599520000012345678']],
    ['ra', ['ra', ...receiver()]],
    ['rb', ['rb', ...receiver()]],
    ['rc', ['rc', ...receiver()]],
    ['nca', ['nca', ...receiver(), ...associated('fa')]],
    ['ndc', ['ndc', ...receiver(), ...associated('fc')]],
    ['ncea', ['ncea', ...receiver(), ...associated('fcea')]],
    ['factura b', ['factura', 'b', ...receiver()]],
    ['fb en dólares, con el IVA receptor', ['fb', ...receiver(), '--ir-ri', '--mda', 'USD']],
    ['fb en dólares, con CUIL', ['fb', '-m', '1000', '--cs', '--cuil', BAD_CUIT, '--ir-cf', '--mda', 'USD']],
  ])('el CUIT del receptor: %s', async (_name, args) => {
    expect(await localError(args)).toEqual({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: null,
      error: expect.stringMatching(/El CUI[TL] "20168598205" no es válido en .*dígito verificador/),
      sugerencia: null,
    });
  });

  it('el CUIT del receptor, que es el del emisor (10069)', async () => {
    expect(await localError(['fb', ...receiver(String(CUIT))])).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: expect.stringContaining('error 10069'),
    });
  });

  it('el CUIT del receptor, por --cargar', async () => {
    const item = { concepto: 'servicios', montoTotal: 1000, numeroDocumento: Number(BAD_CUIT), tipoDocumento: 'cuit' };

    expect(await localError(['fb', '--cargar', writeInput('fb.json', item)])).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: expect.stringContaining('20168598205" no es válido'),
    });
  });

  it.each<[string, string[]]>([
    ['fb', ['fb', ...receiver(String(CLIENT_CUIT))]],
    ['fc en dólares', [...FC, '--mda', 'USD']],
    ['rc', ['rc', ...receiver(String(CLIENT_CUIT))]],
    ['nca', ['nca', ...receiver(String(CLIENT_CUIT)), ...associated('fa')]],
    ['fe', FE_PREVIEW],
    ['nce sin asociado', ['nce', ...FE_PREVIEW.slice(1), '--tipo-expo', '4']],
  ])('sin punto de venta: %s', async (_name, args) => {
    expect(await localError(args, WITHOUT_POINT_OF_SALE)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: null,
      error: expect.stringContaining(MISSING_POINT_OF_SALE),
      sugerencia: null,
    });
  });

  it.each<[string, string[], string]>([
    ['fe --pv 0', [...FE_PREVIEW, '--pv', '0'], invalidPointOfSale],
    ['fe --pv 99999', [...FE_PREVIEW, '--pv', '99999'], 'va de 1 a 99998: ARCA rechaza 99999 (error 1510)'],
    [
      'nde sin asociado, --pv 0',
      ['nde', ...FE_PREVIEW.slice(1), '--tipo-expo', '1', '--incoterm', 'FOB', '--pv', '0'],
      invalidPointOfSale,
    ],
  ])('un punto de venta inválido: %s', async (_name, args, message) => {
    expect(await localError(args)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: expect.stringContaining(message),
    });
  });

  it('fe por --cargar, con el punto de venta en cero', async () => {
    const path = writeInput('fe.json', {
      cliente: 'ACME LLC',
      domicilioCliente: '123 Main St',
      montoTotal: 1500,
      paisDestino: '212',
      puntoVenta: 0,
    });

    // El esquema del JSON lo deja pasar (es un entero): lo frena `resolveExportPointOfSale`, como a `--pv 0`.
    expect(await localError(['fe', '--cargar', path])).toEqual({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: null,
      error: invalidPointOfSale,
      sugerencia: null,
    });
  });

  it('fb y fe: el error entero', async () => {
    breakNetwork();
    await golden('error-cuit-antes-de-arca', ['fb', ...receiver(), '--json']);
    process.exitCode = 0;
    await golden('error-fe-punto-venta-antes-de-arca', [...FE_PREVIEW, '--pv', '0', '--json']);
    expectNoArcaCalls();
  });

  const loteItem = (cuit: string | number) => ({
    concepto: 'servicios',
    montoTotal: 1000,
    numeroDocumento: Number(cuit),
    tipoDocumento: 'cuit',
  });

  it('un lote con todos los CUIT inválidos: los lista sin ir a ARCA', async () => {
    const path = writeInput('lote.json', [loteItem(BAD_CUIT), loteItem(BAD_CUIT)]);

    expect(await localError(['fb', '--cargar', path])).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: {
        comprobantes: [
          { error: expect.stringContaining('no es válido'), indice: 1 },
          { error: expect.stringContaining('no es válido'), indice: 2 },
        ],
      },
    });
  });

  it('un lote con uno inválido: ese no va a ARCA, y el error sigue listando todos', async () => {
    sdk.padron.getTaxpayerDetails.mockResolvedValue(null);
    prepareConfig({});

    const path = writeInput('lote.json', [loteItem(CLIENT_CUIT), loteItem(BAD_CUIT)]);
    const result = await runCli(['fb', '--cargar', path, '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: {
        comprobantes: [
          { error: expect.stringContaining('no figura en el padrón'), indice: 1 },
          { error: expect.stringContaining('no es válido'), indice: 2 },
        ],
      },
    });
    expect(sdk.padron.getTaxpayerDetails.mock.calls).toEqual([[CLIENT_CUIT]]);
  });

  // Lo que sigue saliendo primero.
  it.each<[string, Setup, string]>([
    ['la config incompleta', { rawConfig: '{}' }, 'CONFIGURATION_ERROR'],
    ['el certificado vencido', { cert: '2026-11-01' }, 'CERTIFICATE_EXPIRED'],
  ])('%s sale antes que el dato inválido', async (_name, setup, code) => {
    const withCert = setup.cert ? { cert: certificate(setup.cert) } : setup;

    expect(await localError(['fb', ...receiver()], withCert)).toMatchObject({ codigo: code });
    expect(await localError([...FE_PREVIEW, '--pv', '0'], withCert)).toMatchObject({ codigo: code });
  });

  it('en la E, un dato que falta sigue antes que el punto de venta', async () => {
    expect(await localError(['fe', '-m', '1500', '--pv', '0'])).toMatchObject({
      error: expect.stringContaining('Falta el nombre del cliente'),
    });
  });
});

describe('consumidor final sin numero (REV-63)', () => {
  // Sin flag de receptor, el IVA receptor sale de la config; el documento, consumidor final por defecto.
  const setup: Setup = { config: { ivaReceptorPorDefecto: 'consumidor-final' } };

  /** La `solicitud` del `--json` de un comprobante suelto en vista previa. */
  async function previewRequest(args: readonly string[]): Promise<Record<string, unknown>> {
    prepareConfig(setup);

    const result = await runCli([...args, '--previsualizar', '--json']);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);

    return (JSON.parse(result.stdout) as { solicitud: Record<string, unknown> }).solicitud;
  }

  it('--cfinal manda DocNro 0, como siempre', async () => {
    expect(await previewRequest(['fc', '-m', '1000', '--cs', '--cfinal'])).toMatchObject({ DocNro: 0, DocTipo: 99 });
  });

  it('sin flag de receptor: la misma solicitud que con --cfinal', async () => {
    const withFlag = await previewRequest(['fc', '-m', '1000', '--cs', '--cfinal']);
    const implicit = await previewRequest(['fc', '-m', '1000', '--cs']);

    expect(implicit).toMatchObject({ DocNro: 0, DocTipo: 99 });
    expect(implicit).toEqual(withFlag);
  });

  it('--cargar con tipoDocumento consumidor-final sin numero: la misma solicitud que con --cfinal', async () => {
    const withFlag = await previewRequest(['fc', '-m', '1000', '--cs', '--cfinal']);
    const loaded = await previewRequest(['fc', '--cargar', writeInput('fc.json', batchItem(1000))]);

    expect(loaded).toMatchObject({ DocNro: 0, DocTipo: 99 });
    expect(loaded).toEqual(withFlag);
  });

  it('la vista previa sin flag de receptor dice Consumidor final, no N/D', async () => {
    prepareConfig(setup);

    const result = await runCli(['fc', '-m', '1000', '--cs', '--previsualizar']);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Consumidor final');
    expect(result.stdout).not.toContain('N/D');
  });
});

describe('errores de facturacion (stderr, exit 1)', () => {
  it('INPUT_VALIDATION_ERROR de un flag', () => golden('error-input-flag', ['fc', '--monto', 'abc', '--json']));
  it('INPUT_VALIDATION_ERROR de uso (opcion desconocida)', () =>
    golden('error-input-uso', ['fc', '--montoo', '1', '--json']));
  it('INPUT_VALIDATION_ERROR sin monto', () => golden('error-input-sin-monto', ['fc', '--cs', '--cfinal', '--json']));

  it('INPUT_VALIDATION_ERROR de --cargar con una clave desconocida', () =>
    golden('error-input-cargar', [
      'fc',
      '--cargar',
      writeInput('fc.json', batchItem(1000, { montototal: 1 })),
      '--json',
    ]));

  it('INPUT_VALIDATION_ERROR: NC mayor que su factura', () => {
    sdk.generic.call.mockImplementation(consulting(issuedVoucher({ ImpTotal: 800 })));

    return golden('error-input-nc-mayor', [...NCC, '--previsualizar', '--json']);
  });

  it('CONFIGURATION_ERROR sin CUIT', () =>
    golden('error-configuracion-sin-cuit', [...FC, '--previsualizar', '--json'], { config: { cuit: undefined } }));

  it('CONFIGURATION_ERROR con config.json roto', () =>
    golden('error-configuracion-json-roto', [...FC, '--previsualizar', '--json'], { rawConfig: '{roto' }));

  it('CERTIFICATE_EXPIRED', () =>
    golden('error-certificado-vencido', [...FC, '--emitir', '--json'], { cert: certificate('2026-11-01') }));

  it('EMISSION_UNCERTAIN', () => {
    sdk.wsfe.createVoucher.mockRejectedValue(new Error('socket hang up'));

    return golden('error-emision-sin-confirmar', [...FC, '--emitir', '--json']);
  });

  it('TRANSIENT_ERROR', () => {
    sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('ns1:coe.alreadyAuthenticated'));

    return golden('error-transitorio', [...FC, '--emitir', '--json']);
  });

  it('UNEXPECTED_ERROR', () => {
    sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('getaddrinfo ENOTFOUND wswhomo.afip.gov.ar'));

    return golden('error-inesperado', [...FC, '--emitir', '--json']);
  });

  it('ARCA_LAST_VOUCHER_ERROR', () => {
    sdk.wsfe.getLastVoucher.mockResolvedValue({
      errors: { err: [{ code: 11002, msg: 'El punto de venta no se encuentra habilitado a usar el presente WS.' }] },
    });

    return golden('error-ultimo-numero', [...FC, '--emitir', '--json']);
  });

  it('ARCA_QUOTATION_ERROR', () => {
    sdk.wsfe.getQuotation.mockResolvedValue({
      errors: { err: [{ code: 600, msg: 'ValidacionDeToken: No aparecio CUIT.' }] },
    });

    return golden('error-cotizacion', [...FC, '--mda', 'USD', '--previsualizar', '--json']);
  });

  it('WSFE_SERVICE_NOT_AUTHORIZED', () => {
    sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden('error-wsfe-no-autorizado', [...FC, '--emitir', '--json']);
  });

  it('el padron sin autorizar no corta: aviso', () => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden(
      'fa-padron-no-autorizado',
      ['fa', '-m', '12100', '--cs', '--cuit', String(CLIENT_CUIT), '--previsualizar', '--json'],
      { config: { ivaReceptorPorDefecto: 'responsable-inscripto' } },
    );
  });
});

describe('factura E y sus notas', () => {
  it('fe vista previa', () => golden('fe-previsualizar', [...FE, '--previsualizar', '--json']));
  it('fe con --monto, deprecado: anda y avisa qué --item usar, en avisos y en deprecado', () =>
    golden('fe-monto-deprecado', [
      ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
      ...['-m', '1500', '--descripcion', 'Servicios de consultoría', '--previsualizar', '--json'],
    ]));
  it('fe aprobada', () => golden('fe-aprobada', [...FE, '--emitir', '--json']));
  it('fe aprobada con --bruto', () => golden('fe-aprobada-bruto', [...FE, '--emitir', '--json', '--bruto']));
  it('fe vista previa con --bruto', () =>
    golden('fe-previsualizar-bruto', [...FE, '--previsualizar', '--json', '--bruto']));

  it('fe aprobada en texto: la respuesta cruda solo con --bruto, y nunca el ticket ni los certificados (ARQ8-13)', async () => {
    // Sin terminal el ancho es fijo, pero una linea larga se parte: se compara sin el marco ni los espacios.
    const flat = (text: string) => text.replace(/[│┃║╏╎┊▎\s]+/g, '');
    const body = (pem: string) => at(pem.split('\n'), 1).trim();

    prepareConfig({});

    for (const [flags, shown] of [[['--bruto'], true] as const, [[], false] as const]) {
      const { code, stderr, stdout } = await runCli([...FE, '--emitir', ...flags]);
      const text = flat(stdout);

      expect(code).toBe(0);
      expect(text).toContain('76463926585399');
      expect(text.includes('RESPUESTABRUTA')).toBe(shown);

      for (const raw of ['FEXAuthorizeResult', 'FEXResultAuth', 'Reproceso', 'Motivos_Obs']) {
        expect(text.includes(raw)).toBe(shown);
      }

      for (const secret of [WSAA.sign, WSAA.token, '-----BEGIN', body(VALID_CERT), body(keyPair.privateKey)]) {
        expect(flat(stdout + stderr)).not.toContain(secret);
      }
    }

    // El ticket paso por el comando (`FEXGetLast_CMP` lo lleva): que no salga no es porque no estaba.
    expect(sdk.wsfex.getLastCmp).toHaveBeenCalledWith({
      Auth: expect.objectContaining({ Sign: WSAA.sign, Token: WSAA.token }),
    });
  });

  it('fe rechazada: exit 2', () => {
    sdk.wsfex.authorize.mockImplementation(wsfexAnswer('R'));

    return golden('fe-rechazada', [...FE, '--emitir', '--json']);
  });

  it('fe rechazada con FEXErr y FEXEvents', () => {
    sdk.wsfex.authorize.mockImplementation(async (input: Parameters<ReturnType<typeof wsfexAnswer>>[0]) => {
      const answer = await wsfexAnswer('R')(input);

      return {
        FEXAuthorizeResult: {
          ...answer.FEXAuthorizeResult,
          FEXErr: { ErrCode: 1601, ErrMsg: 'El campo Fecha_cbte no es valido.' },
          FEXEvents: { EventCode: 1, EventMsg: 'Se actualizaron las tablas de WSFEX.' },
        },
      };
    });

    return golden('fe-rechazada-errores-eventos', [...FE, '--emitir', '--json']);
  });

  it('factura e con un flag de A, B y C: aviso', () =>
    golden('factura-e-flag-salteado', [
      'factura',
      'e',
      ...FE.slice(1),
      '--alicuota',
      '21',
      '--previsualizar',
      '--json',
    ]));

  it('fe de bienes con permiso de embarque verificado', () =>
    golden('fe-bienes-permiso', [...FE_GOODS, '--previsualizar', '--json']));

  it('fe de bienes con un permiso que ARCA no pudo verificar: aviso', () => {
    sdk.wsfex.checkPermiso.mockRejectedValue(new Error('socket hang up'));

    return golden('fe-bienes-permiso-sin-verificar', [...FE_GOODS, '--previsualizar', '--json']);
  });

  it('nce vista previa', () => golden('nce-previsualizar', [...NCE, '--previsualizar', '--json']));
  it('nce aprobada', () => golden('nce-aprobada', [...NCE, '--emitir', '--json']));
  it('nde aprobada', () =>
    golden('nde-aprobada', ['nde', '-m', '200', '--ar', '1', '--apv', '4', '--pv', '4', '--emitir', '--json']));

  it('INPUT_VALIDATION_ERROR: --cargar con un array', () =>
    golden('error-fe-lote', ['fe', '--cargar', writeInput('lote.json', [{ montoTotal: 1 }]), '--json']));

  it('INPUT_VALIDATION_ERROR: actividad fuera de la tabla', () =>
    golden('error-fe-actividad', [...FE, '--actividad', '620900', '--previsualizar', '--json']));

  it('INPUT_VALIDATION_ERROR: permiso de embarque que ARCA no reconoce', () => {
    sdk.wsfex.checkPermiso.mockResolvedValue({
      FEXCheck_PermisoResult: { ...NO_FEX_ERROR, FEXResultGet: { Status: 'NO' } },
    });

    return golden('error-fe-permiso-invalido', [...FE_GOODS, '--emitir', '--json']);
  });

  it('EMISSION_UNCERTAIN con numero e ID de solicitud', () => {
    sdk.wsfex.authorize.mockRejectedValue(new Error('socket hang up'));

    return golden('error-fe-emision-sin-confirmar', [...FE, '--emitir', '--json']);
  });

  it('WSFEX_SERVICE_NOT_AUTHORIZED', () => {
    sdk.wsfex.getParamActividades.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden('error-wsfex-no-autorizado', [...FE, '--previsualizar', '--json']);
  });

  it('ARCA_EXPORT_ERROR', () => {
    sdk.wsfex.getLastId.mockResolvedValue({
      FEXGetLast_IDResult: { FEXErr: { ErrCode: 1000, ErrMsg: 'Error interno de la aplicacion.' } },
    });

    return golden('error-fe-arca', [...FE, '--previsualizar', '--json']);
  });

  it('un incoterm que no existe: los válidos y su tabla', () =>
    golden('error-fe-incoterm', [...FE, '--tipo-expo', '1', '--incoterm', 'XXX', '--previsualizar', '--json']));

  it('ARCA_QUOTATION_ERROR sin cotizacion de aduana', () => {
    sdk.wsfex.getParamMonConCotizacion.mockResolvedValue({
      FEXGetPARAM_MON_CON_COTIZACIONResult: {
        ...NO_FEX_ERROR,
        FEXResultGet: { ClsFEXResponse_Mon_CON_Cotizacion: [] },
      },
    });

    return golden('error-fe-cotizacion', [...FE, '--previsualizar', '--json']);
  });

  it('CERTIFICATE_EXPIRED', () =>
    golden('error-fe-certificado-vencido', [...FE, '--previsualizar', '--json'], { cert: certificate('2026-11-01') }));
});

describe('otros comandos que van a ARCA', () => {
  it('VOUCHER_NOT_FOUND', () => {
    sdk.generic.call.mockImplementation(consulting(null));

    return golden('error-consultar-no-existe', ['consultar', 'fc', '99', '--json']);
  });

  it('ARCA_VOUCHER_QUERY_ERROR en consultar (ERR-1)', () => {
    sdk.generic.call.mockImplementation(failingQuery());

    return golden('error-consultar-arca', ['consultar', 'fc', '99', '--json']);
  });

  it('ARCA_VOUCHER_QUERY_ERROR en ultimos: falla uno del medio y falla el comando', () => {
    sdk.generic.call.mockImplementation(failingQuery([40]));

    return golden('error-ultimos-comprobante', ['ultimos', 'fc', '--cantidad', '3', '--json']);
  });

  describe('la E que ARCA devuelve sin sus datos no es "no existe" (ERR-15)', () => {
    const EXPORT_VOUCHER: Record<string, unknown> = EXPORT_INVOICE.FEXGetCMPResult.FEXResultGet;
    const fexResult = (row?: Record<string, unknown> | null, root: Record<string, unknown> = NO_FEX_ERROR) => ({
      FEXGetCMPResult: { ...root, ...(row === undefined ? {} : { FEXResultGet: row }) },
    });
    const NOT_FOUND = fexResult({ Cbte_nro: 0, Tipo_expo: 0 }, { FEXErr: { ErrCode: 1020, ErrMsg: 'No existe' } });

    const NO_DATA: ReadonlyArray<readonly [string, unknown]> = [
      ['vacía', {}],
      ['nula', null],
      ['sin comprobante', fexResult()],
      ['con el comprobante nulo', fexResult(null)],
      ['en ceros, sin el 1020', fexResult({ Cbte_nro: 0, Tipo_expo: 0 })],
      ['sin número', fexResult({ ...EXPORT_VOUCHER, Cbte_nro: undefined })],
      ['sin tipo de exportación', fexResult({ ...EXPORT_VOUCHER, Tipo_expo: undefined })],
      ['con un tipo que no conocemos', fexResult({ ...EXPORT_VOUCHER, Tipo_expo: 3 })],
      ['sin moneda', fexResult({ ...EXPORT_VOUCHER, Moneda_Id: '' })],
    ];

    /** Cada numero pedido, con su respuesta; los demas, la E de siempre. */
    function answering(answers: Readonly<Record<number, unknown>>) {
      return async ({ Cmp: { Cbte_nro: number } }: { Cmp: { Cbte_nro: number } }) =>
        number in answers ? answers[number] : fexResult({ ...EXPORT_VOUCHER, Cbte_nro: number });
    }

    function unknownVoucher(number: string) {
      return {
        codigo: 'ARCA_VOUCHER_QUERY_ERROR',
        detalles: { errores: [] },
        error: `ARCA devolvió una respuesta inesperada al consultar el comprobante 00004-${number} y no se sabe si existe.`,
        sugerencia:
          'Volvé a consultar en unos minutos. Si se repite, no insistas. Si estabas verificando una emisión, no la reintentes hasta saber si el comprobante existe.',
      };
    }

    async function failure(args: readonly string[]): Promise<Record<string, unknown>> {
      prepareConfig({});

      const result = await runCli([...args, '--json']);

      expect(result).toMatchObject({ code: 1, stdout: '' });

      return JSON.parse(result.stderr) as Record<string, unknown>;
    }

    it.each(['fe', 'nce', 'nde'].flatMap((kind) => NO_DATA.map(([name, answer]) => [kind, name, answer] as const)))(
      'consultar %s, %s',
      async (kind, _name, answer) => {
        sdk.wsfex.getCmp.mockResolvedValue(answer);

        expect(await failure(['consultar', kind, '8', '--pv', '4'])).toEqual(unknownVoucher('00000008'));
      },
    );

    it('consultar fe: el error entero', () => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult());

      return golden('error-consultar-fe-sin-datos', ['consultar', 'fe', '8', '--pv', '4', '--json']);
    });

    it('consultar fe en la terminal', async () => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult());
      prepareConfig({});

      const result = await runCli(['consultar', 'fe', '8', '--pv', '4']);

      expect(result.code).toBe(1);
      expect(result.stderr.replace(/[│┃\s]+/g, ' ')).toContain('00004-00000008 y no se sabe si existe.');
    });

    it.each(['fe', 'nce', 'nde'])('ultimos %s: falla uno del medio y falla el comando', async (kind) => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 6: fexResult({ Cbte_nro: 0, Tipo_expo: 0 }) }));

      expect(await failure(['ultimos', kind, '--pv', '4', '--cantidad', '3'])).toEqual(unknownVoucher('00000006'));
    });

    it.each(['nce', 'nde'])('%s: el asociado sin datos frena, y no se emite', async (kind) => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult());

      expect(await failure([kind, ...NCE.slice(1), '--emitir'])).toEqual(unknownVoucher('00000001'));
      expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
    });

    // Lo que no cambia.
    it.each(['fe', 'nce', 'nde'])('sin cambios: consultar %s con el 1020 es VOUCHER_NOT_FOUND', async (kind) => {
      sdk.wsfex.getCmp.mockResolvedValue(NOT_FOUND);

      expect(await failure(['consultar', kind, '8', '--pv', '4'])).toMatchObject({ codigo: 'VOUCHER_NOT_FOUND' });
    });

    it('sin cambios: un asociado con el 1020 frena con "ARCA no tiene"', async () => {
      sdk.wsfex.getCmp.mockResolvedValue(NOT_FOUND);

      expect(await failure(NCE)).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        error: expect.stringContaining('ARCA no tiene'),
      });
    });

    it('sin cambios: otro error de ARCA sigue en ARCA_EXPORT_ERROR', async () => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult(undefined, { FEXErr: { ErrCode: 1510, ErrMsg: 'Punto de venta' } }));

      for (const args of [
        ['consultar', 'fe', '8', '--pv', '4'],
        ['ultimos', 'fe', '--pv', '4'],
      ]) {
        expect(await failure(args)).toMatchObject({
          codigo: 'ARCA_EXPORT_ERROR',
          detalles: { errores: [{ codigo: 1510, mensaje: 'Punto de venta' }] },
        });
        process.exitCode = 0;
      }
    });

    describe('un error de ARCA al consultar la E, como en A, B y C (ARQ-22)', () => {
      const ERROR = fexResult(undefined, { FEXErr: { ErrCode: 1510, ErrMsg: 'Punto de venta' } });
      const SUGGESTION =
        'Revisá el mensaje de ARCA: si es pasajero, volvé a consultar en unos minutos; si no, corregí lo que dice. Si se repite, no insistas. Si estabas verificando una emisión, no la reintentes hasta saber si el comprobante existe.';
      const report = (voucher: string) => ({
        codigo: 'ARCA_EXPORT_ERROR',
        detalles: { errores: [{ codigo: 1510, mensaje: 'Punto de venta' }] },
        error: `ARCA devolvió un error al consultar el comprobante ${voucher} y no se sabe si existe: 1510 Punto de venta`,
        sugerencia: SUGGESTION,
      });

      beforeEach(() => void sdk.wsfex.getCmp.mockImplementation(answering({ 6: ERROR, 8: ERROR, 1: ERROR })));

      it.each(['fe', 'nce', 'nde'])('consultar %s', async (kind) => {
        expect(await failure(['consultar', kind, '8', '--pv', '4'])).toEqual(report('00004-00000008'));
      });

      it('consultar fe: el error entero', () =>
        golden('error-consultar-fe-arca', ['consultar', 'fe', '8', '--pv', '4', '--json']));

      it('consultar fe en la terminal', async () => {
        prepareConfig({});

        const result = await runCli(['consultar', 'fe', '8', '--pv', '4']);
        const shown = result.stderr.replace(/[│┃\s]+/g, ' ');

        expect(result.code).toBe(1);
        expect(shown).toContain('00004-00000008 y no se sabe si existe: 1510 Punto de venta');
        expect(shown).toContain('no la reintentes hasta saber si el comprobante existe.');
        expect(shown).not.toContain('asociado');
      });

      it.each(['fe', 'nce', 'nde'])('ultimos %s', async (kind) => {
        expect(await failure(['ultimos', kind, '--pv', '4', '--cantidad', '3'])).toEqual(report('00004-00000006'));
      });

      describe('el último número', () => {
        const detalles = { errores: [{ codigo: 1510, mensaje: 'Punto de venta' }] };

        beforeEach(
          () =>
            void sdk.wsfex.getLastCmp.mockResolvedValue({
              FEXGetLast_CMPResult: { FEXErr: { ErrCode: 1510, ErrMsg: 'Punto de venta' } },
            }),
        );

        it.each(['fe', 'nce', 'nde'])('ultimos %s: la sugerencia de consultar', async (kind) => {
          expect(await failure(['ultimos', kind, '--pv', '4'])).toEqual({
            codigo: 'ARCA_EXPORT_ERROR',
            detalles,
            error: 'ARCA devolvió un error al consultar el último número: Punto de venta',
            sugerencia: SUGGESTION,
          });
        });

        it('fe --emitir: la de emitir', async () => {
          expect(await failure([...FE, '--emitir'])).toEqual({
            codigo: 'ARCA_EXPORT_ERROR',
            detalles,
            error: 'ARCA devolvió un error al consultar el último número: Punto de venta',
            sugerencia: 'No se emitió nada. Revisá el mensaje de ARCA y reintentá.',
          });
        });
      });

      it.each(['nce', 'nde'])('%s: el texto dice que es el asociado, y no se emite', async (kind) => {
        expect(await failure([kind, ...NCE.slice(1), '--emitir'])).toEqual(report('asociado 00004-00000001'));
        expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
      });
    });

    // Con su numero y su CAE existe, pero no se entiende: la lista lo saltea y lo avisa.
    it.each<[string, unknown]>([
      ['una con CAE y un tipo que no conocemos', fexResult({ ...EXPORT_VOUCHER, Cbte_nro: 6, Tipo_expo: 3 })],
      [
        'una con el CAE como número y sin moneda',
        fexResult({ ...EXPORT_VOUCHER, Cae: 76463926585300, Cbte_nro: 6, Moneda_Id: '' }),
      ],
      ['una con CAE y sin moneda', fexResult({ ...EXPORT_VOUCHER, Cbte_nro: 6, Moneda_Id: '' })],
    ])('ultimos de la E muestra en su lugar %s y lo avisa', async (_name, answer) => {
      for (const kind of ['fe', 'nce', 'nde']) {
        sdk.wsfex.getCmp.mockImplementation(answering({ 6: answer }));
        prepareConfig({});

        const result = await runCli(['ultimos', kind, '--pv', '4', '--cantidad', '3', '--json']);
        const { comprobantes } = JSON.parse(result.stdout) as { comprobantes: Array<Record<string, unknown>> };

        expect(result.code).toBe(0);
        expect(comprobantes.map(({ numero }) => numero)).toEqual([7, 6, 5]);
        expect(comprobantes[1]).toEqual(UNREADABLE(6, '76463926585300'));
        expect(comprobantes[0]).not.toHaveProperty('error');
        expect(Object.keys(JSON.parse(result.stdout) as object)).toEqual(LIST_KEYS);
        expect(flat(result.stderr)).toContain(
          'ARCLI no pudo leer los datos de 1 comprobante: 00004-00000006. Existe en ARCA: no lo repitas.',
        );

        const text = await runCli(['ultimos', kind, '--pv', '4', '--cantidad', '3']);

        expect(text).toMatchObject({ code: 0, stderr: '' });
        expectUnreadableRow(text.stdout, '00004-00000006', 'CAE 76463926585300');
        expect(flat(text.stdout)).toContain('ARCLI no pudo leer los datos de 1 comprobante: 00004-00000006.');
        expect(text.stdout).not.toContain('No se muestra');
      }
    });

    const flat = (text: string) => text.replace(/[│┃╏║\s]+/g, ' ');
    const unreadable = (number: number) => fexResult({ ...EXPORT_VOUCHER, Cbte_nro: number, Tipo_expo: 3 });

    it('sin cambios: ultimos fe saltea un 1020 sin avisar', async () => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 6: NOT_FOUND }));
      prepareConfig({});

      const result = await runCli(['ultimos', 'fe', '--pv', '4', '--cantidad', '3', '--json']);

      expect(result).toMatchObject({ code: 0, stderr: '' });
      expect(
        (JSON.parse(result.stdout) as { comprobantes: Array<{ numero: number }> }).comprobantes.map((v) => v.numero),
      ).toEqual([7, 5]);
    });

    it('ultimos fe --json: si stdout falló, el aviso no acompaña a OUTPUT_WRITE_ERROR', async () => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 6: unreadable(6) }));
      prepareConfig({});

      let stderr = '';

      // El error de la escritura llega un turno después, como en un disco lleno.
      vi.spyOn(process.stdout, 'write').mockImplementation(() => {
        setImmediate(() => outputState.failures.set('stdout', Object.assign(new Error('write'), { code: 'ENOSPC' })));

        return true;
      });
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((stderr += String(chunk)), true));

      try {
        await createProgram().parseAsync(['node', 'arcli', 'ultimos', 'fe', '--pv', '4', '--json']);
        reportOutputFailure(outputState.failures, { commandError: undefined, json: true });
      } finally {
        outputState.failures.clear();
        vi.mocked(process.stdout.write).mockRestore();
        vi.mocked(process.stderr.write).mockRestore();
      }

      expect(JSON.parse(stderr)).toMatchObject({ codigo: 'OUTPUT_WRITE_ERROR' });
    });

    it('ultimos fe, si no se entiende ninguna: las nombra y no dice que no hay', async () => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 5: unreadable(5), 6: unreadable(6), 7: unreadable(7) }));
      prepareConfig({});

      const result = await runCli(['ultimos', 'fe', '--pv', '4', '--cantidad', '3']);

      expect(result).toMatchObject({ code: 0, stderr: '' });
      expect(flat(result.stdout)).toContain(
        'ARCLI no pudo leer los datos de 3 comprobantes: 00004-00000007, 00004-00000006 y 00004-00000005. Existen en ARCA: no los repitas.',
      );
      expect(result.stdout).not.toContain('No hay');
    });

    it('ultimos fe --json con una que no se entiende: la salida entera', () => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 6: unreadable(6) }));

      return golden('ultimos-fe-salteada', ['ultimos', 'fe', '--pv', '4', '--cantidad', '2', '--json']);
    });

    const EXISTS = {
      codigo: 'ARCA_VOUCHER_QUERY_ERROR',
      detalles: { errores: [] },
      error:
        'El comprobante 00004-00000008 existe, con el CAE 76463926585300, pero ARCLI no pudo leer los datos que devolvió ARCA.',
      sugerencia: expect.stringMatching(
        /^Si estabas verificando una emisión, ya está emitido: no lo repitas\./,
      ) as string,
    };

    it.each<[string, Record<string, unknown>]>([
      ['un tipo que no conocemos', { Tipo_expo: 3 }],
      ['sin moneda', { Moneda_Id: '' }],
      ['el CAE como número', { Cae: 76463926585300, Tipo_expo: 3 }],
    ])('consultar una E que existe y no se entiende lo dice: %s', async (_name, row) => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult({ ...EXPORT_VOUCHER, Cbte_nro: 8, ...row }));

      for (const kind of ['fe', 'nce', 'nde']) {
        expect(await failure(['consultar', kind, '8', '--pv', '4'])).toEqual(EXISTS);
      }
    });

    it.each(['00000000000000', 'NULL'])('con el CAE %j no se sabe si existe', async (Cae) => {
      sdk.wsfex.getCmp.mockResolvedValue(fexResult({ ...EXPORT_VOUCHER, Cae, Cbte_nro: 8, Tipo_expo: 3 }));

      expect(await failure(['consultar', 'fe', '8', '--pv', '4'])).toEqual(unknownVoucher('00000008'));
    });

    it('una nota sobre una E que existe y no se entiende lo dice y frena', async () => {
      sdk.wsfex.getCmp.mockResolvedValue(unreadable(1));

      expect(await failure([...NCE, '--emitir'])).toMatchObject({
        codigo: 'ARCA_VOUCHER_QUERY_ERROR',
        error: expect.stringContaining('00004-00000001 existe, con el CAE'),
      });
      expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
    });

    it.each<[string, Record<string, unknown>]>([
      ['otro número', { Cbte_nro: 9, Tipo_expo: 3 }],
      ['sin CAE', { Cae: '', Cbte_nro: 6, Tipo_expo: 3 }],
    ])('ultimos fe no saltea una que no se sabe si existe: %s', async (_name, row) => {
      sdk.wsfex.getCmp.mockImplementation(answering({ 6: fexResult({ ...EXPORT_VOUCHER, ...row }) }));

      expect(await failure(['ultimos', 'fe', '--pv', '4', '--cantidad', '3'])).toEqual(unknownVoucher('00000006'));
    });
  });

  it('ultimos saltea un 602 del medio', () => {
    sdk.generic.call.mockImplementation(
      async (service: string, method: string, params: { FeCompConsReq: { CbteNro: number } }) =>
        consulting(params.FeCompConsReq.CbteNro === 40 ? null : issuedVoucher())(service, method),
    );

    return golden('ultimos-con-hueco', ['ultimos', 'fc', '--cantidad', '3', '--json']);
  });

  // REV-54: la salida entera de cada servicio que no estaba en otro dorado.
  describe('ultimos y consultar, la salida entera', () => {
    it.each<[string, string[]]>([
      ['ultimos-fc', ['ultimos', 'fc', '--cantidad', '2', '--json']],
      ['ultimos-fc-texto', ['ultimos', 'fc', '--cantidad', '2']],
      ['ultimos-fe-texto', ['ultimos', 'fe', '--pv', '4', '--cantidad', '2']],
      ['consultar-fc', ['consultar', 'fc', '12', '--json']],
      ['consultar-fc-texto', ['consultar', 'fc', '12']],
      ['consultar-fe-texto', ['consultar', 'fe', '1', '--pv', '4']],
    ])('%s', (name, args) => golden(name, args));

    // Cada una con su número, como contesta FEXGetCMP: la 7 (la última) y la 6.
    it('ultimos-fe', () => {
      sdk.wsfex.getCmp.mockImplementation(async ({ Cmp }: { Cmp: { Cbte_nro: number } }) => ({
        FEXGetCMPResult: {
          ...NO_FEX_ERROR,
          FEXResultGet: { ...EXPORT_INVOICE.FEXGetCMPResult.FEXResultGet, Cbte_nro: Cmp.Cbte_nro },
        },
      }));

      return golden('ultimos-fe', ['ultimos', 'fe', '--pv', '4', '--cantidad', '2', '--json']);
    });

    it.each<[string, string[]]>([
      ['ultimos-fc-vacio', ['ultimos', 'fc', '--json']],
      ['ultimos-fc-vacio-texto', ['ultimos', 'fc']],
      ['ultimos-fe-vacio', ['ultimos', 'fe', '--pv', '4', '--json']],
      ['ultimos-fe-vacio-texto', ['ultimos', 'fe', '--pv', '4']],
    ])('%s', (name, args) => {
      sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: 0 });
      sdk.wsfex.getLastCmp.mockResolvedValue({
        FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: { Cbte_nro: 0 } },
      });

      return golden(name, args);
    });
  });

  it('una nota sin --apv: la solicitud y la consulta van al punto de venta de la nota (ARQ-22)', async () => {
    const note = ['ncc', '-m', '100', '--cs', '--cfinal', '--ac', 'fc', '--ar', '12', '--previsualizar', '--json'];

    for (const [args, pointOfSale] of [
      [note, 3],
      [[...note, '--pv', '5'], 5],
    ] as const) {
      sdk.generic.call.mockClear();
      prepareConfig({});

      const result = await runCli(args);

      expect(result).toMatchObject({ code: 0 });
      expect(JSON.parse(result.stdout)).toMatchObject({
        solicitud: { CbtesAsoc: [{ Nro: 12, PtoVta: pointOfSale, Tipo: 11 }] },
      });
      expect(sdk.generic.call).toHaveBeenCalledWith('wsfe', 'FECompConsultar', {
        FeCompConsReq: { CbteNro: 12, CbteTipo: 11, PtoVta: pointOfSale },
      });
    }
  });

  it.each([
    ['nce', 'fe', NCE.slice(1, 3)],
    ['ncc', 'fc', ['-m', '100', '--cs', '--cfinal']],
  ])(
    '%s: con --ar de otro que el asociado ajeno del JSON falta el punto de venta; con el propio, no (ARQ-22)',
    async (kind, atajo, args) => {
      const load = async (cuit: number) => {
        const path = writeInput('nota.json', {
          comprobanteAsociado: { atajo, cuit: String(cuit), numero: 5, puntoVenta: 4 },
        });

        prepareConfig({});

        return runCli([kind, ...args, '--pv', '4', '--cargar', path, '--ar', '1', '--previsualizar', '--json']);
      };
      const foreign = await load(CLIENT_CUIT);

      expect(foreign.code).toBe(1);
      expect(JSON.parse(foreign.stderr)).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        error: expect.stringContaining('Falta el punto de venta del comprobante asociado'),
      });
      process.exitCode = 0;
      expect(await load(CUIT)).toMatchObject({ code: 0 });
    },
  );

  // ARQ-22: como la E.
  describe('ultimos de A, B y C con uno que existe y no se puede leer', () => {
    const flat = (text: string) => text.replace(/[│┃╏║\s]+/g, ' ');
    const answering = (broken: (number: number) => boolean) => {
      sdk.generic.call.mockImplementation(
        async (service: string, method: string, params: { FeCompConsReq: { CbteNro: number } }) => {
          const number = params.FeCompConsReq.CbteNro;

          return broken(number)
            ? {
                FECompConsultarResult: {
                  ResultGet: { CbteDesde: number, CbteHasta: number, CodAutorizacion: '76463926585300' },
                },
              }
            : consulting(issuedVoucher())(service, method);
        },
      );
    };

    it.each(['fa', 'fb', 'fc', 'fcea', 'nca', 'ndc', 'ncec', 'rc'])(
      '%s: va en su lugar y se avisa; con --json, en stderr',
      async (kind) => {
        answering((number) => number === 41);
        prepareConfig({});

        const json = await runCli(['ultimos', kind, '--cantidad', '3', '--json']);
        const { comprobantes } = JSON.parse(json.stdout) as { comprobantes: Array<Record<string, unknown>> };
        const position = comprobantes.findIndex(({ numero }) => numero === 41);
        const notice = 'ARCLI no pudo leer los datos de 1 comprobante: 00003-00000041. Existe en ARCA: no lo repitas.';

        expect(json.code).toBe(0);
        expect(Object.keys(JSON.parse(json.stdout) as object)).toEqual(LIST_KEYS);
        expect(comprobantes).toHaveLength(3);
        expect(comprobantes.map(({ numero }) => Number(numero))).toEqual(
          comprobantes.map(({ numero }) => Number(numero)).sort((left, right) => right - left),
        );
        expect(comprobantes[position]).toEqual(UNREADABLE(41, '76463926585300'));
        expect(comprobantes.filter((voucher) => 'error' in voucher)).toHaveLength(1);
        expect(flat(json.stderr)).toContain(notice);

        const text = await runCli(['ultimos', kind, '--cantidad', '3']);

        expect(text).toMatchObject({ code: 0, stderr: '' });
        expectUnreadableRow(text.stdout, '00003-00000041', 'CAE 76463926585300');
        expect(flat(text.stdout)).toContain(notice);
        expect(text.stdout).not.toContain('No se muestra');
      },
    );

    it('la salida entera, con --json y en texto', async () => {
      answering((number) => number === 41);
      await golden('ultimos-ilegible', ['ultimos', 'fc', '--cantidad', '2', '--json']);
      await golden('ultimos-ilegible-texto', ['ultimos', 'fc', '--cantidad', '2']);
    });

    it('si no se puede leer ninguno, los nombra y no dice que no hay', async () => {
      answering(() => true);
      prepareConfig({});

      const text = await runCli(['ultimos', 'fc', '--cantidad', '2']);

      expect(text).toMatchObject({ code: 0, stderr: '' });
      expect(flat(text.stdout)).toContain('ARCLI no pudo leer los datos de 2 comprobantes: ');
      expect(text.stdout.match(/No se pudieron leer sus datos/g)).toHaveLength(2);
      expect(text.stdout).not.toContain('No hay');
    });

    it('consultar falla con el mismo código', async () => {
      answering(() => true);
      prepareConfig({});

      const result = await runCli(['consultar', 'fc', '40', '--json']);

      expect(result.code).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        codigo: 'ARCA_VOUCHER_QUERY_ERROR',
        detalles: { errores: [] },
        error: expect.stringContaining('00003-00000040 existe, con el CAE 76463926585300'),
      });
    });
  });

  // Con estos comandos se verifica una emisión: no pueden decir que no se emitió ni mandar a emitir.
  describe('un error al consultar no habla de emitir', () => {
    const VERIFY = 'Si estabas verificando una emisión, no la reintentes hasta saber si el comprobante existe.';

    async function failure(args: readonly string[]): Promise<Record<string, unknown>> {
      prepareConfig({});
      process.exitCode = 0;

      const result = await runCli([...args, '--json']);

      expect(result).toMatchObject({ code: 1, stdout: '' });

      return JSON.parse(result.stderr) as Record<string, unknown>;
    }

    const fail = (error: Error) => {
      sdk.generic.call.mockRejectedValue(error);
      sdk.wsfe.getLastVoucher.mockRejectedValue(error);
      sdk.wsfe.getQuotation.mockRejectedValue(error);
      sdk.wsfex.getCmp.mockRejectedValue(error);
      sdk.wsaa.login.mockRejectedValue(error);
    };

    it.each<[string, string[]]>([
      ['ultimos fc', ['ultimos', 'fc']],
      ['consultar fc', ['consultar', 'fc', '9']],
      ['ultimos fe', ['ultimos', 'fe', '--pv', '4']],
      ['consultar fe', ['consultar', 'fe', '9', '--pv', '4']],
      ['parametros cotizacion', ['parametros', 'cotizacion', 'USD']],
    ])('%s: TRANSIENT_ERROR', async (_name, args) => {
      fail(new Error('(502) Transacción Activa'));
      expect(await failure(args)).toEqual({
        codigo: 'TRANSIENT_ERROR',
        detalles: null,
        error: '(502) Transacción Activa',
        sugerencia: `ARCA devolvió una transacción activa. Esperá unos segundos y repetí la consulta. ${VERIFY}`,
      });

      fail(new Error('ns1:coe.alreadyAuthenticated'));
      expect(await failure(args)).toMatchObject({
        codigo: 'TRANSIENT_ERROR',
        sugerencia: `ARCA todavía tiene abierta una sesión anterior. Esperá un par de minutos y repetí la consulta. ${VERIFY}`,
      });
    });

    it('ultimos fc: ARCA_LAST_VOUCHER_ERROR', async () => {
      sdk.wsfe.getLastVoucher.mockResolvedValue({ errors: { err: [{ code: 501, msg: 'Error interno' }] } });

      expect(await failure(['ultimos', 'fc'])).toEqual({
        codigo: 'ARCA_LAST_VOUCHER_ERROR',
        detalles: {
          deprecado: ['`code` y `msg` de `detalles.errores` se sacan en la 3.0.0: usá `codigo` y `mensaje`.'],
          errores: [{ code: 501, codigo: 501, mensaje: 'Error interno', msg: 'Error interno' }],
        },
        error: 'ARCA devolvió un error al pedir el último comprobante del punto de venta 3: 501 Error interno',
        sugerencia: `Revisá el mensaje de ARCA: si es pasajero, volvé a consultar en unos minutos; si no, corregí lo que dice. Si se repite, no insistas. ${VERIFY}`,
      });
    });

    it('sin cambios al facturar: antes de la llamada que emite, no se emitió nada', async () => {
      sdk.wsfe.getLastVoucher.mockResolvedValue({ errors: { err: [{ code: 501, msg: 'x' }] } });
      expect(await failure([...FC, '--emitir'])).toMatchObject({
        codigo: 'ARCA_LAST_VOUCHER_ERROR',
        sugerencia: 'No se emitió nada. Revisá el mensaje de ARCA y reintentá.',
      });

      sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('Transacción Activa'));
      expect(await failure([...FC, '--emitir'])).toMatchObject({
        codigo: 'TRANSIENT_ERROR',
        sugerencia: expect.stringContaining('reintentá la emisión'),
      });
    });
  });

  it('consultar con un error transitorio sigue siendo TRANSIENT_ERROR', () => {
    sdk.generic.call.mockRejectedValue(new Error('ns1:coe.alreadyAuthenticated'));

    return golden('error-consultar-transitorio', ['consultar', 'fc', '99', '--json']);
  });

  it('consultar con una excepción que dice "no existe" es UNEXPECTED_ERROR (ERR-1)', () => {
    sdk.generic.call.mockRejectedValue(new Error('El dominio no existe'));

    return golden('error-consultar-excepcion', ['consultar', 'fc', '99', '--json']);
  });

  it('consultar sin autorizar sigue siendo WSFE_SERVICE_NOT_AUTHORIZED', () => {
    sdk.generic.call.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden('error-consultar-no-autorizado', ['consultar', 'fc', '99', '--json']);
  });

  it('consultar una NC A con asociado, período, vencimiento, misma moneda y opcionales (SDK-13)', () => {
    sdk.generic.call.mockImplementation(
      consulting(
        issuedVoucher({
          CanMisMonExt: 'S',
          CbteFch: '20261115',
          CbtesAsoc: { CbteAsoc: [{ CbteFch: '20261110', Cuit: String(CUIT), Nro: 12, PtoVta: 3, Tipo: 1 }] },
          CondicionIVAReceptorId: 1,
          DocNro: CLIENT_CUIT,
          DocTipo: 80,
          FchServDesde: '20261001',
          FchServHasta: '20261031',
          FchVtoPago: '20261125',
          ImpIVA: 21,
          ImpNeto: 100,
          ImpTotal: 156,
          ImpTrib: 35,
          Iva: { AlicIva: [{ BaseImp: 100, Id: 5, Importe: 21 }] },
          MonCotiz: 1452.5,
          MonId: 'DOL',
          Observaciones: {
            Obs: [{ Code: 10217, Msg: 'El credito fiscal discriminado sera de uso exclusivo del receptor.' }],
          },
          Opcionales: { Opcional: [{ Id: '22', Valor: 'N' }] },
          Tributos: { Tributo: [{ Alic: 35, BaseImp: 100, Desc: 'Percepción IIBB', Id: 2, Importe: 35 }] },
        }),
      ),
    );

    return golden('consultar-nca', ['consultar', 'nca', '13', '--json']);
  });

  it('ARCA_LAST_VOUCHER_ERROR en ultimos', () => {
    sdk.wsfe.getLastVoucher.mockResolvedValue({
      errors: { err: [{ code: 11002, msg: 'Punto de venta no habilitado.' }] },
    });

    return golden('error-ultimos', ['ultimos', 'fc', '--json']);
  });

  it('padron de un responsable inscripto', () => golden('padron', ['padron', String(CLIENT_CUIT), '--json']));

  it('padron de un monotributista, con la letra y el periodo de la categoria', () => {
    // Recortado de la respuesta real de ARCA testing para 20333333334 (17/11/2026).
    sdk.padron.getTaxpayerDetails.mockResolvedValue({
      datosGenerales: {
        apellido: 'PEREZ TEST',
        domicilioFiscal: { codPostal: '1406', direccion: 'MARTINEZ VICTOR 423' },
        estadoClave: 'ACTIVO',
        nombre: 'JUAN',
        tipoPersona: 'FISICA',
      },
      datosMonotributo: {
        actividadMonotributista: { descripcionActividad: 'CULTIVO DE FRUTAS DE CAROZO', idActividad: 12320 },
        categoriaMonotributo: {
          descripcionCategoria: 'E VENTAS DE COSAS MUEBLES',
          idCategoria: 47,
          idImpuesto: 20,
          periodo: 201309,
        },
        impuesto: [{ descripcionImpuesto: 'MONOTRIBUTO', estadoImpuesto: 'AC', idImpuesto: 20, periodo: 201309 }],
      },
    });

    return golden('padron-monotributista', ['padron', '20333333334', '--json']);
  });

  it('TAXPAYER_NOT_FOUND', () => {
    sdk.padron.getTaxpayerDetails.mockResolvedValue(null);

    return golden('error-padron-no-existe', ['padron', String(CLIENT_CUIT), '--json']);
  });

  it('PADRON_SERVICE_NOT_AUTHORIZED', () => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden('error-padron-no-autorizado', ['padron', String(CLIENT_CUIT), '--json']);
  });

  it('FCE_SERVICE_NOT_AUTHORIZED', () => {
    sdk.wsfecred.consultarMontoObligadoRecepcion.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized'));

    return golden('error-fce-no-autorizado', ['fce-obligado', String(CLIENT_CUIT), '--json']);
  });

  it('FCE_OBLIGATION_ERROR', () => {
    sdk.wsfecred.consultarMontoObligadoRecepcion.mockResolvedValue({
      consultarMontoObligadoRecepcionReturn: {
        arrayErrores: { codigoDescripcion: [{ codigo: 1101, descripcion: 'El CUIT consultado no es valido.' }] },
      },
    });

    return golden('error-fce-obligacion', ['fce-obligado', String(CLIENT_CUIT), '--json']);
  });

  it('constatar: constatado', () => golden('constatar', [...CONSTATAR, '--json']));

  it('constatar: no constatado, exit 2', () => {
    sdk.wscdc.constatar.mockImplementation(
      constatarAnswer('R', [
        { Code: 100, Msg: 'El CAE informado no existe registrado y autorizado en las bases del organismo.' },
      ]),
    );

    return golden('constatar-no-constatado', [...CONSTATAR, '--json']);
  });

  it('WSCDC_SERVICE_NOT_AUTHORIZED', () => {
    sdk.wsaa.login.mockRejectedValue(
      new Error('ns1:coe.notAuthorized: Computador no autorizado a acceder al servicio'),
    );

    return golden('error-constatar-no-autorizado', [...CONSTATAR, '--json']);
  });

  it('ARCA_UNAVAILABLE', () => {
    sdk.wsfe.getServerStatus.mockRejectedValue(new Error('connect ETIMEDOUT'));

    return golden('error-estado', ['estado', '--json']);
  });

  it('ARCA_PARAMETERS_ERROR', () => {
    sdk.wsfe.getVoucherTypes.mockResolvedValue({
      errors: { err: [{ code: 600, msg: 'ValidacionDeToken: No aparecio CUIT.' }] },
    });

    return golden('error-parametros', ['parametros', 'comprobantes', '--json']);
  });

  it('ARCA_QUOTATION_ERROR en parametros cotizacion', () => {
    sdk.wsfe.getQuotation.mockResolvedValue({
      errors: { err: [{ code: 600, msg: 'ValidacionDeToken: No aparecio CUIT.' }] },
    });

    return golden('error-parametros-cotizacion', ['parametros', 'cotizacion', 'USD', '--json']);
  });
});

describe('monotributo', () => {
  // La pagina real de ARCA (valores desde el 1/08/2026), sin red.
  const PAGE = readFileSync(
    new URL('../../modules/monotributo/__tests__/fixtures/categorias.html', import.meta.url),
    'utf8',
  );

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(PAGE)),
    );
    // El CUIT de la config es monotributista, categoria E.
    sdk.padron.getTaxpayerDetails.mockResolvedValue({
      datosGenerales: { apellido: 'PEREZ', estadoClave: 'ACTIVO', nombre: 'JUAN', tipoPersona: 'FISICA' },
      datosMonotributo: {
        categoriaMonotributo: { descripcionCategoria: 'E LOCACIONES DE SERVICIO', idCategoria: 47, periodo: 202602 },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('la tabla leída de ARCA, con la categoría del padrón', () => golden('monotributo', ['monotributo', '--json']));

  it('una categoría', () => golden('monotributo-categoria', ['monotributo', '--categoria', 'k', '--json']));

  it('INPUT_VALIDATION_ERROR: una letra que no es categoría', () =>
    golden('error-monotributo-categoria', ['monotributo', '--categoria', 'Z', '--json']));
});

describe('json en la config, sin --json', () => {
  const JSON_DEFAULT = { output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: true } };

  it('el resultado sale en JSON', () =>
    golden('config-json-resultado', [...FC, '--previsualizar'], { config: JSON_DEFAULT }));

  it('el error sale en JSON', () => golden('config-json-error', ['fc', '--monto', 'abc'], { config: JSON_DEFAULT }));
});

describe('certificado (CERTIFICATE_*)', () => {
  function writeCertificate(name: string, pem: string): string {
    const path = join(configDir, name);

    writeFileSync(path, pem);

    return path;
  }

  it('CERTIFICATE_REQUEST_PENDING', async () => {
    prepareConfig({});
    await runCli(['certificado', 'generar', '--testing', '--json']);
    process.exitCode = 0;

    await golden('error-certificado-pedido-pendiente', ['certificado', 'generar', '--testing', '--json']);
  });

  it('CERTIFICATE_INVALID', () =>
    golden('error-certificado-invalido', [
      'certificado',
      'importar',
      writeCertificate('roto.crt', 'no es un certificado'),
      '--json',
    ]));

  it('CERTIFICATE_CUIT_MISMATCH', () =>
    golden('error-certificado-otro-cuit', [
      ...['certificado', 'importar', writeCertificate('otro.crt', certificate('2027-11-17', { cuit: CLIENT_CUIT }))],
      '--json',
    ]));

  it('CERTIFICATE_EXPIRED al importar', () =>
    golden('error-certificado-importar-vencido', [
      ...['certificado', 'importar', writeCertificate('vencido.crt', certificate('2026-11-01'))],
      '--json',
    ]));

  it('CERTIFICATE_ENVIRONMENT_UNKNOWN', () =>
    golden('error-certificado-emisor-desconocido', [
      ...['certificado', 'importar', writeCertificate('otro.crt', certificate('2027-11-17', { issuer: 'Otra CA' }))],
      '--json',
    ]));

  it('CERTIFICATE_KEY_MISMATCH', () =>
    golden('error-certificado-otra-clave', [
      ...['certificado', 'importar', writeCertificate('otro.crt', certificate('2027-11-17', { otherKey: true }))],
      '--json',
    ]));

  it('CERTIFICATE_REPLACE_CONFIRMATION', () =>
    golden('error-certificado-reemplazar', [
      ...['certificado', 'importar', writeCertificate('nuevo.crt', certificate('2028-01-17'))],
      '--json',
    ]));
});

// Lo que faltaba fijar antes de REV-49 (el JSON como objetos): byte a byte, por el comando entero.

describe('consultas y comandos sin dorado (REV-49)', () => {
  it('parametros: la lista de tablas', () => golden('parametros', ['parametros', '--json']));

  it('parametros de una tabla, con y sin detalle y vigencia', () => {
    sdk.wsfe.getVoucherTypes.mockResolvedValue({
      resultGet: {
        cbteTipo: [
          { cmp_Clase: 'A', desc: 'Factura A', fchDesde: '20100917', fchHasta: 'NULL', id: 1 },
          { desc: 'Factura C', fchDesde: '20110330', fchHasta: '20301231', id: 11 },
        ],
      },
    });

    return golden('parametros-comprobantes', ['parametros', 'comprobantes', '--json']);
  });

  it('parametros de una tabla de exportación: la misma forma', () => {
    sdk.wsfex.getParamTipoExpo.mockResolvedValue({
      FEXGetPARAM_Tipo_ExpoResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXResultGet: {
          ClsFEXResponse_Tex: [
            { Tex_Ds: 'Exportación definitiva de Bienes', Tex_Id: 1, Tex_vig_desde: '20100101', Tex_vig_hasta: 'NULL' },
            { Tex_Ds: 'Servicios', Tex_Id: 2, Tex_vig_desde: '20100101', Tex_vig_hasta: '20301231' },
          ],
        },
      },
    });

    return golden('parametros-tipos-exportacion', ['parametros', 'tipos-exportacion', '--json']);
  });

  it('parametros cotizacion', () => golden('parametros-cotizacion', ['parametros', 'cotizacion', 'USD', '--json']));

  it('parametros cotizacion sin fecha', () => {
    sdk.wsfe.getQuotation.mockResolvedValue({ resultGet: { monCotiz: 1452.5, monId: 'DOL' } });

    return golden('parametros-cotizacion-sin-fecha', ['parametros', 'cotizacion', 'USD', '--json']);
  });

  it('estado con el punto de venta habilitado', () => {
    sdk.wsfe.getSalesPoints.mockResolvedValue({
      resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE - RECE', fchBaja: 'NULL', nro: 3 }] },
    });

    return golden('estado', ['estado', '--json']);
  });

  it('estado sin respuesta de WSFEX: lo demás y el exit code no cambian (ARQ-22)', () => {
    sdk.wsfe.getSalesPoints.mockResolvedValue({ resultGet: { ptoVenta: [] } });
    sdk.wsfexStatus.fetch.mockRejectedValue(new Error('connect ETIMEDOUT'));

    return golden('estado-sin-wsfex', ['estado', '--json']);
  });

  it('estado sin punto de venta configurado', () => {
    sdk.wsfe.getSalesPoints.mockResolvedValue({ resultGet: { ptoVenta: [] } });

    return golden('estado-sin-punto-de-venta', ['estado', '--json'], { config: { puntoVentaPorDefecto: undefined } });
  });

  it('consultar una E', () => golden('consultar-fe', ['consultar', 'fe', '1', '--pv', '4', '--json']));

  // El nombre del país sale de la tabla de WSFEX, como en la vista previa al emitir: solo en texto.
  it('consultar una E con --json no pide la tabla de países', async () => {
    prepareConfig({});
    await runCli(['consultar', 'fe', '1', '--pv', '4', '--json']);

    expect(sdk.wsfex.getParamDstPais).not.toHaveBeenCalled();
  });

  it('consultar una E en texto nombra el país; si la tabla falla, sale con el código y sin error', async () => {
    prepareConfig({});

    expect((await runCli(['consultar', 'fe', '1', '--pv', '4'])).stdout).toMatch(/País de destino\s+212 - ESTADOS/);

    sdk.wsfex.getParamDstPais.mockRejectedValue(new Error('connect ETIMEDOUT'));

    const failed = await runCli(['consultar', 'fe', '1', '--pv', '4']);

    expect(failed.code).toBe(0);
    expect(failed.stdout).toMatch(/País de destino\s+212\s+│/);
    expect(failed.stderr).not.toContain('ETIMEDOUT');
  });

  // FEXGetCMP trae los permisos de embarque de una E de bienes en `Permisos.Permiso` (`Id_permiso`, `Dst_merc`).
  it('consultar una E de bienes con sus permisos de embarque', () => {
    sdk.wsfex.getCmp.mockResolvedValue({
      FEXGetCMPResult: {
        ...NO_FEX_ERROR,
        FEXResultGet: {
          ...EXPORT_INVOICE.FEXGetCMPResult.FEXResultGet,
          Incoterms: 'FOB',
          Incoterms_Ds: 'Free on board',
          Permiso_existente: 'S',
          Permisos: {
            Permiso: [
              { Dst_merc: 212, Id_permiso: '26001EC01000001A' },
              { Dst_merc: 212, Id_permiso: '26001EC01000002B' },
            ],
          },
          Tipo_expo: 1,
        },
      },
    });

    return golden('consultar-fe-permisos', ['consultar', 'fe', '1', '--pv', '4', '--json']);
  });

  it('consultar una nota E con su asociado', () => {
    sdk.wsfex.getCmp.mockResolvedValue({
      FEXGetCMPResult: {
        ...NO_FEX_ERROR,
        FEXResultGet: {
          ...EXPORT_INVOICE.FEXGetCMPResult.FEXResultGet,
          Cbte_tipo: 21,
          Cmps_asoc: { Cmp_asoc: { Cbte_cuit: CUIT, Cbte_nro: 1, Cbte_punto_vta: 4, Cbte_tipo: 19 } },
        },
      },
    });

    return golden('consultar-nce', ['consultar', 'nce', '1', '--pv', '4', '--json']);
  });

  it('consultar una nota de débito E con su asociado', () => {
    sdk.wsfex.getCmp.mockResolvedValue({
      FEXGetCMPResult: {
        ...NO_FEX_ERROR,
        FEXResultGet: {
          ...EXPORT_INVOICE.FEXGetCMPResult.FEXResultGet,
          Cbte_nro: 2,
          Cbte_tipo: 20,
          Imp_total: 300,
          Cmps_asoc: { Cmp_asoc: { Cbte_cuit: CUIT, Cbte_nro: 1, Cbte_punto_vta: 4, Cbte_tipo: 19 } },
        },
      },
    });

    return golden('consultar-nde', ['consultar', 'nde', '2', '--pv', '4', '--json']);
  });

  it('fce-obligado', () => golden('fce-obligado', ['fce-obligado', String(CLIENT_CUIT), '--json']));

  it('config', () => golden('config', ['config', '--json'], { config: { pdfCarpeta: join(configDir, 'pdfs') } }));

  it('config con filasPorLista y los datos opcionales', () =>
    golden('config-completa', ['config', '--json'], {
      config: {
        emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
        filasPorLista: 20,
        monotributo: { tope: 1000000 },
        pdfCarpeta: join(configDir, 'pdfs'),
      },
    }));

  it('config ruta', () => golden('config-ruta', ['config', 'ruta', '--json']));

  it('config establecer', () =>
    golden('config-establecer', ['config', 'establecer', 'puntoVenta', '5', '--json'], {
      config: { pdfCarpeta: join(configDir, 'pdfs') },
    }));

  it('config eliminar', () =>
    golden('config-eliminar', ['config', 'eliminar', 'puntoVenta', '--json'], {
      config: { pdfCarpeta: join(configDir, 'pdfs') },
    }));

  it('config establecer con otra clave rota: avisos', () =>
    golden('config-establecer-avisos', ['config', 'establecer', 'puntoVenta', '5', '--json'], {
      config: { cuit: '123', filasPorLista: 'x', pdfCarpeta: join(configDir, 'pdfs') },
    }));

  it('config revisar', () =>
    golden('config-revisar', ['config', 'revisar', '--json'], {
      config: { pdfCarpeta: join(configDir, 'pdfs') },
    }));

  it('pdf estado', () => golden('pdf-estado', ['pdf', 'estado', '--json']));

  it('pdf instalar', () => golden('pdf-instalar', ['pdf', 'instalar', '--json']));

  it('pdf desinstalar', () => golden('pdf-desinstalar', ['pdf', 'desinstalar', '--json']));

  it.each([
    ['completado', ['completado']],
    ['completado-instalar', ['completado', 'instalar', 'zsh']],
    ['completado-desinstalar', ['completado', 'desinstalar', 'zsh']],
  ])('%s', (name, args) => {
    vi.stubEnv('SHELL', '/bin/zsh');
    vi.stubEnv('ZDOTDIR', configDir);

    return golden(name, [...args, '--json']);
  });

  it('acceso-directo', () => {
    vi.mocked(createDesktopShortcut).mockReturnValue({
      path: '/escritorio/ARCLI.app',
      replaced: false,
      usesInstalledArcli: true,
    });

    return golden('acceso-directo', ['acceso-directo', '--json']);
  });

  it('certificado generar', () =>
    golden('certificado-generar', ['certificado', 'generar', '--testing', '--alias', 'prueba', '--json']));

  it('certificado importar', () => {
    const path = join(configDir, 'nuevo.crt');

    writeFileSync(path, certificate('2028-01-17'));

    return golden('certificado-importar', ['certificado', 'importar', path, '--reemplazar', '--json']);
  });
});

describe('objeto o array según lo que entró por --cargar (REV-49)', () => {
  it.each<[string, string, unknown, string[]]>([
    ['cargar-objeto', 'objeto.json', batchItem(1000), []],
    ['cargar-objeto-bruto', 'objeto.json', batchItem(1000), ['--bruto']],
    ['lote-de-uno', 'lote.json', [batchItem(1000)], []],
    ['lote-de-uno-bruto', 'lote.json', [batchItem(1000)], ['--bruto']],
  ])('%s', (name, file, content, flags) =>
    golden(name, ['fc', '--cargar', writeInput(file, content), '--emitir', '--json', ...flags]),
  );
});

describe('el PDF en el resultado (REV-49)', () => {
  const withIssuer = () => ({
    config: {
      emisor: {
        condicionIva: 'responsable-inscripto',
        domicilio: 'Calle 123',
        inicioActividades: '20200301',
        razonSocial: 'Ana Gomez',
      },
      pdfCarpeta: join(configDir, 'pdfs'),
    },
  });
  const APPROVED_FE = [...FE, '--pv', '4', '--cuit-pais', '55000002126'];
  const PDF = ['--emitir', '--exportar-pdf', '--json'];

  const saved = () => mockPdfRender(async () => new Uint8Array([1]));
  const broken = () =>
    mockPdfRender(async () => {
      throw new Error('no se pudo abrir la fuente');
    });

  it.each<[string, string[]]>([
    ['fc-pdf', FC],
    ['fa-pdf', FA],
    ['fb-pdf', FB],
    ['fe-pdf', APPROVED_FE],
    ['nce-pdf', NCE],
  ])('%s: pdf.ruta', (name, args) => {
    saved();

    return golden(name, [...args, ...PDF], withIssuer());
  });

  it.each<[string, string[]]>([
    ['fc-pdf-bruto', FC],
    ['fe-pdf-bruto', APPROVED_FE],
  ])('%s: pdf.ruta y después la respuesta', (name, args) => {
    saved();

    return golden(name, [...args, ...PDF, '--bruto'], withIssuer());
  });

  it.each<[string, string[]]>([
    ['fc-pdf-error-bruto', FC],
    ['fe-pdf-error-bruto', APPROVED_FE],
  ])('%s: pdf.error sin sugerencia propia, con el comando para generarlo', (name, args) => {
    broken();

    return golden(name, [...args, ...PDF, '--bruto'], withIssuer());
  });

  it('fe sin los datos del emisor: pdf.error con sugerencia', () =>
    golden('fe-pdf-sin-emisor', [...APPROVED_FE, ...PDF], { config: { emisor: {} } }));

  it('un lote: cada uno con su PDF', () => {
    saved();

    return golden(
      'lote-pdf',
      ['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), ...PDF],
      withIssuer(),
    );
  });
});

describe('errores sin dorado (REV-49)', () => {
  it('InputIssuesError sin sugerencia', () =>
    golden('error-config-establecer', ['config', 'establecer', 'entorno', 'demo', '--json']));

  it('InputIssuesError con sugerencia', () =>
    golden('error-config-guardada', ['estado', '--json'], { config: { cuit: '123' } }));

  it('un JSON ilegible: ruta y causa', () => {
    const path = join(configDir, 'datos.json');

    writeFileSync(path, '{"monto": 1');

    return golden('error-cargar-ilegible', ['fc', '--cargar', path, '--json']);
  });

  it('un error de archivo, con su sugerencia', () =>
    golden('error-archivo', ['fc', '--cargar', makeFolder(), '--json']));
});

describe('el error del comando si además falló stdout (REV-49)', () => {
  const LOST = { lostStdout: true };

  it('de zod, sin sugerencia propia', () => golden('sin-salida-zod', ['fc', '--cs', '--cfinal', '--json'], LOST));

  it('InputIssuesError, con sugerencia', () =>
    golden('sin-salida-config-guardada', ['estado', '--json'], { ...LOST, config: { cuit: '123' } }));

  it('de uso', () => golden('sin-salida-uso', ['fc', '--montoo', '1', '--json'], LOST));

  it('de archivo', () => golden('sin-salida-archivo', ['fc', '--cargar', makeFolder(), '--json'], LOST));

  it('transitorio', () => {
    sdk.wsfe.getLastVoucher.mockRejectedValue(new Error('(502) Transacción Activa'));

    return golden('sin-salida-transitorio', [...FC, '--emitir', '--json'], LOST);
  });

  it('EMISSION_UNCERTAIN de la E', () => {
    sdk.wsfex.authorize.mockRejectedValue(new Error('socket hang up'));

    return golden('sin-salida-fe-sin-confirmar', [...FE, '--emitir', '--json'], LOST);
  });

  it('lote cortado, con los emitidos', () => {
    sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockRejectedValueOnce(new Error('socket hang up'));

    return golden(
      'sin-salida-lote-cortado',
      ['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), '--emitir', '--json'],
      LOST,
    );
  });

  it.each<[string, string[]]>([
    ['sin-salida-fc-previsualizar', [...FC, '--previsualizar']],
    ['sin-salida-fc-aprobada', [...FC, '--emitir']],
    ['sin-salida-fe-aprobada', [...FE, '--emitir']],
  ])('%s: OUTPUT_WRITE_ERROR', (name, args) => golden(name, [...args, '--json'], LOST));
});

describe('el panel de EMISSION_UNCERTAIN no cambia con los datos del JSON (REV-49)', () => {
  it.each<[string, string[]]>([
    ['fa', FA],
    ['fb', FB],
    ['fc', FC],
    ['fcea', FCEA],
    ['fe', FE],
    ['nce', NCE],
    ['nde', ['nde', ...NCE.slice(1)]],
  ])('%s', (name, args) => {
    sdk.wsfe.createVoucher.mockRejectedValue(new Error('socket hang up'));
    sdk.wsfex.authorize.mockRejectedValue(new Error('socket hang up'));

    return golden(`panel-sin-confirmar-${name}`, [...args, '--emitir']);
  });
});

describe('lo que suma el JSON de error (REV-49)', () => {
  async function jsonError(args: readonly string[], setup: Setup = {}): Promise<Record<string, unknown>> {
    prepareConfig(setup);

    const result = await runCli([...args, '--json'], setup);

    expect(result.code).toBe(1);

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  const NDE = ['nde', ...NCE.slice(1)];
  const RC = ['rc', '-m', '1000', '--cs', '--cfinal'];
  const UNCERTAIN: ReadonlyArray<[string, string[], Record<string, unknown>]> = [
    ['fa', FA, { numero: 42, puntoVenta: 3, tipoArca: 1 }],
    ['fb', FB, { numero: 42, puntoVenta: 3, tipoArca: 6 }],
    ['fc', FC, { numero: 42, puntoVenta: 3, tipoArca: 11 }],
    ['fc en otro punto de venta', [...FC, '--pv', '7'], { numero: 42, puntoVenta: 7, tipoArca: 11 }],
    ['rc', RC, { numero: 42, puntoVenta: 3, tipoArca: 15 }],
    ['ncc', NCC, { numero: 42, puntoVenta: 3, tipoArca: 13 }],
    ['fcea', FCEA, { numero: 42, puntoVenta: 3, tipoArca: 201 }],
    ['fe', [...FE, '--pv', '4'], { idSolicitud: 42, numero: 8, puntoVenta: 4, tipoArca: 19 }],
    ['nde', NDE, { idSolicitud: 42, numero: 8, puntoVenta: 4, tipoArca: 20 }],
    ['nce', NCE, { idSolicitud: 42, numero: 8, puntoVenta: 4, tipoArca: 21 }],
  ];

  it.each(UNCERTAIN)('EMISSION_UNCERTAIN, %s: entorno, numero, puntoVenta y tipoArca', async (_name, args, details) => {
    sdk.wsfe.createVoucher.mockRejectedValue(new Error('socket hang up'));
    sdk.wsfex.authorize.mockRejectedValue(new Error('socket hang up'));

    expect((await jsonError([...args, '--emitir'])).detalles).toEqual({
      causa: 'socket hang up',
      entorno: 'testing',
      pendiente: PENDING_ID,
      ...details,
    });
  });

  it.each<[string, string[], Record<string, unknown>]>([
    ['fc', FC, { numero: 42, puntoVenta: 3, tipoArca: 11 }],
    ['fe', FE, { idSolicitud: 42, numero: 8, puntoVenta: 3, tipoArca: 19 }],
  ])('EMISSION_UNCERTAIN, %s en producción: entorno produccion', async (_name, args, details) => {
    // Con el SDK falso, como todo el archivo.
    sdk.wsfe.createVoucher.mockRejectedValue(new Error('socket hang up'));
    sdk.wsfex.authorize.mockRejectedValue(new Error('socket hang up'));

    const config = {
      cert: { produccion: join(configDir, 'testing.crt') },
      key: { produccion: join(configDir, 'testing.key') },
    };

    expect((await jsonError([...args, '--produccion', '--emitir'], { config })).detalles).toEqual({
      causa: 'socket hang up',
      entorno: 'produccion',
      pendiente: PENDING_ID,
      ...details,
    });
  });

  const WITHOUT_IVA = {
    concepto: 'servicios',
    montoTotal: 1000,
    numeroDocumento: CLIENT_CUIT,
    tipoDocumento: 'cuit',
  };

  it.each([
    ['la red caída', 'connect ETIMEDOUT', 'UNEXPECTED_ERROR'],
    ['un error pasajero', 'ns1:coe.alreadyAuthenticated: ya posee un TA', 'TRANSIENT_ERROR'],
    ['sin autorizar', 'ns1:cms.cert.notAuthorized', 'PADRON_SERVICE_NOT_AUTHORIZED'],
  ])('BATCH_VALIDATION_ERROR, padrón con %s: codigoCausa, el mismo que solo', async (_name, message, codigoCausa) => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error(message));

    const alone = await jsonError(['fa', '--cargar', writeInput('solo.json', WITHOUT_IVA), '--previsualizar']);
    const batch = await jsonError(['fa', '--cargar', writeInput('lote.json', [WITHOUT_IVA]), '--previsualizar']);

    expect((batch.detalles as { comprobantes: unknown[] }).comprobantes).toEqual([
      {
        codigo: alone.codigo,
        error: alone.error,
        indice: 1,
        sugerencia: alone.sugerencia,
        ...(alone.detalles as Record<string, unknown>),
        codigoCausa,
      },
    ]);
  });

  it('BATCH_VALIDATION_ERROR con el padrón caído: el error entero', () => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT'));

    return golden('lote-padron-caido', [
      ...['fa', '--cargar', writeInput('lote.json', [batchItem(-5), WITHOUT_IVA]), '--previsualizar', '--json'],
    ]);
  });

  it('BATCH_VALIDATION_ERROR: codigoCausa solo en los que lo tienen', async () => {
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT'));

    const { detalles } = await jsonError([
      ...['fa', '--cargar', writeInput('lote.json', [batchItem(-5), WITHOUT_IVA, { montoTotal: 10 }])],
      '--previsualizar',
    ]);
    const items = (detalles as { comprobantes: Array<Record<string, unknown>> }).comprobantes;

    expect(items.map((item) => ['codigoCausa' in item, item.codigoCausa])).toEqual([
      [false, undefined],
      [true, 'UNEXPECTED_ERROR'],
      [false, undefined],
    ]);
  });

  it('lote cortado si además falló stdout: su sugerencia y, al final, la de la salida', async () => {
    sdk.wsfe.createVoucher.mockImplementationOnce(wsfeAnswer('A')).mockRejectedValueOnce(new Error('socket hang up'));

    const { sugerencia } = await jsonError(
      ['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000), batchItem(3000)]), '--emitir'],
      { lostStdout: true },
    );

    expect(normalize(String(sugerencia))).toBe(
      [
        'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos.',
        'El #2 quedó entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 1a2b3c4d --testing` lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con `--json` o sin terminal, solo se emite si sumás `--emitir`).',
        'Después reintentá únicamente los que quedaron sin procesar.',
        'No se pudo escribir toda la salida: no queda espacio en el disco.',
        'Se emitió: Factura C del punto de venta 3, 42. Verificalo con `arcli ultimos fc --pv 3 --cantidad 2 --testing`.',
      ].join(' '),
    );
  });
});

describe('los mismos datos en los errores de todas las familias (REV-58)', () => {
  const NOT_AUTHORIZED = new Error('ns1:coe.notAuthorized: Computador no autorizado a acceder al servicio');
  const ARCA_ERROR = { code: 501, msg: 'Error interno' };
  const NDE = ['nde', ...NCE.slice(1)];

  async function failure(args: readonly string[]): Promise<Record<string, unknown>> {
    prepareConfig({});

    const result = await runCli([...args, '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  async function panel(args: readonly string[]): Promise<string> {
    prepareConfig({});

    const result = await runCli(args);

    expect(result.code).toBe(1);

    return result.stderr.replace(/[│┃\s]+/g, ' ');
  }

  describe('el asociado que ARCA no tiene (F15)', () => {
    beforeEach(() => {
      sdk.generic.call.mockImplementation(consulting(null));
      sdk.wsfe.getSalesPoints.mockResolvedValue({
        resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', fchBaja: 'NULL', nro: 3 }] },
      });
      sdk.wsfex.getCmp.mockResolvedValue({
        FEXGetCMPResult: { FEXErr: { ErrCode: 1020, ErrMsg: 'Comprobante inexistente' } },
      });
    });

    it.each([
      ['nce', NCE],
      ['nde', NDE],
    ])('%s: qué revisar va en la sugerencia, como en A, B y C', async (_name, args) => {
      expect(await failure(args)).toEqual({
        codigo: 'INPUT_VALIDATION_ERROR',
        detalles: null,
        error: 'ARCA no tiene la factura de exportación E 00004-00000001.',
        sugerencia: 'Revisá `--ar`, `--apv` y `--ac`: el asociado tiene que estar emitido por WSFEX.',
      });
    });

    it('sin cambios: el panel de la E dice qué pasó y qué revisar', async () => {
      const shown = await panel(NCE);

      expect(shown).toContain('ARCA no tiene la factura de exportación E 00004-00000001.');
      expect(shown).toContain('Revisá `--ar`, `--apv` y `--ac`: el asociado tiene que estar emitido por WSFEX.');
    });

    it('sin cambios: en A, B y C', async () => {
      expect(await failure([...NCC, '--previsualizar'])).toEqual({
        codigo: 'INPUT_VALIDATION_ERROR',
        detalles: null,
        error: 'ARCA no tiene la factura C 00003-00000012.',
        sugerencia: 'Revisá `--ar`, `--apv` y `--ac`: el asociado tiene que ser un comprobante tuyo ya emitido.',
      });
    });
  });

  describe('el certificado sin autorizar (F20 y F21)', () => {
    const WSFEX_CASES: ReadonlyArray<readonly [string, string[], () => unknown]> = [
      ['fe, una tabla', FE, () => sdk.wsfex.getParamActividades.mockRejectedValue(NOT_AUTHORIZED)],
      ['fe, el último número', FE, () => sdk.wsaa.login.mockRejectedValue(NOT_AUTHORIZED)],
      ['fe, el ID de solicitud', FE, () => sdk.wsfex.getLastId.mockRejectedValue(NOT_AUTHORIZED)],
      ['nce, el ID de solicitud', NCE, () => sdk.wsfex.getLastId.mockRejectedValue(NOT_AUTHORIZED)],
      ['nde, el ID de solicitud', NDE, () => sdk.wsfex.getLastId.mockRejectedValue(NOT_AUTHORIZED)],
      ['nce, el asociado', NCE, () => sdk.wsfex.getCmp.mockRejectedValue(NOT_AUTHORIZED)],
      ['ultimos fe', ['ultimos', 'fe'], () => sdk.wsaa.login.mockRejectedValue(NOT_AUTHORIZED)],
      ['consultar fe', ['consultar', 'fe', '8'], () => sdk.wsfex.getCmp.mockRejectedValue(NOT_AUTHORIZED)],
    ];

    it.each(WSFEX_CASES)('%s: cómo autorizarlo va en la sugerencia, como en wsfe', async (_name, args, fail) => {
      fail();

      expect(await failure(args)).toEqual({
        codigo: 'WSFEX_SERVICE_NOT_AUTHORIZED',
        detalles: null,
        error: 'El certificado no está autorizado para el servicio wsfex (factura de exportación).',
        sugerencia: expect.stringMatching(
          /^Autorizalo .*en testing desde WSASS \("Crear autorización a servicio"\).* en producción desde el Administrador de Relaciones/,
        ),
      });
    });

    it.each(WSFEX_CASES)('sin cambios: %s, el panel dice cómo autorizarlo', async (_name, args, fail) => {
      fail();

      const shown = await panel(args);

      expect(shown).toContain('El certificado no está autorizado para el servicio wsfex (factura de exportación).');
      expect(shown).toMatch(/Autorizalo .*WSASS \("Crear autorización a servicio"\).*el Administrador de Relaciones/);
    });

    it.each([
      ['fe', FE],
      ['nce', NCE],
      ['nde', NDE],
    ])('%s: un error de ARCA al pedir el ID de solicitud trae la sugerencia del último número', async (_name, args) => {
      sdk.wsfex.getLastId.mockResolvedValue({ FEXGetLast_IDResult: { FEXErr: { ErrCode: 1000, ErrMsg: 'x' } } });

      expect(await failure(args)).toEqual({
        codigo: 'ARCA_EXPORT_ERROR',
        detalles: { errores: [{ codigo: 1000, mensaje: 'x' }] },
        error: 'ARCA devolvió un error al consultar el último ID de solicitud: x',
        sugerencia: 'No se emitió nada. Revisá el mensaje de ARCA y reintentá.',
      });
    });

    it('sin cambios: el aviso de una FCE cita a wsfecred con cómo autorizarlo', async () => {
      sdk.wsfecred.consultarMontoObligadoRecepcion.mockRejectedValue(NOT_AUTHORIZED);
      prepareConfig({ config: { verificarFce: true } });

      const { code, stdout } = await runCli([...FCEA, '--previsualizar', '--json']);

      expect(code).toBe(0);
      expect((JSON.parse(stdout) as { avisos: string[] }).avisos.join('\n')).toContain(
        'El certificado no está autorizado para el servicio wsfecred (Factura de Crédito Electrónica). Autorizalo igual que wsfe: en testing desde WSASS ("Crear autorización a servicio") y en producción desde el Administrador de Relaciones.',
      );
    });
  });

  describe('--cargar de la E con un dato inválido: detalles.campos', () => {
    const ITEM = { cantidad: 1, descripcion: 'x', precioUnitario: 1 };
    const load = (command: readonly string[], content: unknown) =>
      failure([...command, '--cargar', writeInput('entrada.json', content)]);

    const INVALID: ReadonlyArray<readonly [string, string[], unknown, Array<{ mensaje: string; ruta: string[] }>]> = [
      [
        'fe, una clave desconocida',
        ['fe'],
        { montototal: 1000 },
        [{ mensaje: 'La clave "montototal" no existe: ¿quisiste decir "montoTotal"?', ruta: ['montototal'] }],
      ],
      [
        'nce, un tipo incorrecto',
        ['nce'],
        { puntoVenta: '4' },
        [
          {
            mensaje: '"puntoVenta" tiene que ser un número y llegó el texto "4". Escribilo sin comillas.',
            ruta: ['puntoVenta'],
          },
        ],
      ],
      [
        'nde, una clave anidada',
        ['nde'],
        { comprobanteAsociado: { punto_venta: 1 } },
        [
          {
            mensaje: 'La clave "comprobanteAsociado.punto_venta" no existe: ¿quisiste decir "puntoVenta"?',
            ruta: ['comprobanteAsociado', 'punto_venta'],
          },
        ],
      ],
      [
        'factura e, un dato que falta en un ítem',
        ['factura', 'e'],
        { items: [ITEM, { cantidad: 1, precioUnitario: 1 }] },
        [{ mensaje: 'Falta "items[1].descripcion".', ruta: ['items', '1', 'descripcion'] }],
      ],
      [
        'fe, un valor que no está entre los permitidos',
        ['fe'],
        { tipoExpo: 3 },
        [{ mensaje: '"tipoExpo" tiene que ser 1, 2 o 4 y llegó 3.', ruta: ['tipoExpo'] }],
      ],
      [
        'fe, varios problemas',
        ['fe'],
        { cliente: 1, x: 1, y: 2 },
        [
          { mensaje: '"cliente" tiene que ser un texto y llegó 1.', ruta: ['cliente'] },
          { mensaje: 'La clave "x" no existe.', ruta: ['x'] },
          { mensaje: 'La clave "y" no existe.', ruta: ['y'] },
        ],
      ],
    ];

    it.each(INVALID)('%s', async (_name, command, content, campos) => {
      expect((await load(command, content)).detalles).toEqual({ campos });
    });

    it.each(INVALID)('sin cambios: %s, el código y el texto', async (_name, command, content, campos) => {
      expect(await load(command, content)).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        error: `En el JSON de \`--cargar\`: ${campos.map(({ mensaje }) => mensaje).join(' ')}`,
        sugerencia: null,
      });
    });

    it('el mismo problema da el mismo error en la E y en A, B y C', async () => {
      const content = { comprobanteAsociado: { numero: '1' }, montototal: 1000, puntoVenta: '4' };
      const fc = await load(['fc'], content);

      process.exitCode = 0;

      expect(await load(['fe'], content)).toEqual(fc);
    });

    it.each<[string, string, unknown, string]>([
      ['una E que no es un objeto', 'fe', 5, 'El JSON de `--cargar` de una E tiene que ser un objeto'],
      ['un lote de E', 'fe', [{ montoTotal: 1 }], 'El JSON de `--cargar` de una E tiene que ser un objeto'],
      ['monto y montoTotal en la E', 'fe', { monto: 1, montoTotal: 1 }, 'En el JSON de `--cargar`: usá "montoTotal"'],
      ['un valor que no es un objeto en A, B y C', 'fc', 5, 'El JSON de `--cargar` tiene que ser un objeto'],
      ['un lote vacío en A, B y C', 'fc', [], 'El JSON de `--cargar` es un lote vacío'],
    ])('sin cambios: %s sale sin detalles', async (_name, command, content, error) => {
      expect(await load([command], content)).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        detalles: null,
        error: expect.stringContaining(error),
      });
    });
  });

  describe('ARCA_QUOTATION_ERROR en la E', () => {
    beforeEach(() => {
      sdk.wsfex.getParamMonConCotizacion.mockResolvedValue({
        FEXGetPARAM_MON_CON_COTIZACIONResult: {
          ...NO_FEX_ERROR,
          FEXResultGet: { ClsFEXResponse_Mon_CON_Cotizacion: [] },
        },
      });
    });

    it('detalles.errores vacío, sin las claves viejas que la E nunca tuvo', async () => {
      expect((await failure(FE)).detalles).toEqual({ errores: [] });
    });

    it('sin cambios: el texto, y el panel no muestra los detalles', async () => {
      const error =
        'ARCA no informó la cotización de DOL para el 16/11/2026. Informá la cotización con `--cotizacion-moneda`.';

      expect(await failure(FE)).toMatchObject({ codigo: 'ARCA_QUOTATION_ERROR', error, sugerencia: null });
      process.exitCode = 0;

      const shown = await panel(FE);

      expect(shown).toContain(error);
      expect(shown).not.toContain('errores');
    });
  });

  describe('detalles.errores[].code y .msg de wsfe, deprecados', () => {
    const RC = ['rc', '-m', '1000', '--cs', '--cfinal'];
    const DETAILS_ERRORS = '`detalles.errors` se saca en la 3.0.0: usá `detalles.errores`.';
    const ENTRY = { code: 501, codigo: 501, mensaje: 'Error interno', msg: 'Error interno' };
    /** No fija el texto entero: que nombre las dos claves, dónde están, la versión y qué usar. */
    const CODE_AND_MSG = expect.stringMatching(
      /(?=.*`code`)(?=.*`msg`)(?=.*detalles\.errores)(?=.*3\.0\.0)(?=.*`codigo`)(?=.*`mensaje`)/,
    ) as unknown;

    const lastVoucher = () => sdk.wsfe.getLastVoucher.mockResolvedValue({ errors: { err: [ARCA_ERROR] } });
    const quotation = () => sdk.wsfe.getQuotation.mockResolvedValue({ errors: { err: [ARCA_ERROR] } });
    const query = (error: Record<string, unknown>) =>
      sdk.generic.call.mockResolvedValue({ FECompConsultarResult: { Errors: { Err: [error] } } });

    const WITH_OLD_KEYS: ReadonlyArray<readonly [string, readonly string[], Record<string, unknown>, () => unknown]> = [
      ...[FA, FB, FC, RC, NCC, FCEA].map(
        (args) => [`${args[0]} sin el último número`, [...args, '--emitir'], ENTRY, lastVoucher] as const,
      ),
      ['ultimos', ['ultimos', 'fc'], ENTRY, lastVoucher],
      ['consultar', ['consultar', 'fc', '9'], ENTRY, () => query({ Code: 501, Msg: 'Error interno' })],
      [
        'consultar, sin el código de ARCA',
        ['consultar', 'fc', '9'],
        { ...ENTRY, code: null, codigo: null },
        () => query({ Msg: 'Error interno' }),
      ],
      [
        'parametros de una tabla',
        ['parametros', 'comprobantes'],
        ENTRY,
        () => sdk.wsfe.getVoucherTypes.mockResolvedValue({ errors: { err: [ARCA_ERROR] } }),
      ],
    ];
    const WITH_BOTH: ReadonlyArray<readonly [string, string[], () => unknown]> = [
      ['parametros cotizacion', ['parametros', 'cotizacion', 'USD'], quotation],
      ['fc en dólares', [...FC, '--mda', 'USD', '--previsualizar'], quotation],
      [
        'fc en dólares, con misma moneda y una fecha pasada',
        [...FC, '--mda', 'USD', '--misma-moneda', '-f', '10/11', '--previsualizar'],
        () =>
          sdk.generic.call.mockResolvedValue({
            FEParamGetCotizacionResult: { Errors: { Err: [{ Code: 501, Msg: 'Error interno' }] } },
          }),
      ],
    ];

    it.each(WITH_OLD_KEYS)('%s: avisa', async (_name, args, entry, fail) => {
      fail();

      expect((await failure(args)).detalles).toEqual({ deprecado: [CODE_AND_MSG], errores: [entry] });
    });

    it.each(WITH_BOTH)('%s: avisa también por detalles.errors', async (_name, args, fail) => {
      fail();

      const { deprecado } = (await failure(args)).detalles as { deprecado: string[] };

      expect(deprecado).toHaveLength(2);
      expect(deprecado).toEqual(expect.arrayContaining([DETAILS_ERRORS, CODE_AND_MSG]));
    });

    it.each(WITH_OLD_KEYS)('sin cambios: %s, code y msg siguen saliendo', async (_name, args, entry, fail) => {
      fail();

      expect((await failure(args)).detalles).toMatchObject({ errores: [entry] });
    });

    it.each(WITH_BOTH)('sin cambios: %s, code, msg y errors siguen saliendo', async (_name, args, fail) => {
      fail();

      expect(await failure(args)).toMatchObject({
        codigo: 'ARCA_QUOTATION_ERROR',
        detalles: { errores: [ENTRY], errors: { err: [ARCA_ERROR] } },
      });
    });

    it('sin cambios: la terminal no muestra el aviso', async () => {
      lastVoucher();

      const shown = await panel(['ultimos', 'fc']);

      expect(shown).toContain('501 Error interno');
      expect(shown).not.toContain('3.0.0');
    });

    it.each<[string, string[], () => unknown, unknown]>([
      [
        'una cotización sin errores',
        ['parametros', 'cotizacion', 'USD'],
        () => sdk.wsfe.getQuotation.mockResolvedValue({ resultGet: null }),
        { deprecado: [DETAILS_ERRORS], errores: [] },
      ],
      [
        'una consulta sin errores',
        ['consultar', 'fc', '9'],
        () => sdk.generic.call.mockResolvedValue({ FECompConsultarResult: {} }),
        { errores: [] },
      ],
      [
        'la E',
        FE,
        () =>
          sdk.wsfex.getLastId.mockResolvedValue({ FEXGetLast_IDResult: { FEXErr: { ErrCode: 1000, ErrMsg: 'x' } } }),
        { errores: [{ codigo: 1000, mensaje: 'x' }] },
      ],
      [
        'fce-obligado',
        ['fce-obligado', String(CLIENT_CUIT)],
        () =>
          sdk.wsfecred.consultarMontoObligadoRecepcion.mockResolvedValue({
            consultarMontoObligadoRecepcionReturn: {
              arrayErrores: { codigoDescripcion: [{ codigo: 1, descripcion: 'x' }] },
            },
          }),
        {
          deprecado: [DETAILS_ERRORS],
          errores: [{ codigo: 1, mensaje: 'x' }],
          errors: [{ codigo: 1, descripcion: 'x' }],
        },
      ],
    ])('sin cambios: %s no trae code ni msg y no avisa por ellos', async (_name, args, fail, detalles) => {
      fail();

      expect((await failure(args)).detalles).toEqual(detalles);
    });
  });
});

/**
 * ARQ-24: ARCA contesta sin el último número (el WSDL lo hace obligatorio) o con algo que no es un entero >= 0. Hoy se
 * toma como 0: al emitir se pide el 1, y al consultar dice que no hay comprobantes, lo que empuja a reemitir. Se corta
 * con exit 1, sin llamar a emitir, en wsfe (`ARCA_LAST_VOUCHER_ERROR`) y en wsfex (`ARCA_EXPORT_ERROR`).
 */
describe('ARCA contesta sin el último número (ARQ-24)', () => {
  const RC = ['rc', '-m', '1000', '--cs', '--cfinal'];
  const NCEA = [
    ...['ncea', '-m', '1000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
    ...['--ac', 'fcea', '--apv', '3', '--ar', '12'],
  ];
  const FE_APPROVABLE = [...FE, '--cuit-pais', '55000002126', '--pv', '4'];
  const EMIT_SUGGESTION =
    'No se emitió nada. ARCA no informó el último número: puede ser un problema pasajero de ARCA; reintentá en unos minutos.';
  const message = (pointOfSale: number) =>
    expect.stringMatching(
      new RegExp(`^ARCA contestó sin el último número de .+ del punto de venta ${pointOfSale} \\(sin errores\\)\\.$`),
    ) as unknown;
  const querySuggestion = expect.stringContaining('no la reintentes hasta saber si el comprobante existe') as unknown;

  async function failure(args: readonly string[]): Promise<Record<string, unknown>> {
    prepareConfig({});

    const result = await runCli([...args, '--json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });

    return JSON.parse(result.stderr) as Record<string, unknown>;
  }

  const withoutWsfeNumber = () => sdk.wsfe.getLastVoucher.mockResolvedValue({});
  const withoutWsfexNumber = () =>
    sdk.wsfex.getLastCmp.mockResolvedValue({ FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: {} } });

  const WSFE_EMISSIONS: ReadonlyArray<[string, string[]]> = [
    ['fa', FA],
    ['fb', FB],
    ['fc', FC],
    ['fcea', FCEA],
    ['rc', RC],
    ['ncc', NCC],
    ['ndc', ['ndc', ...NCC.slice(1)]],
    ['ncea', NCEA],
  ];

  it.each(WSFE_EMISSIONS)('%s --emitir: ARCA_LAST_VOUCHER_ERROR, exit 1 y no se emite', async (shortcut, args) => {
    withoutWsfeNumber();
    sdk.generic.call.mockImplementation(
      consulting(issuedVoucher(shortcut === 'ncea' ? { DocNro: CLIENT_CUIT, DocTipo: 80, ImpTotal: 5000000 } : {})),
    );

    expect(await failure([...args, '--emitir'])).toEqual({
      codigo: 'ARCA_LAST_VOUCHER_ERROR',
      detalles: { errores: [] },
      error: message(3),
      sugerencia: EMIT_SUGGESTION,
    });
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['negativo', { cbteNro: -1 }],
    ['decimal', { cbteNro: 41.5 }],
    ['texto vacío', { cbteNro: '' }],
  ])('fc --emitir con un último número %s: el mismo error', async (_name, answer) => {
    sdk.wsfe.getLastVoucher.mockResolvedValue(answer);

    expect(await failure([...FC, '--emitir'])).toMatchObject({ codigo: 'ARCA_LAST_VOUCHER_ERROR', error: message(3) });
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  const WSFEX_EMISSIONS: ReadonlyArray<[string, string[]]> = [
    ['fe', FE_APPROVABLE],
    ['nce', NCE],
    ['nde', ['nde', ...NCE.slice(1)]],
  ];

  it.each(WSFEX_EMISSIONS)('%s --emitir: ARCA_EXPORT_ERROR, exit 1 y no se emite', async (_shortcut, args) => {
    withoutWsfexNumber();

    expect(await failure([...args, '--emitir'])).toEqual({
      codigo: 'ARCA_EXPORT_ERROR',
      detalles: { errores: [] },
      error: message(4),
      sugerencia: EMIT_SUGGESTION,
    });
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['vacío', { Cbte_nro: '' }],
    ['negativo', { Cbte_nro: -2 }],
    ['decimal', { Cbte_nro: 7.5 }],
  ])('fe --emitir con Cbte_nro %s: el mismo error', async (_name, lastCmp) => {
    sdk.wsfex.getLastCmp.mockResolvedValue({ FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: lastCmp } });

    expect(await failure([...FE_APPROVABLE, '--emitir'])).toMatchObject({
      codigo: 'ARCA_EXPORT_ERROR',
      error: message(4),
    });
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  // La vista previa de la E muestra el número que va a llevar: sin el último, no hay cuál mostrar.
  it('fe --previsualizar: el mismo error, sin un número inventado', async () => {
    withoutWsfexNumber();

    expect(await failure([...FE_APPROVABLE, '--previsualizar'])).toMatchObject({
      codigo: 'ARCA_EXPORT_ERROR',
      detalles: { errores: [] },
      error: message(4),
    });
  });

  it.each(['fa', 'fb', 'fc', 'fcea', 'rc', 'ncc'])(
    'ultimos %s: ARCA_LAST_VOUCHER_ERROR con la sugerencia de consultar, no "no hay"',
    async (shortcut) => {
      withoutWsfeNumber();

      expect(await failure(['ultimos', shortcut])).toEqual({
        codigo: 'ARCA_LAST_VOUCHER_ERROR',
        detalles: { errores: [] },
        error: message(3),
        sugerencia: querySuggestion,
      });
    },
  );

  it.each(['fe', 'nce', 'nde'])(
    'ultimos %s: ARCA_EXPORT_ERROR con la sugerencia de consultar, no "no hay"',
    async (shortcut) => {
      withoutWsfexNumber();

      expect(await failure(['ultimos', shortcut, '--pv', '4'])).toEqual({
        codigo: 'ARCA_EXPORT_ERROR',
        detalles: { errores: [] },
        error: message(4),
        sugerencia: querySuggestion,
      });
      expect(sdk.wsfex.getCmp).not.toHaveBeenCalled();
    },
  );

  it.each<[string, string[], () => void]>([
    ['fc', ['ultimos', 'fc'], withoutWsfeNumber],
    ['fe', ['ultimos', 'fe', '--pv', '4'], withoutWsfexNumber],
  ])('ultimos %s en la terminal: exit 1 y el error, sin decir que no hay', async (_name, args, answer) => {
    answer();
    prepareConfig({});

    const result = await runCli(args);

    expect(result.code).toBe(1);
    expect(result.stderr.replace(/[│┃\s]+/g, ' ')).toContain('ARCA contestó sin el último número');
    expect(result.stdout + result.stderr).not.toMatch(/No hay|No se emitió/);
  });

  // Bordes que ya andan: el 0 es "no hay" y no corta (los dorados `ultimos-*-vacio` fijan la salida entera).
  it.each<[string, string[], () => void]>([
    ['fc', ['ultimos', 'fc'], () => sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: 0 })],
    [
      'fe',
      ['ultimos', 'fe', '--pv', '4'],
      () =>
        sdk.wsfex.getLastCmp.mockResolvedValue({
          FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: { Cbte_nro: 0 } },
        }),
    ],
  ])('ultimos %s con 0: lista vacía y exit 0', async (_name, args, answer) => {
    answer();
    prepareConfig({});

    const result = await runCli([...args, '--json']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({ comprobantes: [] });
  });

  it('fe --emitir con Cbte_nro como texto: emite el siguiente', async () => {
    sdk.wsfex.getLastCmp.mockResolvedValue({
      FEXGetLast_CMPResult: { ...NO_FEX_ERROR, FEXResult_LastCMP: { Cbte_nro: '7' } },
    });
    prepareConfig({});

    const result = await runCli([...FE_APPROVABLE, '--emitir', '--json']);

    expect(result.code).toBe(0);
    expect(sdk.wsfex.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Cmp: expect.objectContaining({ Cbte_nro: 8 }) }),
    );
  });

  it('fc --emitir con CbteNro como texto: emite el siguiente, no un número pegado', async () => {
    sdk.wsfe.getLastVoucher.mockResolvedValue({ cbteNro: '41' });
    prepareConfig({});

    const result = await runCli([...FC, '--emitir', '--json']);

    expect(result.code).toBe(0);
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledWith(expect.objectContaining({ CbteDesde: 42, CbteHasta: 42 }));
  });

  // `consultar` va directo al comprobante pedido: no lee el último número, así que no cambia.
  it('consultar fc no depende del último número', async () => {
    withoutWsfeNumber();
    prepareConfig({});

    const result = await runCli(['consultar', 'fc', '12', '--json']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(sdk.wsfe.getLastVoucher).not.toHaveBeenCalled();
  });

  it('en un lote, el segundo sin último número corta ahí y el primero queda con su CAE', async () => {
    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockResolvedValueOnce({});
    prepareConfig({});

    const result = await runCli([
      ...['fc', '--cargar', writeInput('lote.json', [batchItem(1000), batchItem(2000)]), '--emitir', '--json'],
    ]);

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual([expect.objectContaining({ cae: expect.any(String), numero: 42 })]);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'BATCH_EMISSION_ERROR',
      detalles: { codigoCausa: 'ARCA_LAST_VOUCHER_ERROR', fallo: 2, procesados: 1, sinProcesar: [2], total: 2 },
    });
    expect(sdk.wsfe.createVoucher).toHaveBeenCalledTimes(1);
  });

  // El WSDL también hace obligatorio el `Id` de `FEXGetLast_ID`: sin él no se inventa el 1.
  it.each<[string, Record<string, unknown>]>([
    ['sin Id', {}],
    ['con un Id negativo', { Id: -1 }],
  ])('fe --emitir con FEXGetLast_ID %s: ARCA_EXPORT_ERROR, exit 1 y no se emite', async (_name, resultGet) => {
    sdk.wsfex.getLastId.mockResolvedValue({ FEXGetLast_IDResult: { ...NO_FEX_ERROR, FEXResultGet: resultGet } });

    expect(await failure([...FE_APPROVABLE, '--emitir'])).toEqual({
      codigo: 'ARCA_EXPORT_ERROR',
      detalles: { errores: [] },
      error: 'ARCA contestó sin el último ID de solicitud de WSFEX (sin errores).',
      sugerencia:
        'No se emitió nada. ARCA no informó el último ID de solicitud: puede ser un problema pasajero de ARCA; reintentá en unos minutos.',
    });
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it('la salida entera al emitir (wsfe)', () => {
    withoutWsfeNumber();

    return golden('error-ultimo-numero-sin-numero', [...FC, '--emitir', '--json']);
  });

  it('la salida entera al consultar (wsfex)', () => {
    withoutWsfexNumber();

    return golden('error-ultimos-fe-sin-numero', ['ultimos', 'fe', '--pv', '4', '--json']);
  });
});
