import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import * as arcaEntry from '../arca/index.js';
import * as helpersEntry from '../index.js';
import * as testingEntry from '../testing/index.js';

/** Los ejemplos de la documentación, corridos de verdad: contra la ARCA simulada, y con respuestas como las de ARCA testing. */
const blocks = ['README.md', 'llms.txt', 'docs/plataformas.md'].flatMap((file) =>
  [...readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').matchAll(/^```js\n(.*?)^```/gmsu)].map(
    ([, code = '']) => ({ code, file }),
  ),
);
/** Lo que usan del paquete `pg`. */
class FakeDatabase {
  public connect = async () => Promise.resolve();
  public end = async () => Promise.resolve();
  public on = () => this;
  public query = async () => Promise.resolve({ rows: [] });
}
const folder = mkdtempSync(join(tmpdir(), 'readme-'));
const receptor = {
  condicionIva: 'responsable inscripto',
  documento: { numero: '30500010912', tipo: 'CUIT' },
} as const;
const venta = {
  items: [{ descripcion: 'Hora', iva: 21, precio: 12_100 }],
  letra: 'A',
  preciosConIva: false,
  puntoVenta: 4,
  receptor,
} as const;
const ventaExportacion = {
  cliente: { domicilio: 'Rua 1', idImpositivo: 'X', nombre: 'Cliente' },
  exporta: 'bienes',
  formaPago: 'Transferencia',
  incoterm: { codigo: 'FOB' },
  items: [{ descripcion: 'Caja', precio: 10 }],
  moneda: { codigo: 'PES', cotizacion: 1 },
  pais: 203,
  puntoVenta: 9,
} as const;
const exportTable = { FEXErr: { ErrCode: 0 }, FEXResultGet: {} };
const invoice = {
  codAutorizacion: 86_461_071_205_136,
  codCtaCte: 465_936,
  codMoneda: 'PES',
  codTipoCmp: 201,
  cotizacionMoneda: 1,
  cuitEmisor: 20_333_333_334,
  cuitReceptor: 30_500_010_912,
  estado: { estado: 'Recepcionado', fechaHoraEstado: '2026-12-11T01:02:45' },
  fechaEmision: '2026-12-11',
  fechaVenAcep: '2027-01-10',
  fechaVenPago: '2027-01-31',
  importeTotal: 5_000_000,
  nroCmp: 1,
  opcionTransferencia: 'SCA',
  ptovta: 3,
  razonSocialEmi: 'EMISOR',
  razonSocialRecep: 'RECEPTOR',
} as const;
const caea = {
  FECAEAConsultarResult: {
    ResultGet: {
      CAEA: '86521249797039',
      FchTopeInf: '20270105',
      FchVigDesde: '20261216',
      FchVigHasta: '20261231',
      Orden: 2,
      Periodo: 202_612,
    },
  },
};

const simulate = () =>
  testingEntry.simularArca({
    respuestas: {
      ws_sr_constancia_inscripcion: { getPersona_v2: () => ({ personaReturn: {} }) },
      wscdc: { ComprobanteConstatar: () => ({ ComprobanteConstatarResult: { Resultado: 'A' } }) },
      wsfe: {
        FECAEAConsultar: () => caea,
        FEParamGetCotizacion: ({ MonId = '' }) => ({
          FEParamGetCotizacionResult: { ResultGet: { FchCotiz: '20261209', MonCotiz: 1450.5, MonId } },
        }),
        FEParamGetTiposMonedas: () => ({
          FEParamGetTiposMonedasResult: { ResultGet: { Moneda: [{ Desc: 'Dólar', Id: 'DOL' }] } },
        }),
      },
      wsfex: {
        FEXGetPARAM_DST_pais: () => ({ FEXGetPARAM_DST_paisResult: exportTable }),
        FEXGetPARAM_MON: () => ({ FEXGetPARAM_MONResult: exportTable }),
        FEXGetPARAM_UMed: () => ({ FEXGetPARAM_UMedResult: exportTable }),
      },
      wsfecred: {
        aceptarFECred: () => ({ operacionFECredReturn: { resultado: 'A' } }),
        consultarComprobantes: () => ({
          consultarCmpReturn: { arrayComprobantes: { comprobante: [invoice] }, hayMas: 'N' },
        }),
        consultarCtaCte: () => ({
          consultarCtaCteReturn: {
            ctaCte: {
              codCtaCte: 465_936,
              codMoneda: 'PES',
              cotizacionMonedaUlt: 1,
              estadoCtaCte: { estado: 'Modificable', fechaHoraEstado: '2026-12-11T01:02:45' },
              factura: invoice,
              importeInicial: 5_000_000,
              saldo: 5_000_000,
            },
          },
        }),
        consultarMontoObligadoRecepcion: () => ({
          consultarMontoObligadoRecepcionReturn: { montoDesde: 5_549_862, obligado: 'S' },
        }),
        consultarTiposFormasCancelacion: () => ({
          codigoDescripcionReturn: {
            arrayCodigoDescripcion: { codigoDescripcion: [{ codigo: 2, descripcion: 'Transferencia Bancaria' }] },
          },
        }),
      },
    },
  });

/** Lo que cada ejemplo da por hecho, y lo que necesitaría red o un certificado. */
async function context(): Promise<Record<string, unknown>> {
  const { arca } = simulate();

  for (let numero = 0; numero < 7; numero += 1) {
    await arca.facturas.emitir({ items: [{ precio: 100 }], letra: 'C', puntoVenta: 4 });
  }

  const resultado = await arca.facturas.emitir(venta);
  const silent = { log: () => undefined };

  return {
    ...helpersEntry,
    ...arcaEntry,
    ...testingEntry,
    acceso: { entorno: 'testing', ticket: async () => Promise.resolve({ sign: 'S', token: 'T', vence: '' }) },
    arca,
    ArcaAccess: class {
      public ticket = async () => Promise.resolve({ sign: 'S', token: 'T' });
    },
    certificado: '',
    clave: '',
    Client: FakeDatabase,
    cola: arca.cola(helpersEntry.ventasEnMemoria()),
    console: silent,
    crearArca: () => arca,
    createService: () => ({ llamar: async () => Promise.resolve({}), operaciones: [] }),
    createServices: (options: arcaEntry.ServicesOptions) =>
      arcaEntry.createServices({
        ...options,
        enviar: async () => Promise.resolve(arcaEntry.parseXml('<FECompUltimoAutorizadoResponse/>')),
      }),
    cuit: '20333333334',
    diagnosticar: async () => Promise.resolve({}),
    enlaceDelQr: helpersEntry.armarQr({
      autorizacion: { codigo: '75123456789012', tipo: 'CAE' },
      cuit: '20333333334',
      fecha: '2026-12-20',
      cotizacion: 1,
      moneda: 'PES',
      numero: 1,
      puntoVenta: 4,
      tipo: 11,
      total: 100,
    }),
    emisor: {
      condicionIva: 'responsable inscripto',
      domicilio: 'Avenida 123',
      ingresosBrutos: 'Exento',
      inicioActividades: '2020-01-01',
      razonSocial: 'Mi Empresa SA',
    },
    entorno: 'testing',
    exportada: await arca.exportacion.emitir(ventaExportacion),
    factura: { cuitEmisor: '20333333334', numero: 1, puntoVenta: 3, tipo: 201 },
    fetch: async () => Promise.resolve({ text: async () => Promise.resolve('') }),
    Pool: FakeDatabase,
    process: { env: { ARCA_CERTIFICADO: '', ARCA_CLAVE: '', ARCA_CUIT: '', DATABASE_URL: '' } },
    generateInvoicePdf: async () => Promise.resolve(new Uint8Array()),
    resultado,
    tickets: arcaEntry.memoryTickets(),
    venta,
    ventaExportacion,
  };
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z'), toFake: ['Date'] });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(folder, { force: true, recursive: true });
});

describe('los ejemplos de la documentación', () => {
  it.each(blocks.map(({ code, file }) => [file, code.trim().split('\n')[0] ?? '', code] as const))(
    '%s: %s',
    async (_file, _title, code) => {
      const imports = [...code.matchAll(/^import \{ (.*?) \} from '(.*?)';$/gmu)];

      for (const [, names = '', from] of imports) {
        const entry = { '@arcli/sdk': helpersEntry, '@arcli/sdk/arca': arcaEntry, '@arcli/sdk/pruebas': testingEntry }[
          from ?? ''
        ];

        if (entry) expect(Object.keys(entry)).toEqual(expect.arrayContaining(names.split(', ')));
      }

      const given = await context();
      const body = code
        .replaceAll(/^import .*$/gmu, '')
        .replaceAll(/^export /gmu, '')
        .replaceAll("'./", `'${folder.replaceAll('\\', '/')}/`);

      const run = new Function(...Object.keys(given), `return (async () => { ${body}\n })();`) as (
        ...values: readonly unknown[]
      ) => Promise<unknown>;

      await expect(run(...Object.values(given))).resolves.toBeUndefined();
    },
  );
});
